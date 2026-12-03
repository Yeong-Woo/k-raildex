/**
 * 노선 편집(지도, FR-ADM-050·070): 노선 목록(ReviewPicker: 검수 필요 빨강·정상 초록 태그와 필터)에서 노선을 고르면 그 노선을 강조하고 정거장(line_station)을 순서 번호로 보여 준다.
 * 왼쪽 목록에서 순서(위로/아래로)·삭제·km 를 고치고, "지도에서 역 추가"를 켜면 역 점 클릭으로 역을 넣는다
 * (이웃 역 사이 경로가 가장 적게 늘어나는 자리, 좌표가 없으면 끝). 저장은 노선 상세 [정거장 순서] 탭과 같은
 * PUT /v1/admin/lines/:id/stations(도메인 적용기, 행 version 확인) — editors/useLineStations.
 * 선은 현재 지도 물리화 뷰(mv_map_line, OSM)라 파생 갱신 뒤에 바뀐다. 역 점은 mv_map_station.
 * 좌표 없는 정거장(2026-11-29 사용자 지시): 행의 [좌표 찍기] → 지도 클릭(표식 끌어 다듬기) → [좌표 저장] =
 * 그 정거장 좌표(0072 — PATCH line_station, coord_source manual, 빌리기 풀림).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Marker, type MapLayerMouseEvent } from 'maplibre-gl';
import { codeLabel, isCode } from '@k-raildex/contracts';
import { CONSTRUCTION_LINE, isConstructionExpression, NO_COLOR_LINE, type LayerSpec } from '@k-raildex/map';
import { Badge, Button, Card, cn, Empty, Input, Label } from '@k-raildex/ui';
import { AlertTriangle, ArrowDown, ArrowUp, Crosshair, MapPin, Move, RotateCcw, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, apiOptional, errorText, type EntityResponse } from '../lib/api';
import { kmRegressions, type LsRow } from '../lib/line-stations';
import { useLabel } from '../form/widgets/RefInput';
import { newLineStationRow, useLineStations } from '../editors/useLineStations';
import { bestInsertIndex, round6, type Coord } from './geo';
import { boundsOf, EMPTY_FC, useGeoJsonLayer, useMapBusy, useMapClickOnce, type FeatureCollection } from './useMap';
import type { MapPanelProps } from './EditWorkspace';
import { useFeaturePopup } from './FeaturePopup';
import { BASE, OVERLAY_BEFORE, useMapPick } from './pick';
import { ReviewIssues, ReviewPicker, ReviewTag, useReviewList } from './ReviewPicker';
import { StopCoordFix } from './StopCoordFix';

/** 노선색이 없을 때(선·순서 표식·점선) — 지도와 같은 검정에 가까운 색 */
const DEFAULT_COLOR = NO_COLOR_LINE;

const SEL_LAYERS: LayerSpec[] = [
  {
    id: 'lm-sel-line',
    type: 'line',
    source: 'lm-sel',
    filter: ['!', isConstructionExpression()],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['coalesce', ['get', 'color'], NO_COLOR_LINE], 'line-width': 6 },
  },
  {
    id: 'lm-sel-line-construction',
    type: 'line',
    source: 'lm-sel',
    filter: isConstructionExpression(),
    paint: {
      'line-color': CONSTRUCTION_LINE.color,
      'line-width': 6,
      'line-dasharray': [...CONSTRUCTION_LINE.dasharray],
    },
  },
];
/** 노선정거장 순서대로 이은 선(지선별) — 순서 확인용 */
const PATH_LAYERS: LayerSpec[] = [
  {
    id: 'lm-path',
    type: 'line',
    source: 'lm-path',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-dasharray': [1, 1.5], 'line-opacity': 0.9 },
  },
];
/** 고른 노선만 정보 팝업. 역 그룹·시설·다른 노선 클릭은 고르기(useMapPick) */
const POPUP_LAYERS = ['lm-sel-line', 'lm-sel-line-construction'];

interface LineData {
  name_ko: string;
  status: string;
  color?: string | null;
}

export function LineMapEditor({
  map,
  overlay,
  keepView,
  lineId,
  onLineChange,
  onPick,
}: MapPanelProps & {
  lineId: string | null;
  /** 노선 고르기·해제(null). 역 그룹·시설 팝업의 [… 편집]은 onPick */
  onLineChange: (id: string | null) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<{ tone: 'good' | 'warn'; text: string } | null>(null);
  const markers = useRef<Marker[]>([]);
  const qc = useQueryClient();
  /** 좌표 찍기: 대상 역 그룹, 찍은(끌어 다듬는) 좌표, 이번 화면에서 저장한 좌표(지도 역 점은 파생 갱신 뒤 반영) */
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [pendingCoord, setPendingCoord] = useState<Coord | null>(null);
  const [placed, setPlaced] = useState<Map<string, Coord>>(() => new Map());
  /** 좌표 고치기(2026-11-30): 켜면 정거장 역 그룹 표식을 끌어 옮긴다. moved = 저장 전 옮긴 좌표 */
  const [fixing, setFixing] = useState(false);
  const [moved, setMoved] = useState<Map<string, Coord>>(() => new Map());
  const busy = adding || !!placingId || fixing;
  // 역 그룹 추가·좌표 찍기 중에는 OSM 객체 팝업도 끈다
  useMapBusy(map, busy);

  const stations = useQuery({
    queryKey: ['map', 'current-stations'],
    queryFn: () => apiOptional<FeatureCollection>('/v1/admin/map/current-stations'),
  });
  const lines = useQuery({
    queryKey: ['map', 'current-lines'],
    queryFn: () => apiOptional<FeatureCollection>('/v1/admin/map/current-lines'),
  });
  // OSM 선형이 없는 노선(동탄도시철도 등)은 계획 선형으로 강조·범위 맞춤
  const planLines = useQuery({
    queryKey: ['map', 'plan-lines'],
    queryFn: () => apiOptional<FeatureCollection>('/v1/admin/map/plan-lines'),
  });
  const entity = useQuery({
    queryKey: ['entity', 'line', lineId],
    enabled: !!lineId,
    queryFn: () => api<EntityResponse<LineData>>(`/v1/admin/line/${encodeURIComponent(lineId!)}`),
  });
  const review = useReviewList('line');
  const lineReview = lineId ? review.data?.items.find((it) => it.id === lineId) : undefined;
  const ls = useLineStations(lineId);
  const { rows, setRows } = ls;
  const fitWanted = useRef(!keepView);
  const [listOpen, setListOpen] = useState(false);
  /** 고른 노선 해제(노선 목록으로). 저장 안 한 정거장 순서가 있으면 묻는다 */
  const clearLine = () => {
    if (ls.dirty && !window.confirm('저장하지 않은 정거장 순서 변경이 있습니다. 버리고 노선 선택을 해제할까요?'))
      return;
    if (
      moved.size &&
      !window.confirm(`저장하지 않은 좌표 변경 ${moved.size}곳이 있습니다. 버리고 노선 선택을 해제할까요?`)
    )
      return;
    onLineChange(null);
  };
  const toggleFixing = () => {
    if (
      fixing &&
      moved.size &&
      !window.confirm(`저장하지 않은 좌표 변경 ${moved.size}곳을 버리고 좌표 고치기를 끌까요?`)
    )
      return;
    setMoved(new Map());
    setAdding(false);
    setFixing((v) => !v);
  };

  // 노선이 바뀌면 추가 모드·안내를 끈다
  useEffect(() => {
    setAdding(false);
    setMessage(null);
    setPlacingId(null);
    setPendingCoord(null);
    setFixing(false);
    setMoved(new Map());
  }, [lineId]);

  /** 역 id → 지도 좌표·이름(mv_map_station) */
  const stationInfo = useMemo(() => {
    const m = new Map<string, { coord: Coord; name: string | null }>();
    for (const f of stations.data?.features ?? []) {
      const id = f.properties?.station_id;
      const c = (f.geometry as { coordinates?: number[] } | null)?.coordinates;
      if (typeof id === 'string' && c && c.length >= 2)
        m.set(id, { coord: [c[0]!, c[1]!], name: (f.properties?.name_ko as string | null) ?? null });
    }
    return m;
  }, [stations.data]);
  /** 0072: 이 노선 정거장의 위치(자기·빌린 좌표) → 없으면 역 그룹 지도 점. 옮긴·저장한 좌표는 정거장 id 로 */
  const coordOf = (r: LsRow): Coord | null =>
    (r.id ? (moved.get(r.id) ?? placed.get(r.id)) : undefined) ??
    (r.station_geom ? [r.station_geom.lng, r.station_geom.lat] : null) ??
    stationInfo.get(r.station_id)?.coord ??
    null;

  const selFc = useMemo<FeatureCollection>(
    () =>
      lineId && (lines.data || planLines.data)
        ? {
            type: 'FeatureCollection',
            features: [...(lines.data?.features ?? []), ...(planLines.data?.features ?? [])].filter(
              (f) => f.properties?.line_id === lineId,
            ),
          }
        : EMPTY_FC,
    [lines.data, planLines.data, lineId],
  );
  const color =
    entity.data?.data.color ?? (selFc.features[0]?.properties?.color as string | null | undefined) ?? DEFAULT_COLOR;

  const pathFc = useMemo<FeatureCollection>(() => {
    const groups = new Map<string, Coord[]>();
    for (const r of rows) {
      const c = coordOf(r);
      if (!c) continue;
      const k = r.branch ?? '';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(c);
    }
    return {
      type: 'FeatureCollection',
      features: [...groups.values()]
        .filter((g) => g.length >= 2)
        .map((g) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: g }, properties: { color } })),
    };
  }, [rows, stationInfo, color, placed, moved]);

  // 노선 선·역 그룹·시설 레이어는 공용 지도(EditWorkspace)가 그린다 — 여기서는 고른 노선 강조·순서 선만(역 그룹 점 아래)
  useGeoJsonLayer(map, 'lm-sel', selFc, SEL_LAYERS, OVERLAY_BEFORE);
  useGeoJsonLayer(map, 'lm-path', pathFc, PATH_LAYERS, OVERLAY_BEFORE);

  // 추가 모드가 아닐 때만 고른 노선 정보 팝업
  useFeaturePopup(map, POPUP_LAYERS, !busy);

  // 노선을 목록에서 고르면(데이터가 다 오면 한 번) 그 노선 범위로. 대상을 바꿔 들어왔거나(keepView)
  // 지도에서 노선을 눌러 골랐으면 지도를 옮기지 않는다
  const fitted = useRef<string | null>(null);
  useEffect(() => {
    if (!map || !lineId || !fitWanted.current || fitted.current === lineId || !ls.query.data || !stations.data) return;
    const pts = ls.original.map(coordOf).filter((c): c is Coord => !!c);
    const b = boundsOf({
      type: 'FeatureCollection',
      features: [
        ...selFc.features,
        ...(pts.length
          ? [{ type: 'Feature' as const, geometry: { type: 'MultiPoint', coordinates: pts }, properties: {} }]
          : []),
      ],
    });
    fitted.current = lineId;
    if (b) map.fitBounds(b, { padding: 80, maxZoom: 13, duration: 0 });
  }, [map, lineId, ls.query.data, stations.data, selFc]);

  // 순서 번호 표식(클릭은 지도로 통과)
  const markerKey =
    JSON.stringify(rows.map((r) => [r.station_id, coordOf(r)])) + color + (placingId ?? '') + (fixing ? 'fix' : '');
  useEffect(() => {
    for (const m of markers.current) m.remove();
    markers.current = [];
    // 좌표 고치기 중에는 끌 수 있는 표식(StopCoordFix)이 대신 그린다
    if (!map || fixing) return;
    rows.forEach((r, i) => {
      const c = coordOf(r);
      if (!c || r.station_id === placingId) return;
      const el = document.createElement('div');
      el.className =
        'pointer-events-none flex size-5 items-center justify-center rounded-full border-2 bg-white text-[10px] font-bold text-black shadow';
      el.style.borderColor = color;
      el.textContent = String(i + 1);
      el.dataset.testid = 'lm-marker';
      el.title = r.station_name_ko ?? r.station_id;
      markers.current.push(new Marker({ element: el }).setLngLat(c).addTo(map));
    });
  }, [map, markerKey]);
  useEffect(
    () => () => {
      for (const m of markers.current) m.remove();
    },
    [],
  );

  // 좌표 찍기: 지도 클릭 = 새 좌표(한 번), 그 뒤 표식을 끌어 다듬는다
  useMapClickOnce(map, !!placingId && !pendingCoord, (lng, lat) => setPendingCoord([lng, lat]));
  const pendingMarker = useRef<Marker | null>(null);
  useEffect(() => {
    pendingMarker.current?.remove();
    pendingMarker.current = null;
    if (!map || !placingId || !pendingCoord) return;
    const m = new Marker({ color: '#F59E0B', draggable: true }).setLngLat(pendingCoord).addTo(map);
    m.getElement().dataset.testid = 'lm-place-marker';
    m.on('dragend', () => {
      const p = m.getLngLat();
      setPendingCoord([round6(p.lng), round6(p.lat)]);
    });
    pendingMarker.current = m;
    return () => {
      m.remove();
    };
    // 끌기 중에는 같은 표식을 유지한다(좌표가 바뀌어도 다시 만들지 않음)
  }, [map, placingId, pendingCoord === null]);
  const cancelPlacing = () => {
    setPlacingId(null);
    setPendingCoord(null);
  };
  // 0072: 좌표는 이 노선 정거장에 저장(id = 정거장 id — 저장 전 새 행은 정거장 순서를 먼저 저장해야 한다)
  const savePlace = useMutation({
    mutationFn: async ({ id, coord }: { id: string; coord: Coord }) => {
      const st = await api<EntityResponse>(`/v1/admin/line_station/${encodeURIComponent(id)}`);
      return api(`/v1/admin/line_station/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        ifMatch: st.version,
        json: {
          geom: { lat: coord[1], lng: coord[0] },
          coord_source: 'manual',
          coord_basis: null,
          coord_same_as_id: null,
        },
      });
    },
    onSuccess: async (_r, { id, coord }) => {
      setPlaced((m) => new Map(m).set(id, coord));
      cancelPlacing();
      toast.success('좌표를 저장했습니다(수기 확인)');
      await qc.invalidateQueries({ queryKey: ['entity', 'line_station', id] });
      await qc.invalidateQueries({ queryKey: ['entity', 'station'] });
      await qc.invalidateQueries({ queryKey: ['map'] });
      await qc.invalidateQueries({ queryKey: ['quality'] });
    },
    onError: (e) => toast.error(errorText(e)),
  });

  // 지도에서 역 추가: 역 점 클릭 → 넣을 자리 계산
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const infoRef = useRef(stationInfo);
  infoRef.current = stationInfo;
  /** 역 그룹을 이 노선 정거장 초안에 넣는다(이웃 역 사이 경로가 가장 적게 늘어나는 자리, 좌표가 없으면 끝) */
  const addStation = (id: string, nameKo: string | null) => {
    const name = nameKo ?? id;
    const cur = rowsRef.current;
    const at = cur.findIndex((r) => r.station_id === id);
    if (at >= 0) {
      setMessage({ tone: 'warn', text: `${name}(${id}): 이미 이 노선의 ${at + 1}번째 역입니다` });
      return;
    }
    const info = infoRef.current;
    const idx = bestInsertIndex(
      cur.map(
        (r) =>
          (r.id ? placed.get(r.id) : undefined) ??
          (r.station_geom ? ([r.station_geom.lng, r.station_geom.lat] as Coord) : null) ??
          info.get(r.station_id)?.coord ??
          null,
      ),
      info.get(id)?.coord ?? null,
    );
    const status = cur[idx - 1]?.status ?? cur[idx]?.status ?? 'operating';
    const row = { ...newLineStationRow(id, status), station_name_ko: nameKo };
    setRows([...cur.slice(0, idx), row, ...cur.slice(idx)]);
    setMessage({ tone: 'good', text: `${name}(${id}) → ${idx + 1}번째에 넣었습니다` });
  };
  const addRef = useRef(addStation);
  addRef.current = addStation;
  useEffect(() => {
    if (!map || !adding) return;
    map.getCanvas().style.cursor = 'crosshair';
    const onClick = (e: MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties as { station_id?: string; name_ko?: string } | undefined;
      if (p?.station_id) addRef.current(p.station_id, p.name_ko ?? null);
    };
    map.on('click', BASE.station![0]!, onClick);
    return () => {
      map.off('click', BASE.station![0]!, onClick);
      map.getCanvas().style.cursor = '';
    };
  }, [map, adding]);

  // 추가 모드가 아닐 때: 역 그룹·시설·다른 노선을 누르면 팝업(바로 화면을 바꾸지 않음).
  // 역 그룹은 [이 노선에 추가]로 이 화면에서 넣고, [… 편집]을 눌러야 전환한다. 고른 노선은 위 정보 팝업.
  useMapPick(
    map,
    BASE,
    null,
    (kind, id) => {
      if (kind !== 'line') return onPick(kind, id);
      fitWanted.current = false;
      onLineChange(id);
    },
    !busy,
    (hit) =>
      hit.kind === 'line' && hit.id === lineId
        ? null
        : hit.kind === 'station' && lineId
          ? [{ label: '이 노선에 추가', run: () => addRef.current(hit.id, hit.name), testId: 'pick-add' }]
          : [],
  );

  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setRows(next);
  };
  // Esc = 추가 모드 끄기, 아니면 노선 선택 해제(입력 칸에서는 무시)
  const escRef = useRef<() => void>(() => {});
  escRef.current = () =>
    placingId
      ? cancelPlacing()
      : adding
        ? setAdding(false)
        : fixing
          ? toggleFixing()
          : lineId
            ? clearLine()
            : undefined;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== 'Escape' || t?.closest('input, textarea, select, [role="dialog"]')) return;
      escRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const regress = kmRegressions(rows);
  const line = entity.data?.data;

  return (
    <>
      <aside className="flex w-96 shrink-0 flex-col gap-3 overflow-y-auto border-r border-border bg-bg-elevated p-3 text-sm">
        {/* 노선을 고른 뒤에는 목록을 접어 편집 패널에 자리를 준다(품질 검토 U-10). 목록은 숨기기만 해 찾던 조건을 그대로 둔다 */}
        <div className={cn('flex min-h-0 flex-col', !lineId ? 'flex-1' : listOpen ? 'h-64 shrink-0' : 'shrink-0')}>
          <div className="flex items-center">
            <Label>철도 노선</Label>
            {lineId ? (
              <button
                type="button"
                className="ml-auto text-xs text-primary hover:underline"
                data-testid="lm-list-toggle"
                aria-expanded={listOpen}
                onClick={() => setListOpen((o) => !o)}
              >
                {listOpen ? '목록 접기' : '다른 노선 고르기'}
              </button>
            ) : null}
          </div>
          <ReviewPicker
            type="line"
            selectedId={lineId}
            className={cn('min-h-0 flex-1', lineId && !listOpen ? 'hidden' : '')}
            onSelect={(it) => {
              fitWanted.current = true;
              setListOpen(false);
              onLineChange(it.id);
            }}
          />
        </div>
        {lineId && line ? (
          <Card className="p-3" data-testid="lm-line-summary">
            <div className="flex items-center gap-2">
              <span className="inline-block h-1.5 w-4 rounded" style={{ background: color }} />
              <strong>{line.name_ko}</strong>
              <Badge>{isCode('status', line.status) ? codeLabel('status', line.status) : line.status}</Badge>
              {lineReview ? <ReviewTag issues={lineReview.issues} className="ml-auto" /> : null}
              <button
                type="button"
                className={cn('text-fg-muted hover:text-fg', !lineReview && 'ml-auto')}
                aria-label="노선 선택 해제"
                title="노선 선택 해제(Esc)"
                data-testid="lm-clear"
                onClick={clearLine}
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="mt-0.5 text-[11px] text-fg-muted">{lineId}</div>
            {lineReview ? <ReviewIssues issues={lineReview.issues} /> : null}
            <div className="mt-2 flex flex-col gap-0.5 text-xs">
              <Link to="/data/$type/$id" params={{ type: 'line', id: lineId }} search={{}}>
                노선 상세 편집 →
              </Link>
              <Link to="/map" search={{ tab: 'edit', target: 'line', mode: 'osm', line: lineId } as never}>
                선형(OSM 배정) 점검 →
              </Link>
            </div>
          </Card>
        ) : null}
        {entity.error ? <p className="text-xs text-danger">{errorText(entity.error)}</p> : null}

        {lineId ? (
          ls.query.isLoading ? (
            <Empty>불러오는 중…</Empty>
          ) : ls.query.error ? (
            <Empty>{errorText(ls.query.error)}</Empty>
          ) : (
            <Card className="flex flex-col" data-testid="lm-stations">
              <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                <strong className="text-xs" data-testid="lm-stations-title">
                  정거장 순서 · {rows.length}개 역
                </strong>
                {ls.dirty ? (
                  <Badge tone="warn" data-testid="lm-dirty">
                    저장 안 됨
                  </Badge>
                ) : null}
                <div className="ml-auto flex items-center gap-1">
                  <Button variant="ghost" size="sm" disabled={!ls.dirty} onClick={ls.reset}>
                    <RotateCcw className="size-3.5" /> 되돌리기
                  </Button>
                  <Button size="sm" disabled={!ls.dirty || ls.save.isPending} onClick={() => ls.save.mutate()}>
                    {ls.save.isPending ? '저장 중…' : '정거장 순서 저장'}
                  </Button>
                </div>
              </div>
              <div className="flex flex-col gap-1 border-b border-border px-3 py-2">
                <Button
                  size="sm"
                  variant={fixing ? 'default' : 'outline'}
                  aria-pressed={fixing}
                  disabled={!!placingId || adding}
                  data-testid="lm-fix-toggle"
                  onClick={toggleFixing}
                >
                  <Move className="size-3.5" /> {fixing ? '좌표 고치는 중 — 끄기' : '좌표 고치기(표식 끌기)'}
                </Button>
                <Button
                  size="sm"
                  variant={adding ? 'default' : 'outline'}
                  aria-pressed={adding}
                  disabled={!!placingId || fixing}
                  onClick={() => {
                    setAdding((v) => !v);
                    setMessage(null);
                  }}
                >
                  <MapPin className="size-3.5" /> {adding ? '지도에서 역 추가 중 — 끄기' : '지도에서 역 추가'}
                </Button>
                {adding ? (
                  <p className="text-[11px] text-fg-muted">
                    역 점을 클릭하면 이웃 역 사이 경로가 가장 적게 늘어나는 자리에 넣습니다(좌표 없으면 끝). 정보 팝업은
                    꺼집니다.
                  </p>
                ) : null}
                {message ? (
                  <p
                    className={cn('text-xs', message.tone === 'warn' ? 'text-warn' : 'text-good')}
                    data-testid="lm-add-message"
                    role="status"
                  >
                    {message.text}
                  </p>
                ) : null}
              </div>
              {fixing && lineId ? (
                <StopCoordFix
                  map={map}
                  lineId={lineId}
                  rows={rows}
                  color={color}
                  moved={moved}
                  setMoved={setMoved}
                  onSaved={(coords) =>
                    setPlaced((m) => {
                      const next = new Map(m);
                      for (const [id, c] of coords) next.set(id, c);
                      return next;
                    })
                  }
                />
              ) : null}
              {regress.size ? (
                <p className="flex items-center gap-1 border-b border-border bg-warn/10 px-3 py-1.5 text-xs text-warn">
                  <AlertTriangle className="size-3.5" /> km 역행 {regress.size}곳 — 순서나 km 를 확인하세요(V-S04)
                </p>
              ) : null}
              {ls.serverErrors.length ? (
                <ul className="border-b border-border bg-danger/10 px-3 py-1.5 text-xs text-danger" role="alert">
                  {ls.serverErrors.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
              ) : null}
              {rows.length === 0 ? (
                <Empty>정거장이 없습니다. [지도에서 역 추가]로 넣으세요.</Empty>
              ) : (
                <ol className="flex flex-col">
                  {rows.map((r, i) => (
                    <li
                      key={r._key}
                      data-testid="lm-row"
                      className={cn('border-t border-border px-2 py-1 first:border-t-0', !r.id && 'bg-good/5')}
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="flex size-5 shrink-0 items-center justify-center rounded-full border-2 text-[10px] font-bold"
                          style={{ borderColor: color }}
                        >
                          {i + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <Link
                              to="/data/$type/$id"
                              params={{ type: 'station', id: r.station_id }}
                              search={{}}
                              className="truncate font-medium"
                              title={r.station_id}
                              data-testid="lm-station-name"
                            >
                              {r.station_name_ko ?? <StationName id={r.station_id} />}
                            </Link>
                            {!r.id ? <Badge tone="good">새 행</Badge> : null}
                            {r.id && moved.has(r.id) ? (
                              <Badge tone="warn" data-testid="lm-moved">
                                좌표 바뀜
                              </Badge>
                            ) : null}
                            {r.branch ? <Badge>지선 {r.branch}</Badge> : null}
                            {r.station_kind && r.station_kind !== 'station' && isCode('stationKind', r.station_kind) ? (
                              <Badge>{codeLabel('stationKind', r.station_kind)}</Badge>
                            ) : null}
                            {!coordOf(r) || placingId === r.station_id ? (
                              <button
                                type="button"
                                className={cn(
                                  'inline-flex items-center gap-0.5 rounded px-1 text-[10px]',
                                  placingId === r.station_id
                                    ? 'bg-primary text-primary-fg'
                                    : 'text-warn hover:bg-warn/10',
                                )}
                                title="이 정거장에 좌표가 없습니다 — 눌러서 지도에서 찍습니다"
                                data-testid="lm-place"
                                disabled={!!placingId && placingId !== r.station_id}
                                onClick={() => {
                                  setAdding(false);
                                  setPendingCoord(null);
                                  setPlacingId(placingId === r.station_id ? null : r.station_id);
                                }}
                              >
                                <Crosshair className="size-3" />
                                {placingId === r.station_id ? '찍는 중' : '좌표 없음 · 찍기'}
                              </button>
                            ) : null}
                            {regress.has(i) ? (
                              <span title="km 역행" className="text-warn">
                                <AlertTriangle className="size-3" />
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[10px] text-fg-muted">
                            {r.station_id} · {isCode('status', r.status) ? codeLabel('status', r.status) : r.status}
                          </div>
                        </div>
                        <Input
                          className={cn('h-7 w-16 px-1 text-xs', regress.has(i) && 'border-warn')}
                          aria-label="km"
                          type="number"
                          step="any"
                          placeholder="km"
                          value={r.km ?? ''}
                          onChange={(e) =>
                            setRows(
                              rows.map((x) =>
                                x._key === r._key
                                  ? { ...x, km: e.target.value === '' ? null : Number(e.target.value) }
                                  : x,
                              ),
                            )
                          }
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="위로"
                          disabled={i === 0}
                          onClick={() => move(i, -1)}
                        >
                          <ArrowUp className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="아래로"
                          disabled={i === rows.length - 1}
                          onClick={() => move(i, 1)}
                        >
                          <ArrowDown className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="행 삭제"
                          onClick={() => setRows(rows.filter((x) => x._key !== r._key))}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                      {placingId === r.station_id ? (
                        <div
                          className="mt-1 flex flex-wrap items-center gap-1 pl-6 text-[11px]"
                          data-testid="lm-place-bar"
                        >
                          {pendingCoord ? (
                            <>
                              <span className="text-fg-muted">
                                {pendingCoord[1]}, {pendingCoord[0]} (표식을 끌어 다듬을 수 있음)
                              </span>
                              <Button
                                size="sm"
                                disabled={savePlace.isPending || !r.id}
                                title={r.id ? undefined : '새 행 — 정거장 순서를 먼저 저장하세요'}
                                data-testid="lm-place-save"
                                onClick={() => r.id && savePlace.mutate({ id: r.id, coord: pendingCoord })}
                              >
                                {savePlace.isPending ? '저장 중…' : '좌표 저장'}
                              </Button>
                            </>
                          ) : (
                            <span className="text-fg-muted">지도를 클릭해 이 정거장의 좌표를 찍으세요</span>
                          )}
                          <Button size="sm" variant="ghost" onClick={cancelPlacing}>
                            취소
                          </Button>
                        </div>
                      ) : null}
                      {ls.rowErrors[i] ? <div className="pl-6 text-[11px] text-danger">{ls.rowErrors[i]}</div> : null}
                    </li>
                  ))}
                </ol>
              )}
              <p className="border-t border-border px-3 py-1.5 text-[11px] text-fg-muted">
                지선·역번호·노선별 상태·개통일 등 나머지 칸은{' '}
                <Link to="/data/$type/$id" params={{ type: 'line', id: lineId }} search={{ tab: 'stations' } as never}>
                  노선 상세 [정거장 순서] 탭
                </Link>
                에서 고칩니다.
              </p>
            </Card>
          )
        ) : null}

        <section className="mt-auto text-[11px] text-fg-muted">
          <ul className="flex flex-col gap-0.5">
            <li className="flex items-center gap-1">
              <span className="inline-block h-1.5 w-4" style={{ background: color }} /> 고른 노선(현재 지도 선형, 파생
              갱신 뒤 반영)
            </li>
            <li className="flex items-center gap-1">
              <span className="inline-block h-0.5 w-4 border-t-2 border-dotted" style={{ borderColor: color }} /> 역
              순서대로 이은 선(편집 중 초안)
            </li>
            <li className="flex items-center gap-1">
              <span
                className="inline-flex size-3.5 items-center justify-center rounded-full border-2 bg-white text-[8px] font-bold"
                style={{ borderColor: color }}
              >
                1
              </span>{' '}
              번호 = 노선정거장 순서(역 그룹 점 색은 다른 목록과 같은 상태 색)
            </li>
          </ul>
          <p className="mt-1">선형 © OpenStreetMap contributors, ODbL — 참고용</p>
        </section>
      </aside>
      {overlay && placingId
        ? createPortal(
            <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-md bg-primary px-3 py-1.5 text-xs text-primary-fg shadow">
              {rows.find((r) => r.station_id === placingId)?.station_name_ko ?? placingId} —{' '}
              {pendingCoord ? '표식을 끌어 다듬고 [좌표 저장]' : '지도를 클릭해 좌표를 찍으세요'} (Esc = 취소)
            </div>,
            overlay,
          )
        : null}
      {overlay && stations.data === null
        ? createPortal(
            <div className="absolute top-3 left-3 rounded-md border border-border bg-bg-elevated/95 px-3 py-2 text-xs shadow">
              현재 지도 API 가 아직 없습니다.
            </div>,
            overlay,
          )
        : null}
    </>
  );
}

function StationName({ id }: { id: string }) {
  const l = useLabel('station', id);
  return <>{l.data?.label ?? id}</>;
}
