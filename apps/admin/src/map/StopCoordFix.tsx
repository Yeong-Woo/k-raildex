/**
 * 노선 지도 편집 [정거장]의 좌표 고치기(2026-11-30 사용자 지시 → 0072 정거장 단위 — 정거장 목록·선형을 보면서 이 노선 정거장 위치를 옮긴다).
 * 켜면 이 노선 정거장 표식을 저장된 위치(자기 좌표 또는 같은 역 그룹 정거장에서 빌린 좌표 — 선형에 붙인 점이 아님)에 그리고 끌어서 옮긴다.
 * 옛 위치는 흐린 점으로 남는다. 옮긴 정거장은 자기 좌표를 갖게 되고 빌리기가 풀린다(이 정거장을 빌리던 정거장은 따라간다).
 * 옮긴 것은 모아 두었다가 좌표 출처(기관 공개 좌표·수기 확인 — 고를 때까지 비움)·근거 출처와 함께 한 변경 묶음으로 저장한다
 * (POST /v1/admin/line-stations/coords, 정거장 version 확인). 저장 전 점검: 옮긴 거리·앞뒤 정거장 거리(30km 넘으면 경고 — V-S04 상한은
 * 정차역 종류에 따라 30·50·80km)·철도 노선 표시 선형까지 거리(300m 넘으면 경고)·대응한 OSM 역과의 거리(참고).
 * OSM 좌표는 비교만 — 표식을 OSM 위치에 붙이는 기능은 두지 않는다(C-5). 노선 표시 선형(v_line_shape)을 겹쳐 볼 수 있다.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Marker, type Map as MlMap } from 'maplibre-gl';
import type { LayerSpec } from '@k-raildex/map';
import { Badge, Button, Input, Label, Select } from '@k-raildex/ui';
import { RotateCcw, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, apiOptional, errorText, qs, type EntityResponse } from '../lib/api';
import type { LsRow } from '../lib/line-stations';
import { RefInput } from '../form/widgets/RefInput';
import { haversineKm, round6, type Coord } from './geo';
import { EMPTY_FC, useGeoJsonLayer, type FeatureCollection } from './useMap';

const SHAPE_WARN_M = 300;
const GAP_WARN_KM = 30;

const SHAPE_LAYERS: LayerSpec[] = [
  {
    id: 'lm-fix-shape',
    type: 'line',
    source: 'lm-fix-shape',
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': '#7C3AED', 'line-width': 3, 'line-opacity': 0.7, 'line-dasharray': [2, 1.5] },
  },
];

const ownCoord = (r: LsRow): Coord | null => (r.station_geom ? [r.station_geom.lng, r.station_geom.lat] : null);

/** 점에서 (Multi)LineString 까지 최단 거리(m, 국지 평면 근사) */
function distToLineM(p: Coord, lines: Coord[][]): number | null {
  let best: number | null = null;
  const k = Math.cos((p[1] * Math.PI) / 180);
  const xy = (c: Coord): [number, number] => [(c[0] - p[0]) * 111_320 * k, (c[1] - p[1]) * 110_540];
  for (const line of lines)
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, ay] = xy(line[i]!);
      const [bx, by] = xy(line[i + 1]!);
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (best == null || d < best) best = d;
    }
  return best;
}

export function StopCoordFix({
  map,
  lineId,
  rows,
  color,
  moved,
  setMoved,
  onSaved,
}: {
  map: MlMap | null;
  lineId: string;
  rows: LsRow[];
  color: string;
  moved: Map<string, Coord>;
  setMoved: (m: Map<string, Coord>) => void;
  /** 저장한 좌표(파생 갱신 전에도 이 화면에 바로 그린다) */
  onSaved: (coords: Map<string, Coord>) => void;
}) {
  const qc = useQueryClient();
  const [showShape, setShowShape] = useState(true);
  const [coordSource, setCoordSource] = useState<'' | 'official' | 'manual'>('');
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [note, setNote] = useState('');

  // 노선 표시 선형(v_line_shape) — 겹쳐 보기·선형까지 거리
  const shape = useQuery({
    queryKey: ['map', 'line-own-geometry', lineId],
    queryFn: () =>
      apiOptional<{ shape: { geometry: { coordinates: Coord[][] } } | null }>(
        `/v1/admin/map/line-own-geometry/${encodeURIComponent(lineId)}`,
      ),
  });
  const shapeLines = shape.data?.shape?.geometry.coordinates ?? null;
  const shapeFc = useMemo<FeatureCollection>(
    () =>
      showShape && shapeLines
        ? {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', geometry: { type: 'MultiLineString', coordinates: shapeLines }, properties: {} },
            ],
          }
        : EMPTY_FC,
    [showShape, shapeLines],
  );
  useGeoJsonLayer(map, 'lm-fix-shape', shapeFc, SHAPE_LAYERS);

  /** 정거장별 순번·이름·저장 위치(0072 — 정거장마다 한 표식, 키 = 정거장 id) */
  const stations = useMemo(() => {
    const m = new Map<string, { n: number; name: string; own: Coord }>();
    rows.forEach((r, i) => {
      const c = ownCoord(r);
      if (c && r.id) m.set(r.id, { n: i + 1, name: r.station_name_ko ?? r.station_id, own: c });
    });
    return m;
  }, [rows]);

  // 끌 수 있는 표식(저장 좌표 또는 옮긴 좌표) + 옮긴 것의 옛 위치(흐린 점)
  const movedRef = useRef(moved);
  movedRef.current = moved;
  const markerKey = JSON.stringify([...stations].map(([id, s]) => [id, s.n, s.own, moved.get(id) ?? null])) + color;
  useEffect(() => {
    if (!map) return;
    const ms: Marker[] = [];
    for (const [id, s] of stations) {
      const now = moved.get(id);
      if (now) {
        const ghost = document.createElement('div');
        ghost.className = 'pointer-events-none size-3 rounded-full border-2 border-white bg-gray-400 opacity-70';
        ghost.dataset.testid = 'lm-fix-ghost';
        ms.push(new Marker({ element: ghost }).setLngLat(s.own).addTo(map));
      }
      const el = document.createElement('div');
      el.className = `flex size-6 cursor-grab items-center justify-center rounded-full border-2 text-[10px] font-bold shadow ${
        now ? 'bg-amber-300 text-black' : 'bg-white text-black'
      }`;
      el.style.borderColor = color;
      el.textContent = String(s.n);
      el.title = `${s.name} — 끌어서 옮기기`;
      el.dataset.testid = 'lm-fix-marker';
      el.dataset.stop = id;
      const mk = new Marker({ element: el, draggable: true }).setLngLat(now ?? s.own).addTo(map);
      mk.on('dragend', () => {
        const p = mk.getLngLat();
        setMoved(new Map(movedRef.current).set(id, [round6(p.lng), round6(p.lat)]));
      });
      ms.push(mk);
    }
    return () => {
      for (const m of ms) m.remove();
    };
  }, [map, markerKey]);

  // 대응한 OSM 객체(참고 거리) — 옮긴 정거장만
  const movedIds = [...moved.keys()];
  const osm = useQueries({
    queries: movedIds.map((id) => ({
      queryKey: ['osm-features', 'line_station', id],
      queryFn: () =>
        api<{ features: { geometry: { coordinates: Coord } }[] }>(
          `/v1/admin/map/osm-features${qs({ line_station_id: id })}`,
        ),
      staleTime: 60_000,
    })),
  });

  // 점검: 순서대로 지금 좌표(옮긴 것 우선)
  const effective = (r: LsRow): Coord | null => (r.id ? moved.get(r.id) : undefined) ?? ownCoord(r);
  const checks = movedIds.map((id, k) => {
    const s = stations.get(id)!;
    const c = moved.get(id)!;
    const i = rows.findIndex((r) => r.id === id);
    const r = rows[i]!;
    const neighbor = (d: number) => {
      for (let j = i + d; j >= 0 && j < rows.length; j += d)
        if (rows[j]!.branch === r.branch) {
          const e = effective(rows[j]!);
          return e ? { name: rows[j]!.station_name_ko ?? rows[j]!.station_id, km: haversineKm(c, e) } : null;
        }
      return null;
    };
    const prev = neighbor(-1);
    const next = neighbor(1);
    const toShape = shapeLines ? distToLineM(c, shapeLines) : null;
    const osmPts = osm[k]?.data?.features.map((f) => f.geometry.coordinates) ?? [];
    const toOsm = osmPts.length ? Math.min(...osmPts.map((o) => haversineKm(c, o) * 1000)) : null;
    return {
      id,
      name: s.name,
      n: s.n,
      movedM: Math.round(haversineKm(s.own, c) * 1000),
      prev,
      next,
      toShape: toShape == null ? null : Math.round(toShape),
      toOsm: toOsm == null ? null : Math.round(toOsm),
    };
  });
  const warnings = checks.filter(
    (c) => (c.toShape ?? 0) > SHAPE_WARN_M || (c.prev?.km ?? 0) > GAP_WARN_KM || (c.next?.km ?? 0) > GAP_WARN_KM,
  ).length;

  const save = useMutation({
    mutationFn: async () => {
      // 정거장 version(다른 곳에서 먼저 고쳤으면 409)
      const items = await Promise.all(
        movedIds.map(async (id) => {
          const st = await api<EntityResponse>(`/v1/admin/line_station/${encodeURIComponent(id)}`);
          const c = moved.get(id)!;
          return { id, geom: { lat: c[1], lng: c[0] }, version: st.version };
        }),
      );
      return api<{ changeset_id: string | null; count: number }>('/v1/admin/line-stations/coords', {
        method: 'POST',
        json: { items, coord_source: coordSource, source_id: sourceId, note: note.trim() || null },
      });
    },
    onSuccess: async (r) => {
      toast.success(
        `정거장 좌표 ${r.count}곳을 저장했습니다(${r.changeset_id ?? ''}) — 지도 점은 파생 갱신 뒤 바뀝니다`,
      );
      onSaved(new Map(moved));
      setMoved(new Map());
      await Promise.all(
        [
          ['entity', 'station'],
          ['entity', 'line_station'],
          ['line-stations'],
          ['map'],
          ['quality'],
          ['osm-features'],
        ].map((k) => qc.invalidateQueries({ queryKey: k })),
      );
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const noCoord = rows.filter((r) => !ownCoord(r)).length;
  return (
    <div className="flex flex-col gap-2 border-b border-border px-3 py-2 text-xs" data-testid="lm-fix-panel">
      <p className="text-[11px] text-fg-muted">
        번호 표식을 끌어 역 그룹 좌표를 옮깁니다(저장된 좌표 기준 — 근사 좌표 역 그룹도 자기 좌표에). 노랑 = 옮김, 회색
        점 = 옛 위치. 모아 두었다가 한 번에 저장합니다.
        {noCoord ? ` 좌표 없는 역 그룹 ${noCoord}곳은 목록의 [좌표 없음 · 찍기]로.` : ''}
      </p>
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={showShape} onChange={(e) => setShowShape(e.target.checked)} />
        노선 표시 선형 겹쳐 보기
        <span className="inline-block h-0 w-5 border-t-2 border-dashed" style={{ borderColor: '#7C3AED' }} />
        {shape.data && !shapeLines ? <span className="text-fg-muted">(표시 선형 없음)</span> : null}
      </label>
      {checks.length ? (
        <>
          <div className="flex items-center gap-2">
            <strong>옮긴 역 그룹 {checks.length}곳</strong>
            {warnings ? <Badge tone="warn">점검 {warnings}곳</Badge> : null}
            <Button size="sm" variant="ghost" className="ml-auto h-7" onClick={() => setMoved(new Map())}>
              <RotateCcw className="size-3.5" /> 모두 되돌리기
            </Button>
          </div>
          <ul className="flex flex-col gap-1" data-testid="lm-fix-list">
            {checks.map((c) => (
              <li key={c.id} className="rounded border border-border px-2 py-1" data-testid="lm-fix-row">
                <div className="flex items-center gap-1">
                  <span className="font-medium">
                    {c.n}. {c.name}
                  </span>
                  <span className="text-fg-muted">{c.movedM.toLocaleString()}m 옮김</span>
                  <button
                    type="button"
                    className="ml-auto text-fg-muted hover:text-fg"
                    aria-label={`${c.name} 되돌리기`}
                    onClick={() => {
                      const m = new Map(moved);
                      m.delete(c.id);
                      setMoved(m);
                    }}
                  >
                    <Undo2 className="size-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-x-2 text-[11px] text-fg-muted">
                  {c.prev ? (
                    <span className={c.prev.km > GAP_WARN_KM ? 'text-warn' : ''}>
                      앞 {c.prev.name} {c.prev.km.toFixed(2)}km
                    </span>
                  ) : null}
                  {c.next ? (
                    <span className={c.next.km > GAP_WARN_KM ? 'text-warn' : ''}>
                      뒤 {c.next.name} {c.next.km.toFixed(2)}km
                    </span>
                  ) : null}
                  {c.toShape != null ? (
                    <span className={c.toShape > SHAPE_WARN_M ? 'text-warn' : ''} data-testid="lm-fix-to-shape">
                      선형까지 {c.toShape.toLocaleString()}m
                    </span>
                  ) : null}
                  {c.toOsm != null ? <span>OSM 역까지 {c.toOsm.toLocaleString()}m(참고)</span> : null}
                </div>
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="lm-fix-source-kind">좌표 출처</Label>
              <Select
                id="lm-fix-source-kind"
                value={coordSource}
                onChange={(e) => setCoordSource(e.target.value as '' | 'official' | 'manual')}
              >
                <option value="">고르세요</option>
                <option value="official">기관 공개 좌표</option>
                <option value="manual">수기 확인</option>
              </Select>
            </div>
            <div>
              <Label>근거 출처(선택)</Label>
              <RefInput target="source" value={sourceId} onChange={setSourceId} />
            </div>
          </div>
          <Input
            aria-label="출처 메모"
            placeholder="출처 메모(선택, 예: 노선도 대조)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button
            size="sm"
            data-testid="lm-fix-save"
            disabled={!coordSource || save.isPending}
            title={!coordSource ? '좌표 출처를 고르세요' : undefined}
            onClick={() => save.mutate()}
          >
            {save.isPending ? '저장 중…' : `좌표 ${checks.length}곳 저장(한 변경 묶음)`}
          </Button>
          <p className="text-[11px] text-fg-muted">
            저장하면 근사 좌표 표시·좌표 빌려 오기는 지웁니다. OSM 위치는 비교만 하고 옮겨 적지 않습니다(ODbL).
          </p>
        </>
      ) : (
        <p className="text-[11px] text-fg-muted">아직 옮긴 역 그룹이 없습니다.</p>
      )}
    </div>
  );
}
