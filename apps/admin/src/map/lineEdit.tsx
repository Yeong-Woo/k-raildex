/**
 * 철도 노선 통합 편집의 초안 모음(docs/design/line-edit-unification.md 1단계, 2026-12-03).
 * 지도 편집 → 철도 노선의 세 탭(정거장·선형·OSM 대응)이 고친 것을 여기 한곳에 모으고, 저장 단추 하나가
 * POST /v1/admin/lines/:id/edit 로 **변경 묶음 하나**를 만든다(dry_run = 미리 보기). 탭을 옮겨도 초안은 남는다.
 * 노선을 바꾸면 초안을 비운다(바꾸기 전에 묻는다 — confirmDiscard).
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@k-raildex/ui';
import { api, ApiError, apiOptional, errorText } from '../lib/api';
import { toPutItems, type LsRow } from '../lib/line-stations';
import { mergeViaWithStops, type Coord } from './geo';
import type { FeatureCollection } from './useMap';

/** 좌표 출처(옮긴 좌표 전체에 한 번) */
export interface CoordMeta {
  coord_source: '' | 'official' | 'manual';
  source_id: string | null;
  note: string;
}
const NO_META: CoordMeta = { coord_source: '', source_id: null, note: '' };

/** 통합 편집에서 고치는 노선 값(API 의 LINE_EDIT_KEYS 와 같다) */
export type LinePatch = Partial<Record<'geometries' | 'geometry_source' | 'geometry_source_note' | 'osm_map', unknown>>;

export interface LineEditStore {
  lineId: string | null;
  /** 정거장 표 초안(null = 서버 값 그대로) */
  rows: LsRow[] | null;
  setRows: (rows: LsRow[] | null) => void;
  /** 옮기거나 새로 찍은 정거장 좌표(키 = 정거장 id) */
  moved: Map<string, Coord>;
  setMoved: (m: Map<string, Coord>) => void;
  coordMeta: CoordMeta;
  setCoordMeta: (m: CoordMeta) => void;
  /** 노선 값 초안(선형·표시 선형 출처·OSM 대응) */
  line: LinePatch;
  patchLine: (p: LinePatch) => void;
  /** 이 화면에서 저장한 좌표 — 지도 점은 파생 갱신 뒤에 바뀌므로 그때까지 표식으로 보인다 */
  placed: Map<string, Coord>;
  /** 저장이 돌려준 오류(정거장 표 위에 보인다) */
  errors: string[];
  /** 바뀐 것 수(정거장 표 1 + 좌표 n + 노선 값 n) */
  count: number;
  stationsDirty: boolean;
  reset: () => void;
  /** 초안이 있으면 버릴지 묻는다 — 버려도 되면 true */
  confirmDiscard: () => boolean;
}

const Ctx = createContext<LineEditStore | null>(null);
/** 통합 편집 문맥 안이면 초안 모음, 아니면 null(편집기를 따로 쓸 때 — 계획 선형 화면 등) */
export const useLineEdit = () => useContext(Ctx);

interface LsResponse {
  items: (Record<string, unknown> & { id: string; version: number })[];
}
interface EditResponse {
  changeset_id: string | null;
  dry_run: boolean;
  ops: { op: string; entity_type: string | null; entity_id: string | null; changed: boolean }[];
}

/** 노선 자체 선형(계약 칸만 — 읽은 값을 그대로 다시 보낸다) */
interface OwnGeom {
  kind: string;
  via_station_ids: string[] | null;
  geom: unknown;
  accuracy_m: number | null;
  method_note: string | null;
  source_id: string;
  note: string | null;
}
const contractGeom = (g: OwnGeom): OwnGeom => ({
  kind: g.kind,
  via_station_ids: g.via_station_ids ?? null,
  geom: g.geom ?? null,
  accuracy_m: g.accuracy_m ?? null,
  method_note: g.method_note ?? null,
  source_id: g.source_id,
  note: g.note ?? null,
});

const LINE_LABEL: Record<string, string> = {
  geometries: '선형',
  geometry_source: '표시 선형 출처',
  osm_map: 'OSM 대응',
};

export function LineEditProvider({ lineId, children }: { lineId: string | null; children: ReactNode }) {
  const [rows, setRows] = useState<LsRow[] | null>(null);
  const [moved, setMoved] = useState<Map<string, Coord>>(() => new Map());
  const [coordMeta, setCoordMeta] = useState<CoordMeta>(NO_META);
  const [line, setLine] = useState<LinePatch>({});
  const [placed, setPlaced] = useState<Map<string, Coord>>(() => new Map());
  const [errors, setErrors] = useState<string[]>([]);
  const [preview, setPreview] = useState<EditResponse | null>(null);
  /** 정거장을 바꾸면 개략 선형(경유역 직선)도 그 정거장을 지나게 함께 고친다(4단계, LE-5 — 끌 수 있다) */
  const [autoShape, setAutoShape] = useState(true);
  const qc = useQueryClient();

  const reset = () => {
    setRows(null);
    setMoved(new Map());
    setCoordMeta(NO_META);
    setLine({});
    setErrors([]);
    setPreview(null);
  };
  // 노선이 바뀌면 초안·이번 화면의 저장 좌표를 비운다
  const prev = useRef(lineId);
  useEffect(() => {
    if (prev.current === lineId) return;
    prev.current = lineId;
    reset();
    setPlaced(new Map());
  }, [lineId]);

  // 서버 값(편집기들과 같은 캐시 키)
  const stations = useQuery({
    queryKey: ['line-stations', lineId],
    enabled: !!lineId,
    queryFn: () => api<LsResponse>(`/v1/admin/lines/${encodeURIComponent(lineId!)}/stations`),
  });
  const entity = useQuery({
    queryKey: ['entity', 'line', lineId],
    enabled: !!lineId,
    queryFn: () =>
      api<{ version: number; data: { geometries?: OwnGeom[] } }>(`/v1/admin/line/${encodeURIComponent(lineId!)}`),
  });
  const original = useMemo(
    () => (stations.data?.items ?? []).map((it) => ({ ...it, _key: it.id }) as LsRow),
    [stations.data],
  );
  const stationsDirty = !!rows && JSON.stringify(toPutItems(rows)) !== JSON.stringify(toPutItems(original));
  const lineKeys = Object.keys(line).filter((k) => k !== 'geometry_source_note');
  const count = (stationsDirty ? 1 : 0) + moved.size + lineKeys.length;

  // 개략 선형 맞춤: 닫히지 않은 정거장을 순서대로 지나게 경유 목록을 고친다(곡선으로 저장한 것·좌표 없는 정거장은 건드리지 않는다)
  const mapStations = useQuery({
    queryKey: ['map', 'current-stations'],
    queryFn: () => apiOptional<FeatureCollection>('/v1/admin/map/current-stations'),
  });
  const shapeSync = useMemo(() => {
    const none = { geometries: null as OwnGeom[] | null, stops: 0, curved: 0 };
    if (!stationsDirty || !rows) return none;
    const onMap = new Set((mapStations.data?.features ?? []).map((f) => String(f.properties?.station_id)));
    const stops = rows
      .filter((r) => r.status !== 'closed' && (r.station_geom || onMap.has(r.station_id)))
      .map((r) => r.station_id);
    const base = ((line.geometries as OwnGeom[] | undefined) ?? entity.data?.data.geometries ?? []).map(contractGeom);
    let changed = false;
    let curved = 0;
    const next = base.map((g) => {
      if (g.kind !== 'schematic' || !g.via_station_ids) return g;
      const merged = mergeViaWithStops(g.via_station_ids, stops);
      if (merged.length === g.via_station_ids.length && merged.every((id, i) => id === g.via_station_ids![i])) return g;
      // 읽은 값의 geom 은 DB 가 경유역으로 채운 직선일 수 있다 — 경유역보다 점이 많으면 곡선으로 저장한 것(선형 편집기와 같은 판정)
      const points = ((g.geom as { coordinates?: Coord[][] } | null)?.coordinates ?? []).flat().length;
      if (points > g.via_station_ids.length) {
        curved++;
        return g;
      }
      changed = true;
      return { ...g, via_station_ids: merged, geom: null };
    });
    return { geometries: changed ? next : null, stops: stops.length, curved };
  }, [stationsDirty, rows, line.geometries, entity.data, mapStations.data]);
  const lineData: LinePatch = autoShape && shapeSync.geometries ? { ...line, geometries: shapeSync.geometries } : line;

  const problems: string[] = [];
  if (moved.size && !coordMeta.coord_source) problems.push('옮긴 좌표의 출처를 고르세요([정거장] 탭 → 좌표 고치기)');

  const body = () => ({
    ...(stationsDirty ? { stations: { items: toPutItems(rows!) } } : {}),
    ...(moved.size
      ? {
          coords: {
            items: [...moved].map(([id, c]) => ({ id, geom: { lat: c[1], lng: c[0] } })),
            coord_source: coordMeta.coord_source,
            source_id: coordMeta.source_id,
            note: coordMeta.note.trim() || null,
          },
        }
      : {}),
    ...(Object.keys(lineData).length ? { line: { version: entity.data?.version, data: lineData } } : {}),
  });
  const fail = (e: unknown) => {
    toast.error(errorText(e));
    if (!(e instanceof ApiError)) return setErrors([errorText(e)]);
    const out = (e.body.details ?? []).map(
      (d) =>
        `${d.entity_id ? `${d.entity_id}: ` : ''}${d.path ? `${d.path} ` : ''}${d.rule ? `[${d.rule}] ` : ''}${d.message}`,
    );
    if (e.body.references?.length)
      out.push(
        `삭제하려는 정거장을 참조하는 행: ${e.body.references.map((r) => `${r.table}(${r.owner_id ?? '-'})`).join(', ')}`,
      );
    if (e.status === 409) out.push('다른 곳에서 먼저 수정했습니다. [모두 되돌리기]로 새로 불러온 뒤 다시 편집하세요.');
    setErrors(out.length ? out : [e.body.message]);
  };
  const path = `/v1/admin/lines/${encodeURIComponent(lineId ?? '')}/edit`;
  const dryRun = useMutation({
    mutationFn: () => api<EditResponse>(`${path}?dry_run=true`, { method: 'POST', json: body() }),
    onSuccess: (r) => {
      setErrors([]);
      setPreview(r);
    },
    onError: fail,
  });
  const save = useMutation({
    mutationFn: () => api<EditResponse>(path, { method: 'POST', json: body() }),
    onSuccess: async (r) => {
      toast.success(r.changeset_id ? `저장했습니다 (${r.changeset_id})` : '바뀐 것이 없습니다');
      if (moved.size) setPlaced((m) => new Map([...m, ...moved]));
      reset();
      await Promise.all(
        [['line-stations'], ['entity'], ['map'], ['quality'], ['osm-features'], ['osm-mapping']].map((k) =>
          qc.invalidateQueries({ queryKey: k }),
        ),
      );
    },
    onError: fail,
  });

  const confirmDiscard = () =>
    count === 0 || window.confirm(`저장하지 않은 변경 ${count}건이 있습니다. 버리고 계속할까요?`);

  // 저장하지 않고 창을 닫거나 새로 고치면 브라우저가 묻는다
  useEffect(() => {
    if (!count) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [count > 0]);

  const store: LineEditStore = {
    lineId,
    rows,
    setRows: (r) => {
      setRows(r);
      setPreview(null);
    },
    moved,
    setMoved: (m) => {
      setMoved(m);
      setPreview(null);
    },
    coordMeta,
    setCoordMeta,
    line,
    patchLine: (p) => {
      setLine((cur) => ({ ...cur, ...p }));
      setPreview(null);
    },
    placed,
    errors,
    count,
    stationsDirty,
    reset,
    confirmDiscard,
  };

  const busy = dryRun.isPending || save.isPending;
  const summary = [
    stationsDirty ? '정거장 표' : null,
    moved.size ? `좌표 ${moved.size}곳` : null,
    ...lineKeys.map((k) => LINE_LABEL[k] ?? k),
    autoShape && shapeSync.geometries && !('geometries' in line) ? '개략 선형 맞춤' : null,
  ].filter(Boolean);
  return (
    <Ctx.Provider value={store}>
      {children}
      {lineId && count > 0 ? (
        <div
          className="absolute left-1/2 top-2 z-20 flex max-w-[70%] -translate-x-1/2 flex-col gap-1 rounded-md border border-border bg-bg px-3 py-2 text-xs shadow-md"
          data-testid="line-edit-bar"
        >
          <div className="flex items-center gap-2">
            <strong data-testid="line-edit-count">바뀐 것 {count}</strong>
            <span className="truncate text-fg-muted">{summary.join(' · ')}</span>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              data-testid="line-edit-reset"
              onClick={() => window.confirm(`변경 ${count}건을 모두 되돌릴까요?`) && reset()}
            >
              모두 되돌리기
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !!problems.length}
              data-testid="line-edit-preview"
              onClick={() => dryRun.mutate()}
            >
              {dryRun.isPending ? '확인 중…' : '미리 보기'}
            </Button>
            <Button
              size="sm"
              disabled={busy || !!problems.length}
              title={problems[0]}
              data-testid="line-edit-save"
              onClick={() => save.mutate()}
            >
              {save.isPending ? '저장 중…' : `저장 (${count})`}
            </Button>
          </div>
          {shapeSync.geometries || shapeSync.curved ? (
            <label className="flex items-center gap-1.5 text-fg-muted" data-testid="line-edit-auto-shape">
              <input
                type="checkbox"
                checked={autoShape}
                disabled={!shapeSync.geometries}
                onChange={(e) => {
                  setAutoShape(e.target.checked);
                  setPreview(null);
                }}
              />
              {shapeSync.geometries
                ? `개략 선형도 정거장 ${shapeSync.stops}곳을 지나게 함께 고친다`
                : '개략 선형이 정거장과 다릅니다'}
              {shapeSync.curved ? ' — 곡선으로 저장한 개략 선형은 [선형] 탭에서 직접 고치세요' : ''}
            </label>
          ) : null}
          {problems.map((p) => (
            <p key={p} className="text-warn">
              {p}
            </p>
          ))}
          {preview ? (
            <p className="text-good" data-testid="line-edit-preview-result" role="status">
              검증 통과 — 변경 묶음 하나에 {preview.ops.filter((o) => o.changed).length}건(
              {['create', 'update', 'delete']
                .map((op) => [op, preview.ops.filter((o) => o.op === op && o.changed).length] as const)
                .filter(([, n]) => n)
                .map(([op, n]) => `${op === 'create' ? '새로' : op === 'update' ? '고침' : '삭제'} ${n}`)
                .join(' · ')}
              )
            </p>
          ) : null}
          {errors.length ? (
            <ul className="text-danger" role="alert" data-testid="line-edit-errors">
              {errors.map((m, i) => (
                <li key={i}>{m}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </Ctx.Provider>
  );
}
