/**
 * 기존 노선 구간(0052, 2026-11-29 사용자 지시): 기존 선로를 그대로 쓰는 개량·선로 공용 계획 노선에 시작·끝 정거장을 정하면
 * 그 노선의 OSM 선형을 두 정거장 사이에서 잘라 계획 선형(품질 osm_existing)으로 쓴다.
 * - 정거장은 목록에서 고르거나 지도에서 역을 클릭한다(첫 클릭 = 시작, 다음 = 끝). [구간 추출]이 자른 선을 미리 보여 준다
 * - 저장 = PATCH plan { lines }(If-Match). 잘라 낸 OSM 좌표는 저장하지 않는다 — 뷰가 그때그때 계산한다(C-5)
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Map as MlMap } from 'maplibre-gl';
import { codeLabel, type PlanLine } from '@k-raildex/contracts';
import type { LayerSpec } from '@k-raildex/map';
import { Badge, Button, Card, Select } from '@k-raildex/ui';
import { Scissors } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { boundsOf, EMPTY_FC, useGeoJsonLayer, useLayerClick, type FeatureCollection } from './useMap';

const SECTION_ROLES = new Set<string>(['upgrades', 'shares']);

interface LineGeometryResponse extends FeatureCollection {
  line: { id: string; name_ko: string };
}

interface SectionPreview extends FeatureCollection {
  anchors: number;
  gaps: number;
  length_km: number | null;
}

interface Stop {
  id: string;
  station_id: string;
  name: string;
  seq: number;
  status: string;
}

interface Editing {
  key: string;
  line_id: string;
  role: string;
  from: string | null;
  to: string | null;
}

const rowKey = (l: { line_id: string; role: string }) => `${l.line_id}:${l.role}`;

/** 계약 필드만 */
const contractLine = (l: PlanLine): PlanLine => ({
  line_id: l.line_id,
  role: l.role,
  from_line_station_id: l.from_line_station_id ?? null,
  to_line_station_id: l.to_line_station_id ?? null,
  note: l.note ?? null,
  // LG(0063): 대표·탈락은 그대로 보존(이 편집기는 구간만 고친다)
  is_representative: l.is_representative ?? true,
  representative_source_id: l.representative_source_id ?? null,
  representative_note: l.representative_note ?? null,
  dropped: l.dropped ?? null,
  dropped_source_id: l.dropped_source_id ?? null,
});

const LAYERS: LayerSpec[] = [
  {
    id: 'section-preview',
    type: 'line',
    source: 'section-preview',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#DB2777', 'line-width': 5, 'line-opacity': 0.9 },
  },
];

export function PlanSectionPanel({
  map,
  planId,
  version,
  lines,
  sections,
  disabled,
  onEditingChange,
}: {
  map: MlMap | null;
  planId: string;
  version: number | undefined;
  lines: PlanLine[];
  /** plan-geometry 응답의 sections(저장된 구간 선형) */
  sections: FeatureCollection['features'];
  /** 다른 선형을 편집 중이면 끈다 */
  disabled: boolean;
  onEditingChange: (editing: boolean) => void;
}) {
  const qc = useQueryClient();
  const [ed, setEd] = useState<Editing | null>(null);
  const [preview, setPreview] = useState<SectionPreview | null>(null);
  useEffect(() => onEditingChange(ed != null), [ed != null]);
  useEffect(() => {
    setEd(null);
    setPreview(null);
  }, [planId]);

  const rows = lines.filter((l) => SECTION_ROLES.has(l.role));
  const saved = new Map(sections.map((f) => [`${f.properties?.line_id}:${f.properties?.role}`, f.properties ?? {}]));

  const lineGeo = useQuery({
    queryKey: ['map', 'line-geometry', ed?.line_id],
    enabled: !!ed,
    queryFn: () => api<LineGeometryResponse>(`/v1/admin/map/line-geometry/${encodeURIComponent(ed!.line_id)}`),
  });
  const stops: Stop[] = useMemo(
    () =>
      (lineGeo.data?.features ?? [])
        .filter((f) => f.properties?.kind === 'station')
        .map((f) => ({
          id: String(f.properties!.line_station_id),
          station_id: String(f.properties!.station_id),
          name: String(f.properties!.name_ko ?? f.properties!.station_id),
          seq: Number(f.properties!.seq),
          status: String(f.properties!.status),
        }))
        .sort((a, b) => a.seq - b.seq),
    [lineGeo.data],
  );
  const stopName = (id: string | null | undefined) => (id ? (stops.find((s) => s.id === id)?.name ?? id) : '—');

  const extract = useMutation({
    mutationFn: (e: Editing) =>
      api<SectionPreview>(
        `/v1/admin/map/line-section?line_id=${encodeURIComponent(e.line_id)}&from=${encodeURIComponent(e.from!)}&to=${encodeURIComponent(e.to!)}`,
      ),
    onSuccess: (r) => {
      setPreview(r);
      const b = boundsOf(r);
      if (b && map) map.fitBounds(b, { padding: 80, maxZoom: 13 });
      if (!r.features.length) toast.error('잘라 낼 선형이 없습니다 — 노선 OSM 선형 대응을 먼저 확인하세요');
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const save = useMutation({
    mutationFn: (next: PlanLine[]) =>
      api(`/v1/admin/plan/${encodeURIComponent(planId)}`, { method: 'PATCH', ifMatch: version, json: { lines: next } }),
    onSuccess: async () => {
      toast.success('기존 노선 구간을 저장했습니다');
      setEd(null);
      setPreview(null);
      await qc.invalidateQueries({ queryKey: ['entity', 'plan', planId] });
      await qc.invalidateQueries({ queryKey: ['map'] });
      await qc.invalidateQueries({ queryKey: ['quality'] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const commit = (from: string | null, to: string | null) => {
    if (!ed) return;
    save.mutate(
      lines.map((l) =>
        rowKey(l) === ed.key
          ? { ...contractLine(l), from_line_station_id: from, to_line_station_id: to }
          : contractLine(l),
      ),
    );
  };

  // 지도에서 역 클릭 → 그 노선의 정거장으로(첫 클릭 = 시작, 다음 = 끝, 그다음은 끝을 바꾼다)
  useLayerClick(
    map,
    'current-station',
    (e) => {
      const sid = (e.features?.[0]?.properties as { station_id?: string } | undefined)?.station_id;
      const stop = stops.find((s) => s.station_id === sid);
      if (!sid) return;
      if (!stop) {
        toast.error('이 노선의 정거장이 아닙니다');
        return;
      }
      setPreview(null);
      setEd((d) => (d ? (d.from == null || d.from === stop.id ? { ...d, from: stop.id } : { ...d, to: stop.id }) : d));
    },
    ed != null,
  );

  const previewFc = useMemo(() => preview ?? EMPTY_FC, [preview]);
  useGeoJsonLayer(map, 'section-preview', previewFc, LAYERS);

  const sameEnds = ed != null && ed.from != null && ed.from === ed.to;

  return (
    <Card className="flex flex-col gap-2 p-3" data-testid="plan-sections">
      <div className="text-xs font-semibold text-fg-muted">기존 노선 구간(개량·선로 공용)</div>
      {!rows.length ? (
        <p className="text-xs text-fg-muted">
          개량·선로 공용 노선이 없습니다. 기존 선로를 쓰는 사업이면 계획 편집 → 노선과 역할에 그 노선을 먼저 더하세요.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {rows.map((l) => {
            const k = rowKey(l);
            const s = saved.get(k);
            const editing = ed?.key === k;
            return (
              <li key={k} className="rounded border border-border px-2 py-1 text-xs" data-testid="plan-section-row">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 truncate font-medium">{String(s?.line_name_ko ?? l.line_id)}</span>
                  <span className="text-fg-muted">{codeLabel('planLineRole', l.role)}</span>
                  {!editing ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ml-auto h-6 px-2"
                      disabled={disabled || (ed != null && !editing)}
                      onClick={() => {
                        setPreview(null);
                        setEd({
                          key: k,
                          line_id: l.line_id,
                          role: l.role,
                          from: l.from_line_station_id ?? null,
                          to: l.to_line_station_id ?? null,
                        });
                      }}
                    >
                      {l.from_line_station_id ? '구간 편집' : '구간 지정'}
                    </Button>
                  ) : null}
                </div>
                {!editing ? (
                  l.from_line_station_id && l.to_line_station_id ? (
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-fg-muted">
                      <span>
                        {String(s?.from_name ?? l.from_line_station_id)} ~ {String(s?.to_name ?? l.to_line_station_id)}
                      </span>
                      {s?.length_km != null ? <span>· {String(s.length_km)}km</span> : null}
                      {Number(s?.gaps ?? 0) > 0 ? <Badge tone="warn">직선 {String(s!.gaps)}곳</Badge> : null}
                    </div>
                  ) : (
                    <div className="mt-0.5 text-fg-muted">구간 없음(지도에 안 그림)</div>
                  )
                ) : (
                  <div className="mt-1 flex flex-col gap-1.5" data-testid="plan-section-edit">
                    <p className="text-[11px] text-fg-muted">
                      목록에서 고르거나 지도에서 역을 클릭하세요(첫 클릭 = 시작, 다음 = 끝).
                    </p>
                    {(['from', 'to'] as const).map((end) => (
                      <label key={end} className="flex items-center gap-2">
                        <span className="w-8 shrink-0 text-fg-muted">{end === 'from' ? '시작' : '끝'}</span>
                        <Select
                          aria-label={end === 'from' ? '구간 시작 정거장' : '구간 끝 정거장'}
                          className="h-8 min-w-0 flex-1"
                          value={ed[end] ?? ''}
                          onChange={(e) => {
                            setPreview(null);
                            setEd({ ...ed, [end]: e.target.value || null });
                          }}
                        >
                          <option value="">{lineGeo.isLoading ? '불러오는 중…' : '— 고르기'}</option>
                          {stops.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.seq}. {s.name}
                              {s.status !== 'operating' ? ` (${codeLabel('status', s.status as 'operating')})` : ''}
                            </option>
                          ))}
                        </Select>
                      </label>
                    ))}
                    {sameEnds ? <p className="text-danger">시작과 끝이 같습니다</p> : null}
                    {preview ? (
                      <div className="flex flex-wrap items-center gap-1" data-testid="plan-section-preview">
                        <Badge tone={preview.gaps ? 'warn' : 'good'}>
                          {preview.length_km != null ? `${preview.length_km}km` : '선형 없음'}
                        </Badge>
                        <span className="text-fg-muted">
                          기준 정거장 {preview.anchors}
                          {preview.gaps ? ` · OSM 선형을 못 찾아 직선으로 이은 곳 ${preview.gaps}` : ''}
                        </span>
                      </div>
                    ) : null}
                    <div className="flex flex-wrap gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        data-testid="plan-section-extract"
                        disabled={!ed.from || !ed.to || sameEnds || extract.isPending}
                        onClick={() => extract.mutate(ed)}
                      >
                        <Scissors className="size-3.5" /> {extract.isPending ? '추출 중…' : '구간 추출'}
                      </Button>
                      <Button
                        size="sm"
                        data-testid="plan-section-save"
                        disabled={!ed.from || !ed.to || sameEnds || save.isPending}
                        onClick={() => commit(ed.from, ed.to)}
                      >
                        저장
                      </Button>
                      {l.from_line_station_id ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={save.isPending}
                          onClick={() => {
                            if (window.confirm('구간을 지울까요? 지도에 이 노선 구간이 안 그려집니다.'))
                              commit(null, null);
                          }}
                        >
                          구간 지우기
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEd(null);
                          setPreview(null);
                        }}
                      >
                        취소
                      </Button>
                    </div>
                    {ed.from || ed.to ? (
                      <p className="text-[11px] text-fg-muted">
                        {stopName(ed.from)} ~ {stopName(ed.to)}
                      </p>
                    ) : null}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
