/**
 * 미래 노선 편집(FR-ADM-073, LG — 선형은 노선만 갖는다, docs/03-data-model.md 4-7-1절).
 * - `?plan=` 계획을 고르면 계획의 신설·연장 노선(안 포함) 목록에서 편집할 노선을 고른다(기본 = 첫 대표·미탈락 노선).
 *   `?line=` 만 있으면 그 노선을 바로 편집한다. 계획 표시 선형(v_plan_shape)과 기존 노선 구간은 맥락으로 함께 그린다
 * - 노선 자체 선형(line.geometries):
 *   - schematic: 지도에서 역을 차례로 클릭해 경유역(via_station_ids)을 만든다. 직선/곡선 미리 보기(곡선이면 geom 으로 저장, 직선이면 DB 가 채움)
 *   - traced·official: 지도를 클릭해 꼭짓점 추가, 꼭짓점 끌기, 되돌리기, 그리기 끝, GeoJSON 붙여넣기
 *   - 길이(하버사인) vs 계획 연장(plan_ref.length_km). 저장 = PATCH line { geometries: [...] }(If-Match, 다른 선형은 그대로)
 * - 노선 표시 선형(v_line_shape)과 표시 선형 출처(LG-9: 기본 우선순위 또는 노선마다 수동 지정 + 근거) = PATCH line { geometry_source, geometry_source_note }
 * 경유역 좌표는 자체 좌표(station.geom)만 쓴다 — 지도에서 OSM 선형에 스냅해 보이는 근사 좌표 역은 own_coord 로 바꾼다(C-6).
 * 지도 편집의 [노선] → [선형] 탭(2026-11-30)은 `embed` 로 공용 지도(EditWorkspace)에 끼운다 — 자기 지도를 만들지 않고
 * 왼쪽 목록과 지도 위 안내만 그린다. 노선 선·역 그룹 점은 공용 지도의 것(같은 레이어 id)을 쓴다.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from '@tanstack/react-router';
import { toast } from 'sonner';
import { Marker, type MapLayerMouseEvent } from 'maplibre-gl';
import { codeLabel, codes, isCode, type Code, type LineCreate, type PlanLine } from '@k-raildex/contracts';
import { currentLineLayers, currentStationLayers, GEOMETRY_QUALITY_LABELS, type LayerSpec } from '@k-raildex/map';
import { Badge, Button, Card, cn, Input, Label, Select, Textarea } from '@k-raildex/ui';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, Undo2, X } from 'lucide-react';
import { api, apiOptional, errorText, type EntityResponse } from '../lib/api';
import { RefInput } from '../form/widgets/RefInput';
import { curveThrough, lengthKm, mergeViaWithStops, parseLineGeoJson, round6, type Coord } from './geo';
import { ReviewIssues, ReviewPicker, ReviewTag, useReviewList } from './ReviewPicker';
import {
  boundsOf,
  EMPTY_FC,
  useGeoJsonLayer,
  useLayerClick,
  useMapBusy,
  useMapLibre,
  type FeatureCollection,
} from './useMap';
import { useLineEdit } from './lineEdit';
import { useFeaturePopup } from './FeaturePopup';
import { PlanSectionPanel } from './PlanSectionPanel';
import type { MapEmbed } from './EditWorkspace';

/** 노선 자체 선형 한 건(contracts ownGeometrySchema) */
type OwnGeometry = LineCreate['geometries'][number];
type Kind = OwnGeometry['kind'];
type GeometrySource = Code<'lineGeometrySource'>;
const KINDS = codes.planGeometryKind.values as readonly Kind[];

type Feature = FeatureCollection['features'][number];
type ShapeFeature = { type: 'Feature'; geometry: unknown; properties: Record<string, unknown> } | null;

/** 계획의 신설·연장 노선(plan-geometry 응답 lines) */
interface PlanLineRow {
  line_id: string;
  name_ko: string;
  alternative_name: string | null;
  role: 'new' | 'extends';
  is_representative: boolean;
  dropped: boolean;
  status: string | null;
  shape_quality: string | null;
  shape_manual: boolean | null;
}

interface PlanGeometryResponse extends FeatureCollection {
  plan: { id: string; name_ko: string };
  /** 계획 표시 선형(v_plan_shape) */
  shape: ShapeFeature;
  refs: { program_id: string; section: string | null; length_km: number | null }[];
  /** 기존 노선 구간(0052) */
  sections: Feature[];
  lines: PlanLineRow[];
}

interface LineOwnGeometryResponse extends FeatureCollection {
  line: {
    id: string;
    name_ko: string;
    alternative_name: string | null;
    stored_status: string | null;
    status: string | null;
    geometry_source: GeometrySource | null;
    geometry_source_note: string | null;
    parent_line_id: string | null;
    color: string | null;
  };
  /** 노선 표시 선형(v_line_shape) */
  shape: ShapeFeature;
  /** 이 노선에 쓸 수 있는 표시 선형 출처(우선순위 순) */
  candidates: { source: string; km: number }[];
  /** 연결된 OSM 계획 선로(osm.v_line_proposed_way) — 참고 표시 */
  osm_ways: Feature[];
  plans: { plan_id: string; name_ko: string; role: string; is_representative: boolean; dropped: boolean }[];
}

interface Via {
  id: string;
  name: string;
  coord: Coord;
}

interface Draft {
  /** 고치는 기존 선형의 순서(null = 새 선형) */
  index: number | null;
  kind: Kind;
  via: Via[];
  lines: Coord[][];
  curved: boolean;
  source_id: string | null;
  accuracy_m: string;
  method_note: string;
  note: string;
}

const KIND_COLORS: Record<Kind, string> = { schematic: '#7C3AED', traced: '#0891B2', official: '#16A34A' };
const LINE_SHAPE_COLOR = '#F59E0B';
const PLAN_SHAPE_COLOR = '#64748B';

const newDraft = (kind: Kind): Draft => ({
  index: null,
  kind,
  via: [],
  lines: [[]],
  curved: false,
  source_id: null,
  accuracy_m: '',
  method_note: '',
  note: '',
});

/** 계약 필드만(읽기 응답을 그대로 다시 보낸다) */
function contractGeometry(g: OwnGeometry): OwnGeometry {
  return {
    kind: g.kind,
    via_station_ids: g.via_station_ids ?? null,
    geom: g.geom ?? null,
    accuracy_m: g.accuracy_m ?? null,
    method_note: g.method_note ?? null,
    source_id: g.source_id,
    note: g.note ?? null,
  };
}

/** 초안이 그리는 선(경유역 = 직선/곡선) */
function draftLines(d: Draft): Coord[][] {
  if (d.kind === 'schematic') {
    const pts = d.via.map((v) => v.coord);
    return pts.length >= 2 ? [d.curved ? curveThrough(pts) : pts] : [];
  }
  return d.lines.filter((l) => l.length >= 2);
}

/** 계획의 기본 편집 노선: 첫 대표·미탈락 → 첫 미탈락 → 첫 노선 */
function defaultLine(rows: PlanLineRow[]): PlanLineRow | undefined {
  return rows.find((r) => r.is_representative && !r.dropped) ?? rows.find((r) => !r.dropped) ?? rows[0];
}

const qualityLabel = (q: unknown) => GEOMETRY_QUALITY_LABELS[String(q)] ?? String(q);
const statusLabel = (s: string | null | undefined) => (isCode('status', s) ? codeLabel('status', s) : '상태 미상');
const lineLabel = (name: string, alt: string | null | undefined) => (alt ? `${name} · ${alt}` : name);

const fc = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });

const PLAN_SHAPE_LAYERS: LayerSpec[] = [
  {
    id: 'plan-shape',
    type: 'line',
    source: 'plan-shape',
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': PLAN_SHAPE_COLOR, 'line-width': 13, 'line-opacity': 0.18 },
  },
];
const LINE_SHAPE_LAYERS: LayerSpec[] = [
  {
    id: 'line-shape',
    type: 'line',
    source: 'line-shape',
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': LINE_SHAPE_COLOR, 'line-width': 9, 'line-opacity': 0.35 },
  },
];
/** 연결된 OSM 계획 선로(참고, ODbL): 표시 선형에 쓰이지 않아도 보이게 — 청록 점선 */
const OSM_WAY_COLOR = '#0E9F6E';
const OSM_WAY_LAYERS: LayerSpec[] = [
  {
    id: 'line-osm-ways',
    type: 'line',
    source: 'line-osm-ways',
    paint: { 'line-color': OSM_WAY_COLOR, 'line-width': 3, 'line-dasharray': [1, 1.5], 'line-opacity': 0.9 },
  },
];
const EXISTING_LAYERS: LayerSpec[] = [
  {
    id: 'line-geoms',
    type: 'line',
    source: 'line-geoms',
    filter: ['==', ['geometry-type'], 'LineString'],
    paint: {
      'line-color': ['match', ['get', 'kind'], ...Object.entries(KIND_COLORS).flat(), '#64748B'],
      'line-width': 3,
      'line-dasharray': [2, 1.5],
    },
  },
  {
    id: 'line-geoms-multi',
    type: 'line',
    source: 'line-geoms',
    filter: ['==', ['geometry-type'], 'MultiLineString'],
    paint: {
      'line-color': ['match', ['get', 'kind'], ...Object.entries(KIND_COLORS).flat(), '#64748B'],
      'line-width': 3,
      'line-dasharray': [2, 1.5],
    },
  },
];
const DRAFT_LAYERS: LayerSpec[] = [
  {
    id: 'draft-line',
    type: 'line',
    source: 'draft',
    filter: ['!=', ['geometry-type'], 'Point'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#DC2626', 'line-width': 4 },
  },
  {
    id: 'draft-via',
    type: 'circle',
    source: 'draft',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': 7, 'circle-color': '#DC2626', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
  },
];

/** 바꿀 검색 키(null = 뺀다, 키가 없으면 그대로) */
export interface GeometryToolChange {
  plan?: string | null;
  line?: string | null;
}

export function PlanGeometryEditor({
  planId,
  lineId,
  lineOnly = false,
  embed,
  onChange,
}: {
  planId: string | null;
  lineId: string | null;
  /** 지도 편집 [노선] → [선형] 탭(2026-11-30): 계획 고르기 대신 노선 고르기(계획 맥락은 [계획 선형] 화면) */
  lineOnly?: boolean;
  /** 공용 지도(지도 편집)에 끼운다 — 자기 지도를 만들지 않는다 */
  embed?: MapEmbed;
  onChange: (patch: GeometryToolChange) => void;
}) {
  const qc = useQueryClient();
  // 훅 순서를 지키려고 늘 부르되, 끼울 때는 지도 칸을 그리지 않으므로 지도가 만들어지지 않는다
  const own = useMapLibre();
  const map = embed ? embed.map : own.map;
  const review = useReviewList('plan');
  const selectedPlan = planId ? review.data?.items.find((it) => it.id === planId) : undefined;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [past, setPast] = useState<Draft[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [paste, setPaste] = useState('');
  const markers = useRef<Marker[]>([]);
  const [sectionEditing, setSectionEditing] = useState(false);
  // 지도 편집 → 철도 노선에서는 저장하지 않고 통합 편집의 초안 모음에 담는다(lineEdit — 저장은 지도 위 [저장] 하나)
  const lineEdit = useLineEdit();
  const basket = lineOnly ? lineEdit : null;
  const pendingGeoms = basket?.line.geometries as OwnGeometry[] | undefined;

  const stations = useQuery({
    queryKey: ['map', 'current-stations'],
    queryFn: () => apiOptional<FeatureCollection>('/v1/admin/map/current-stations'),
  });
  const lines = useQuery({
    queryKey: ['map', 'current-lines'],
    queryFn: () => apiOptional<FeatureCollection>('/v1/admin/map/current-lines'),
  });
  // 계획(맥락): 기존 노선 구간 편집용 계획 레코드 + 계획 표시 선형·철도 노선 목록
  const planEntity = useQuery({
    queryKey: ['entity', 'plan', planId],
    enabled: !!planId,
    queryFn: () =>
      api<EntityResponse<{ name_ko: string; lines: PlanLine[] }>>(`/v1/admin/plan/${encodeURIComponent(planId!)}`),
  });
  const planGeo = useQuery({
    queryKey: ['map', 'plan-geometry', planId],
    enabled: !!planId,
    queryFn: () => api<PlanGeometryResponse>(`/v1/admin/map/plan-geometry/${encodeURIComponent(planId!)}`),
  });
  const planLines = planGeo.data?.lines ?? [];
  const activeLineId = lineId ?? (planId ? (defaultLine(planLines)?.line_id ?? null) : null);

  // 편집하는 노선
  const lineEntity = useQuery({
    queryKey: ['entity', 'line', activeLineId],
    enabled: !!activeLineId,
    queryFn: () =>
      api<
        EntityResponse<{
          name_ko: string;
          geometries: OwnGeometry[];
          geometry_source: GeometrySource | null;
          geometry_source_note: string | null;
        }>
      >(`/v1/admin/line/${encodeURIComponent(activeLineId!)}`),
  });
  // 이 노선의 정거장(순서대로) — 개략 선형은 정거장을 모두 지나야 한다(2026-12-03, 품질 X-schematic-missing-stop)
  const lineStops = useQuery({
    queryKey: ['line-stations', activeLineId],
    enabled: !!activeLineId,
    queryFn: () =>
      api<{ items: { station_id: string; station_name_ko: string | null; name_ko: string | null; status: string }[] }>(
        `/v1/admin/lines/${encodeURIComponent(activeLineId!)}/stations`,
      ),
  });
  const stopIds = (lineStops.data?.items ?? []).filter((x) => x.status !== 'closed').map((x) => x.station_id);
  const geo = useQuery({
    queryKey: ['map', 'line-own-geometry', activeLineId],
    enabled: !!activeLineId,
    queryFn: () => api<LineOwnGeometryResponse>(`/v1/admin/map/line-own-geometry/${encodeURIComponent(activeLineId!)}`),
  });

  // 노선이 바뀌면 초안을 버린다
  useEffect(() => {
    set(null, []);
    setDrawing(false);
  }, [activeLineId]);

  // 지도 이벤트 처리기가 최신 초안을 보도록 ref 로도 들고 있는다
  const draftRef = useRef<Draft | null>(null);
  const pastRef = useRef<Draft[]>([]);
  const set = (d: Draft | null, history: Draft[]) => {
    draftRef.current = d;
    pastRef.current = history;
    setDraft(d);
    setPast(history);
  };
  const update = (fn: (d: Draft) => Draft, record = true) => {
    const d = draftRef.current;
    if (!d) return;
    set(fn(d), record ? [...pastRef.current.slice(-49), d] : pastRef.current);
  };
  const undo = () => {
    const h = pastRef.current;
    const prev = h[h.length - 1];
    if (prev) set(prev, h.slice(0, -1));
  };

  const existing = geo.data?.features.filter((f) => f.properties?.kind !== 'station') ?? [];
  const shown = useMemo(
    () => fc(existing.filter((f) => draft?.index == null || f.properties?.index !== draft.index)),
    [geo.data, draft?.index],
  );
  const lineShapeFc = useMemo(() => (geo.data?.shape ? fc([geo.data.shape]) : EMPTY_FC), [geo.data]);
  const planShapeFc = useMemo(
    () => (planId && planGeo.data?.shape ? fc([planGeo.data.shape]) : EMPTY_FC),
    [planId, planGeo.data],
  );
  const [showOsm, setShowOsm] = useState(true);
  const osmWays = geo.data?.osm_ways ?? [];
  const osmFc = useMemo(() => (showOsm ? fc(geo.data?.osm_ways ?? []) : EMPTY_FC), [geo.data, showOsm]);
  const dLines = draft ? draftLines(draft) : [];
  const draftFc = useMemo(() => {
    if (!draft) return EMPTY_FC;
    const feats: Feature[] = [];
    if (dLines.length)
      feats.push({ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: dLines }, properties: {} });
    if (draft.kind === 'schematic')
      for (const v of draft.via)
        feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: v.coord }, properties: { id: v.id } });
    return fc(feats);
  }, [draft]);

  // 맥락 노선 선·역 그룹 점: 레이어 id(current-line·current-station …)가 공용 지도의 것과 같다 — 끼울 때는 공용 지도 것을 쓴다
  // (여기서 그리면 이 화면이 사라질 때 같은 id 의 공용 레이어를 지운다). 이 화면의 선은 공용 역 그룹 점 아래에 넣는다
  useGeoJsonLayer(embed ? null : map, 'ctx-lines', lines.data, currentLineLayers('ctx-lines'));
  const before = embed ? 'current-station' : undefined;
  useGeoJsonLayer(map, 'plan-shape', planShapeFc, PLAN_SHAPE_LAYERS, before);
  useGeoJsonLayer(map, 'line-shape', lineShapeFc, LINE_SHAPE_LAYERS, before);
  useGeoJsonLayer(map, 'line-osm-ways', osmFc, OSM_WAY_LAYERS, before);
  useGeoJsonLayer(map, 'line-geoms', shown, EXISTING_LAYERS, before);
  useGeoJsonLayer(map, 'draft', draftFc, DRAFT_LAYERS, before);
  useGeoJsonLayer(embed ? null : map, 'stations', stations.data, currentStationLayers('stations'));

  // 편집 중이 아닐 때만 역·철도 노선 정보 팝업(편집 중 클릭은 경유역·꼭짓점 추가)
  useFeaturePopup(map, ['current-station', 'current-line', 'current-line-construction'], !draft && !sectionEditing);
  // 편집 중에는 공용 지도의 다른 팝업(OSM 객체 점 등)이 클릭을 가로채지 않게
  useMapBusy(map, draft != null || sectionEditing);

  // 노선을 고르면 노선 선형 범위로(노선 선형이 없으면 계획 표시 선형). 공용 지도에서 탭을 바꿔 들어왔으면 처음 노선은 그대로 둔다
  const keepLine = useRef(embed?.keepView ? lineId : null);
  useEffect(() => {
    if (!map) return;
    if (geo.data && keepLine.current) {
      const same = geo.data.line.id === keepLine.current;
      keepLine.current = null;
      if (same) return;
    }
    const own = geo.data
      ? [...geo.data.features, ...(geo.data.shape ? [geo.data.shape] : []), ...geo.data.osm_ways]
      : [];
    const b = boundsOf(fc(own)) ?? (planId && planGeo.data?.shape ? boundsOf(fc([planGeo.data.shape])) : null);
    if (b) map.fitBounds(b, { padding: 80, maxZoom: 13, duration: 0 });
  }, [map, geo.data?.line.id, planGeo.data?.plan.id]);

  // schematic: 역 클릭 → 경유역 추가
  const schematic = draft?.kind === 'schematic';
  useLayerClick(
    map,
    'current-station',
    (e) => {
      const f = e.features?.[0];
      const p = f?.properties as { station_id?: string; name_ko?: string; own_coord?: string | Coord } | undefined;
      if (!p?.station_id) return;
      const own = typeof p.own_coord === 'string' ? (JSON.parse(p.own_coord) as Coord | null) : (p.own_coord ?? null);
      const coord = own ?? ((f!.geometry as { coordinates: Coord }).coordinates.slice(0, 2) as Coord);
      const id = p.station_id;
      update((d) =>
        d.via[d.via.length - 1]?.id === id ? d : { ...d, via: [...d.via, { id, name: p.name_ko ?? id, coord }] },
      );
    },
    schematic,
  );

  // traced·official 그리기: 지도 클릭 → 마지막 줄에 꼭짓점
  useEffect(() => {
    if (!map || !drawing || !draft || draft.kind === 'schematic') return;
    map.getCanvas().style.cursor = 'crosshair';
    const onClick = (e: MapLayerMouseEvent) => {
      if (e.originalEvent.target !== map.getCanvas()) return; // 꼭짓점 표식 클릭은 무시
      const c: Coord = [round6(e.lngLat.lng), round6(e.lngLat.lat)];
      update((d) => {
        const ls = d.lines.length ? d.lines.map((l) => [...l]) : [[]];
        ls[ls.length - 1]!.push(c);
        return { ...d, lines: ls };
      });
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
      map.getCanvas().style.cursor = '';
    };
  }, [map, drawing, draft?.kind]);

  // 꼭짓점 표식(끌기)
  const vertexKey = draft && draft.kind !== 'schematic' ? JSON.stringify(draft.lines) : '';
  useEffect(() => {
    for (const m of markers.current) m.remove();
    markers.current = [];
    if (!map || !draft || draft.kind === 'schematic') return;
    draft.lines.forEach((l, li) =>
      l.forEach((c, ci) => {
        const el = document.createElement('div');
        el.className = 'size-3 rounded-full border-2 border-white bg-[#DC2626] shadow';
        el.dataset.testid = 'draft-vertex';
        const m = new Marker({ element: el, draggable: true }).setLngLat(c).addTo(map);
        m.on('dragend', () => {
          const p = m.getLngLat();
          update((d) => {
            const ls = d.lines.map((x) => [...x]);
            ls[li]![ci] = [Math.round(p.lng * 1e6) / 1e6, Math.round(p.lat * 1e6) / 1e6];
            return { ...d, lines: ls };
          });
        });
        markers.current.push(m);
      }),
    );
  }, [map, vertexKey]);
  useEffect(
    () => () => {
      for (const m of markers.current) m.remove();
    },
    [],
  );

  const startEdit = (i: number) => {
    const g = lineEntity.data?.data.geometries[i];
    if (!g) return;
    const viaFeats = new Map(
      (geo.data?.features ?? [])
        .filter((f) => f.properties?.kind === 'station')
        .map((f) => [String(f.properties!.station_id), f]),
    );
    setDrawing(false);
    set(
      {
        index: i,
        kind: g.kind,
        via: (g.via_station_ids ?? []).map((id) => {
          const f = viaFeats.get(id);
          return {
            id,
            name: String(f?.properties?.name_ko ?? id),
            coord: ((f?.geometry as { coordinates?: Coord } | undefined)?.coordinates ?? [0, 0]) as Coord,
          };
        }),
        lines: g.kind === 'schematic' ? [[]] : ((g.geom?.coordinates as Coord[][] | undefined) ?? [[]]),
        // 저장된 schematic geom 이 경유역 직선보다 점이 많으면 곡선으로 저장한 것
        curved:
          g.kind === 'schematic' &&
          (g.geom?.coordinates?.[0]?.length ?? 0) > (g.via_station_ids?.length ?? 0) &&
          (g.via_station_ids?.length ?? 0) > 2,
        source_id: g.source_id,
        accuracy_m: g.accuracy_m == null ? '' : String(g.accuracy_m),
        method_note: g.method_note ?? '',
        note: g.note ?? '',
      },
      [],
    );
  };

  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: ['entity', 'line', activeLineId] });
    await qc.invalidateQueries({ queryKey: ['map'] });
    await qc.invalidateQueries({ queryKey: ['quality'] });
  };
  const save = useMutation({
    mutationFn: async (next: OwnGeometry[]) =>
      api(`/v1/admin/line/${encodeURIComponent(activeLineId!)}`, {
        method: 'PATCH',
        ifMatch: lineEntity.data!.version,
        json: { geometries: next },
      }),
    onSuccess: async () => {
      toast.success('노선 선형을 저장했습니다');
      set(null, []);
      setDrawing(false);
      await invalidate();
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const base = (pendingGeoms ?? lineEntity.data?.data.geometries ?? []).map(contractGeometry);
  /** 선형 목록을 바꾼다 — 통합 편집이면 초안에 담고, 아니면 바로 저장 */
  const commit = (next: OwnGeometry[]) => {
    if (!basket) return save.mutate(next);
    basket.patchLine({ geometries: next });
    set(null, []);
    setDrawing(false);
  };
  const problems: string[] = [];
  if (draft) {
    if (!draft.source_id) problems.push('출처를 고르세요');
    if (draft.kind === 'schematic' && draft.via.length < 2) problems.push('경유역을 2개 이상 클릭하세요');
    if (draft.kind !== 'schematic' && !dLines.length) problems.push('선을 그리거나 GeoJSON 을 붙여 넣으세요');
    if (draft.accuracy_m !== '' && !/^\d+$/.test(draft.accuracy_m)) problems.push('정확도는 0 이상 정수(m)');
    if (draft.kind !== 'schematic' && draft.accuracy_m === '') problems.push('도면 추출·공식 좌표는 정확도(m)가 필요');
    if (draft.kind !== 'schematic' && !draft.method_note.trim())
      problems.push('도면 추출·공식 좌표는 방법 메모가 필요');
  }
  const submit = () => {
    if (!draft || problems.length) return;
    const item: OwnGeometry = {
      kind: draft.kind,
      via_station_ids: draft.kind === 'schematic' ? draft.via.map((v) => v.id) : null,
      // schematic 직선은 DB 가 경유역으로 채운다(geom NULL), 곡선이면 보간 결과를 표시용으로 저장
      geom:
        draft.kind === 'schematic' && !draft.curved
          ? null
          : { type: 'MultiLineString', coordinates: draftLines(draft) },
      accuracy_m: draft.accuracy_m === '' ? null : Number(draft.accuracy_m),
      method_note: draft.method_note.trim() || null,
      source_id: draft.source_id!,
      note: draft.note.trim() || null,
    };
    commit(draft.index == null ? [...base, item] : base.map((g, i) => (i === draft.index ? item : g)));
  };
  const remove = (i: number) => {
    if (!window.confirm(`${i + 1}번 선형을 지울까요?`)) return;
    commit(base.filter((_, j) => j !== i));
  };

  const applyPaste = () => {
    try {
      const g = parseLineGeoJson(paste);
      update((d) => ({ ...d, lines: g.coordinates }));
      setPaste('');
      setDrawing(false);
      const b = boundsOf(fc([{ type: 'Feature', geometry: g, properties: {} }]));
      if (b && map) map.fitBounds(b, { padding: 80, maxZoom: 14 });
      toast.success(`선 ${g.coordinates.length}개를 불러왔습니다`);
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const km = lengthKm(dLines);
  const refs = planId ? (planGeo.data?.refs.filter((r) => r.length_km != null) ?? []) : [];
  const planShape = planGeo.data?.shape?.properties;
  const lineInfo = geo.data?.line;
  // 표시 선형 출처: 초안에 담긴 값이 있으면 그것
  const srcNow = (
    basket && 'geometry_source' in basket.line ? basket.line.geometry_source : (lineInfo?.geometry_source ?? null)
  ) as GeometrySource | null;
  const srcNoteNow = (
    basket && 'geometry_source' in basket.line
      ? basket.line.geometry_source_note
      : (lineInfo?.geometry_source_note ?? null)
  ) as string | null;
  const attribution = lines.data?.attribution ?? geo.data?.attribution ?? planGeo.data?.attribution;

  const aside = (
    <aside className="flex w-96 shrink-0 flex-col gap-3 overflow-y-auto border-r border-border bg-bg-elevated p-3 text-sm">
      <div className={cn('flex min-h-0 flex-col', planId || activeLineId ? 'h-72 shrink-0' : 'min-h-96 flex-1')}>
        <Label>{lineOnly ? '철도 노선' : '계획'}</Label>
        {lineOnly ? (
          <ReviewPicker
            type="line"
            selectedId={lineId}
            className="min-h-0 flex-1"
            onSelect={(it) => onChange({ line: it.id })}
          />
        ) : (
          <ReviewPicker
            type="plan"
            selectedId={planId}
            className="min-h-0 flex-1"
            onSelect={(it) => onChange({ plan: it.id, line: null })}
          />
        )}
      </div>
      {planId ? (
        <Card className="p-3" data-testid="plan-selected">
          <div className="flex items-center gap-2">
            <strong className="min-w-0 truncate">
              {selectedPlan?.name_ko ?? planGeo.data?.plan.name_ko ?? planId}
            </strong>
            {selectedPlan ? <ReviewTag issues={selectedPlan.issues} /> : null}
            <button
              className="ml-auto text-fg-muted hover:text-fg"
              aria-label="계획 선택 해제"
              onClick={() => onChange({ plan: null, line: null })}
            >
              <X className="size-4" />
            </button>
          </div>
          {selectedPlan ? <ReviewIssues issues={selectedPlan.issues} /> : null}
          {planGeo.data ? (
            <div className="mt-2 border-t border-border pt-2" data-testid="plan-shape">
              <div className="mb-1 text-xs font-semibold text-fg-muted">계획 표시 선형(v_plan_shape) — 맥락</div>
              {planShape ? (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className="inline-block h-1.5 w-4"
                    style={{ background: PLAN_SHAPE_COLOR, opacity: 0.5 }}
                    aria-hidden
                  />
                  <Badge tone={planShape.quality === 'schematic' ? 'warn' : 'good'}>
                    {qualityLabel(planShape.quality)}
                  </Badge>
                  {planShape.length_km != null ? <span>{String(planShape.length_km)}km</span> : null}
                  {planShape.odbl ? <span className="text-[11px] text-fg-muted">OSM(ODbL)</span> : null}
                </div>
              ) : (
                <p className="text-xs text-fg-muted">없음</p>
              )}
              <div className="mt-1 text-xs text-fg-muted">
                계획 연장(상위 계획 반영):{' '}
                {refs.length
                  ? refs.map((r) => `${r.length_km}km${r.section ? `(${r.section})` : ''}`).join(' · ')
                  : '미확인'}
              </div>
            </div>
          ) : null}
        </Card>
      ) : !activeLineId ? (
        <p className="text-xs text-fg-muted">
          {lineOnly
            ? '선형을 편집할 노선을 고르세요. 계획 맥락(계획 표시 선형·기존 노선 구간·여러 안)은 [계획 선형] 화면에서 봅니다.'
            : '계획을 고르면 그 계획의 신설·연장 노선(여러 안)과 계획 표시 선형·기존 노선 구간을 봅니다. 노선을 골라 선형을 편집하거나 [지도 편집]의 노선 [선형] 탭에서 엽니다.'}
        </p>
      ) : null}

      {planId && planGeo.data ? (
        <section data-testid="plan-lines">
          <h2 className="mb-1 text-xs font-semibold text-fg-muted">계획의 신설·연장 노선 {planLines.length}개</h2>
          {planLines.length ? (
            <ul className="flex flex-col gap-1">
              {planLines.map((r) => (
                <li key={`${r.line_id}-${r.role}`}>
                  <button
                    type="button"
                    data-testid="plan-line-row"
                    data-id={r.line_id}
                    aria-pressed={r.line_id === activeLineId}
                    className={cn(
                      'flex w-full flex-col gap-0.5 rounded border border-border px-2 py-1 text-left hover:bg-muted',
                      r.line_id === activeLineId && 'border-primary bg-primary/5',
                      r.dropped && 'opacity-60',
                    )}
                    onClick={() => onChange({ line: r.line_id })}
                  >
                    <span className="flex flex-wrap items-center gap-1">
                      <Badge>{codeLabel('planLineRole', r.role)}</Badge>
                      <strong className="min-w-0 truncate">{lineLabel(r.name_ko, r.alternative_name)}</strong>
                      {r.is_representative ? <Badge tone="good">대표</Badge> : <Badge>대표 아님</Badge>}
                      {r.dropped ? <Badge tone="danger">탈락</Badge> : null}
                    </span>
                    <span className="text-[11px] text-fg-muted">
                      {r.line_id} · {statusLabel(r.status)} · 선형{' '}
                      {r.shape_quality ? qualityLabel(r.shape_quality) : '없음'}
                      {r.shape_manual ? '(수동 지정)' : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p
              className="rounded border border-dashed border-border p-2 text-xs text-fg-muted"
              data-testid="plan-no-lines"
            >
              이 계획에는 신설·연장 노선이 없습니다. 선형은 이제 노선이 갖습니다 — 계획 편집의 [노선과 역할] → [새 노선
              만들기]로 노선을 더한 뒤 여기서 선형을 그리세요.{' '}
              <Link to="/data/$type/$id" params={{ type: 'plan', id: planId }} className="underline">
                계획 편집 열기
              </Link>
            </p>
          )}
        </section>
      ) : null}

      {planId && planGeo.data ? (
        <PlanSectionPanel
          map={map}
          planId={planId}
          version={planEntity.data?.version}
          lines={planEntity.data?.data.lines ?? []}
          sections={planGeo.data.sections ?? []}
          disabled={draft != null}
          onEditingChange={setSectionEditing}
        />
      ) : null}

      {activeLineId ? (
        <Card className="p-3" data-testid="line-selected">
          <div className="flex items-center gap-2">
            {lineInfo?.color ? (
              <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: lineInfo.color }} />
            ) : null}
            <strong className="min-w-0 truncate">
              {lineInfo ? lineLabel(lineInfo.name_ko, lineInfo.alternative_name) : activeLineId}
            </strong>
            <Link
              to="/data/$type/$id"
              params={{ type: 'line', id: activeLineId }}
              className="text-xs text-fg-muted underline"
            >
              노선 상세
            </Link>
            {!lineOnly ? (
              <Link
                to="/map"
                search={{ tab: 'edit', target: 'line', mode: 'shape', line: activeLineId } as never}
                className="text-xs text-fg-muted underline"
                data-testid="open-line-map"
              >
                지도 편집
              </Link>
            ) : null}
            {lineId ? (
              <button
                className="ml-auto text-fg-muted hover:text-fg"
                aria-label="노선 선택 해제"
                onClick={() => onChange({ line: null })}
              >
                <X className="size-4" />
              </button>
            ) : null}
          </div>
          <p className="mt-0.5 text-[11px] text-fg-muted">
            {activeLineId}
            {lineInfo ? ` · ${statusLabel(lineInfo.status)}${lineInfo.stored_status ? '' : '(계획에서 계산)'}` : ''}
          </p>
          {geo.data?.plans.length ? (
            <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px]" data-testid="line-plans">
              <span className="text-fg-muted">이 노선을 잇는 계획:</span>
              {geo.data.plans.map((p) => (
                <button
                  key={`${p.plan_id}-${p.role}`}
                  type="button"
                  className={cn('underline', p.plan_id === planId ? 'font-semibold' : 'text-fg-muted')}
                  onClick={() => onChange({ plan: p.plan_id, line: activeLineId })}
                >
                  {p.name_ko}({isCode('planLineRole', p.role) ? codeLabel('planLineRole', p.role) : p.role}
                  {p.is_representative ? '' : '·대표 아님'}
                  {p.dropped ? '·탈락' : ''})
                </button>
              ))}
            </div>
          ) : null}
        </Card>
      ) : null}

      {activeLineId && geo.data ? (
        <>
          <Card className="p-3" data-testid="line-shape">
            <div className="mb-1 text-xs font-semibold text-fg-muted">노선 표시 선형(v_line_shape)</div>
            {geo.data.shape ? (
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="inline-block h-1.5 w-4"
                  style={{ background: LINE_SHAPE_COLOR, opacity: 0.6 }}
                  aria-hidden
                />
                <Badge tone={geo.data.shape.properties.quality === 'schematic' ? 'warn' : 'good'}>
                  {qualityLabel(geo.data.shape.properties.quality)}
                </Badge>
                {geo.data.shape.properties.manual ? <Badge tone="warn">수동 지정</Badge> : null}
                {geo.data.shape.properties.length_km != null ? (
                  <span>{String(geo.data.shape.properties.length_km)}km</span>
                ) : null}
                {geo.data.shape.properties.odbl ? <span className="text-[11px] text-fg-muted">OSM(ODbL)</span> : null}
              </div>
            ) : (
              <p className="text-xs text-fg-muted">없음</p>
            )}
            {osmWays.length ? (
              <div className="mt-2 flex flex-col gap-1 text-xs" data-testid="line-osm-ways">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={showOsm} onChange={(e) => setShowOsm(e.target.checked)} />
                  <span
                    className="inline-block h-0 w-5 border-t-2 border-dotted"
                    style={{ borderColor: OSM_WAY_COLOR }}
                  />
                  연결된 OSM 계획 선로 {osmWays.length}개 ·{' '}
                  {Math.round(osmWays.reduce((n, f) => n + Number(f.properties?.length_km ?? 0), 0) * 10) / 10}km
                  <Link
                    to="/osm"
                    search={{ view: 'objects', cat: 'proposed', ref: `w${String(osmWays[0]!.properties?.way_id)}` }}
                    className="ml-1 text-fg-muted underline"
                  >
                    OSM 객체
                  </Link>
                </label>
                {geo.data.shape && geo.data.shape.properties.quality !== 'osm_proposed' ? (
                  <span className="text-fg-muted">
                    표시 선형에는 쓰이지 않습니다 — {qualityLabel(geo.data.shape.properties.quality)} 선형이
                    {geo.data.shape.properties.manual ? ' 수동 지정돼 있습니다' : ' 우선순위에서 앞섭니다'}. 지도에는
                    참고로만 그립니다.
                  </span>
                ) : null}
              </div>
            ) : null}
            <GeometrySourceControl
              key={`${activeLineId}-${String(srcNow ?? '')}-${String(srcNoteNow ?? '')}`}
              lineId={activeLineId}
              version={lineEntity.data?.version}
              current={srcNow}
              currentNote={srcNoteNow}
              onPick={basket ? (patch) => basket.patchLine(patch) : undefined}
              pending={!!basket && 'geometry_source' in basket.line}
              candidates={geo.data.candidates}
              disabled={draft != null}
              onSaved={invalidate}
            />
          </Card>
          <section>
            <h2 className="mb-1 text-xs font-semibold text-fg-muted">
              노선 자체 선형 {base.length}개
              {pendingGeoms ? (
                <span className="ml-1 font-normal text-warn" data-testid="line-geometry-pending">
                  저장 전 — 지도 위 [저장]을 누르면 반영되고 지도에 그려집니다(다시 고치려면 저장한 뒤에)
                </span>
              ) : null}
            </h2>
            <ul className="flex flex-col gap-1" data-testid="line-geometries">
              {pendingGeoms
                ? base.map((g, i) => (
                    <li
                      key={i}
                      className="flex items-center gap-2 rounded border border-dashed border-border px-2 py-1"
                      data-testid="line-geometry-row"
                    >
                      <span
                        className="inline-block size-2.5 rounded-full"
                        style={{ background: KIND_COLORS[g.kind] }}
                      />
                      <span>
                        {i + 1}. {codeLabel('planGeometryKind', g.kind)}
                      </span>
                      <span className="text-xs text-fg-muted">
                        {g.via_station_ids ? ` 경유역 ${g.via_station_ids.length}` : ''}
                        {g.accuracy_m != null ? ` · ±${String(g.accuracy_m)}m` : ''}
                      </span>
                      <button
                        type="button"
                        className="ml-auto text-fg-muted hover:text-danger"
                        aria-label={`${i + 1}번 선형 삭제`}
                        onClick={() => remove(i)}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))
                : null}
              {(pendingGeoms ? [] : existing).map((f) => {
                const p = f.properties!;
                const i = Number(p.index);
                return (
                  <li
                    key={i}
                    className={cn(
                      'flex items-center gap-2 rounded border border-border px-2 py-1',
                      draft?.index === i && 'border-primary',
                    )}
                    data-testid="line-geometry-row"
                  >
                    <span
                      className="inline-block size-2.5 rounded-full"
                      style={{ background: KIND_COLORS[p.kind as Kind] }}
                    />
                    <span>
                      {i + 1}. {codeLabel('planGeometryKind', String(p.kind) as Kind)}
                    </span>
                    <span className="text-xs text-fg-muted">
                      {p.length_km != null ? `${String(p.length_km)}km` : ''}
                      {Array.isArray(p.via_station_ids) ? ` · 경유역 ${p.via_station_ids.length}` : ''}
                      {p.accuracy_m != null ? ` · ±${String(p.accuracy_m)}m` : ''}
                    </span>
                    <span className="ml-auto flex gap-1">
                      <button
                        type="button"
                        className="text-fg-muted hover:text-fg"
                        aria-label={`${i + 1}번 선형 편집`}
                        onClick={() => startEdit(i)}
                      >
                        <Pencil className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        className="text-fg-muted hover:text-danger"
                        aria-label={`${i + 1}번 선형 삭제`}
                        onClick={() => remove(i)}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
            {!draft ? (
              <div className="mt-2 flex flex-wrap gap-1">
                {KINDS.map((k) => (
                  <Button
                    key={k}
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      set(newDraft(k), []);
                      setDrawing(k !== 'schematic');
                    }}
                  >
                    <Plus className="size-3.5" /> {codeLabel('planGeometryKind', k)}
                  </Button>
                ))}
              </div>
            ) : null}
          </section>
        </>
      ) : null}

      {draft ? (
        <Card className="flex flex-col gap-2 p-3" data-testid="geometry-draft">
          <div className="flex items-center gap-2">
            <strong>{draft.index == null ? '새 선형' : `${draft.index + 1}번 선형 편집`}</strong>
            <Select
              aria-label="선형 종류"
              className="ml-auto h-8 w-36"
              value={draft.kind}
              onChange={(e) => {
                const kind = e.target.value as Kind;
                update((d) => ({ ...d, kind }));
                setDrawing(kind !== 'schematic');
              }}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {codeLabel('planGeometryKind', k)}
                </option>
              ))}
            </Select>
          </div>

          {draft.kind === 'schematic' ? (
            <>
              <p className="text-xs text-fg-muted">지도에서 역을 차례로 클릭하세요(아래에서 찾아 더해도 됩니다).</p>
              <ol className="flex flex-col gap-0.5" data-testid="via-list">
                {draft.via.map((v, i) => (
                  <li key={`${v.id}-${i}`} className="flex items-center gap-1 text-xs">
                    <span className="w-5 text-right text-fg-muted">{i + 1}.</span>
                    <span>{v.name}</span>
                    <span className="text-fg-muted">{v.id}</span>
                    <span className="ml-auto flex gap-0.5">
                      <button
                        type="button"
                        aria-label="위로"
                        disabled={i === 0}
                        onClick={() =>
                          update((d) => {
                            const via = [...d.via];
                            [via[i - 1], via[i]] = [via[i]!, via[i - 1]!];
                            return { ...d, via };
                          })
                        }
                      >
                        <ArrowUp className="size-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="아래로"
                        disabled={i === draft.via.length - 1}
                        onClick={() =>
                          update((d) => {
                            const via = [...d.via];
                            [via[i + 1], via[i]] = [via[i]!, via[i + 1]!];
                            return { ...d, via };
                          })
                        }
                      >
                        <ArrowDown className="size-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="빼기"
                        onClick={() => update((d) => ({ ...d, via: d.via.filter((_, j) => j !== i) }))}
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
              <AddStation
                onAdd={(v) => update((d) => ({ ...d, via: [...d.via, v] }))}
                stations={stations.data ?? null}
              />
              {stopIds.length
                ? (() => {
                    const missing = stopIds.filter((id) => !draft.via.some((v) => v.id === id));
                    const merged = mergeViaWithStops(
                      draft.via.map((v) => v.id),
                      stopIds,
                    );
                    const same = merged.length === draft.via.length && merged.every((id, i) => id === draft.via[i]!.id);
                    return (
                      <div className="flex items-center gap-2 text-xs" data-testid="via-sync">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={same}
                          onClick={() => {
                            const byId = new Map(draft.via.map((v) => [v.id, v]));
                            const noCoord: string[] = [];
                            const via: Via[] = [];
                            for (const id of merged) {
                              const have = byId.get(id);
                              if (have) {
                                via.push(have);
                                continue;
                              }
                              const f = stations.data?.features.find((x) => x.properties?.station_id === id);
                              const p = f?.properties;
                              if (!f || !p) {
                                const it = lineStops.data?.items.find((x) => x.station_id === id);
                                noCoord.push(it?.name_ko ?? it?.station_name_ko ?? id);
                                continue;
                              }
                              const coord =
                                (p.own_coord as Coord | null) ??
                                ((f.geometry as { coordinates: Coord }).coordinates.slice(0, 2) as Coord);
                              via.push({ id, name: String(p.name_ko ?? id), coord });
                            }
                            update((d) => ({ ...d, via }));
                            if (noCoord.length)
                              toast.error(
                                `좌표가 없어 넣지 못한 정거장: ${noCoord.join(', ')} — 좌표(또는 좌표 빌림)를 먼저 넣으세요`,
                              );
                            else
                              toast.success('노선의 정거장을 경유 목록에 반영했습니다 — 선 모양을 확인하고 저장하세요');
                          }}
                        >
                          노선의 정거장 반영
                        </Button>
                        <span className={missing.length ? 'text-warn' : 'text-fg-muted'}>
                          {missing.length
                            ? `정거장 ${stopIds.length}곳 중 ${missing.length}곳이 경유 목록에 없습니다`
                            : same
                              ? `정거장 ${stopIds.length}곳을 모두 지납니다`
                              : '정거장 순서가 노선과 다릅니다'}
                        </span>
                      </div>
                    );
                  })()
                : null}
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={draft.curved}
                  onChange={(e) => update((d) => ({ ...d, curved: e.target.checked }))}
                />
                곡선으로 잇기(미리 보기·저장. 끄면 경유역 직선)
              </label>
            </>
          ) : (
            <>
              <div className="flex flex-wrap gap-1">
                <Button
                  size="sm"
                  variant={drawing ? 'secondary' : 'outline'}
                  onClick={() => setDrawing((x) => !x)}
                  data-testid="draw-toggle"
                >
                  <Pencil className="size-3.5" /> {drawing ? '그리기 끝' : '이어 그리기'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!draft.lines[draft.lines.length - 1]?.length}
                  onClick={() => update((d) => ({ ...d, lines: [...d.lines, []] }))}
                >
                  새 줄
                </Button>
                <Button size="sm" variant="ghost" onClick={() => update((d) => ({ ...d, lines: [[]] }))}>
                  모두 지우기
                </Button>
              </div>
              <p className="text-xs text-fg-muted">
                지도를 클릭하면 꼭짓점이 더해지고, 꼭짓점을 끌면 옮겨집니다. 꼭짓점{' '}
                {draft.lines.reduce((s, l) => s + l.length, 0)}개 · 줄 {draft.lines.filter((l) => l.length).length}개
              </p>
              <Textarea
                aria-label="GeoJSON 붙여넣기"
                placeholder="GeoJSON(LineString·MultiLineString·Feature) 붙여넣기 — 좌표는 [경도, 위도]"
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                className="min-h-16 font-mono text-xs"
              />
              <Button size="sm" variant="outline" disabled={!paste.trim()} onClick={applyPaste}>
                붙여 넣은 선으로 바꾸기
              </Button>
            </>
          )}

          <div className="rounded bg-muted px-2 py-1 text-xs" data-testid="draft-length">
            길이 <strong>{km.toFixed(2)}km</strong>
            {planId ? (
              <span className="block text-fg-muted">
                계획 연장 {refs.length ? refs.map((r) => `${r.length_km}km`).join(' / ') : '미확인'}
                {refs[0]?.length_km ? ` (차이 ${(km - refs[0].length_km).toFixed(2)}km)` : ''}
              </span>
            ) : null}
          </div>

          <div data-testid="geometry-source">
            <Label>출처(필수)</Label>
            <RefInput
              target="source"
              value={draft.source_id}
              onChange={(v) => update((d) => ({ ...d, source_id: v }))}
            />
          </div>
          <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2">
            <Label htmlFor="geom-accuracy">정확도(m)</Label>
            <Input
              id="geom-accuracy"
              inputMode="numeric"
              value={draft.accuracy_m}
              onChange={(e) => update((d) => ({ ...d, accuracy_m: e.target.value.trim() }), false)}
            />
            <Label htmlFor="geom-method">방법 메모</Label>
            <Input
              id="geom-method"
              value={draft.method_note}
              placeholder="예: 기본계획 도면 1:25,000 에서 추출"
              onChange={(e) => update((d) => ({ ...d, method_note: e.target.value }), false)}
            />
            <Label htmlFor="geom-note">비고</Label>
            <Input
              id="geom-note"
              value={draft.note}
              onChange={(e) => update((d) => ({ ...d, note: e.target.value }), false)}
            />
          </div>
          {problems.length ? (
            <ul className="text-xs text-warn" data-testid="draft-problems">
              {problems.map((p) => (
                <li key={p}>· {p}</li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!!problems.length || save.isPending} onClick={submit}>
              {save.isPending ? '저장 중…' : basket ? '선형 담기' : '선형 저장'}
            </Button>
            <Button size="sm" variant="outline" disabled={!past.length} onClick={undo}>
              <Undo2 className="size-3.5" /> 되돌리기
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                set(null, []);
                setDrawing(false);
              }}
            >
              취소
            </Button>
          </div>
          <p className="text-[11px] text-fg-muted">
            저장하면 노선의 다른 선형은 그대로 두고 이 선형만 더하거나 바꿉니다. OSM 선형을 따라 그리지
            마세요(ODbL·C-6).
          </p>
        </Card>
      ) : null}

      <section className="mt-auto text-[11px] text-fg-muted">
        <ul className="flex flex-wrap gap-x-3 gap-y-0.5">
          {KINDS.map((k) => (
            <li key={k} className="flex items-center gap-1">
              <span className="inline-block h-0.5 w-4" style={{ background: KIND_COLORS[k] }} />
              {codeLabel('planGeometryKind', k)}
            </li>
          ))}
          <li className="flex items-center gap-1">
            <span className="inline-block h-1.5 w-4" style={{ background: LINE_SHAPE_COLOR, opacity: 0.5 }} /> 노선 표시
            선형
          </li>
          {planId ? (
            <li className="flex items-center gap-1">
              <span className="inline-block h-2 w-4" style={{ background: PLAN_SHAPE_COLOR, opacity: 0.35 }} /> 계획
              표시 선형
            </li>
          ) : null}
          <li className="flex items-center gap-1">
            <span className="inline-block h-1 w-4 bg-[#DC2626]" /> 편집 중
          </li>
        </ul>
        {attribution ? <p className="mt-1">노선 선형 {attribution}</p> : null}
      </section>
    </aside>
  );
  const hint =
    draft?.kind === 'schematic' ? (
      <div className="absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-md bg-primary px-3 py-1.5 text-xs text-primary-fg shadow">
        경유역을 차례로 클릭하세요 ({draft.via.length}개)
      </div>
    ) : drawing ? (
      <div className="absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-md bg-primary px-3 py-1.5 text-xs text-primary-fg shadow">
        지도를 클릭해 꼭짓점을 더하세요
      </div>
    ) : null;

  // 공용 지도: 왼쪽 목록만(지도 칸은 EditWorkspace), 안내는 지도 위 띄움으로
  if (embed)
    return (
      <>
        {aside}
        {embed.overlay && hint ? createPortal(hint, embed.overlay) : null}
      </>
    );
  return (
    <div className="absolute inset-0 flex">
      {aside}
      <div className="relative min-w-0 flex-1">
        <div className="absolute inset-0">
          <div ref={own.container} className="h-full w-full" data-testid="geometry-map" />
        </div>
        {hint}
      </div>
    </div>
  );
}

/**
 * 표시 선형 출처(LG-9): 기본 우선순위(자동) 또는 노선마다 수동 지정(근거 필수).
 * 저장 = PATCH line { geometry_source, geometry_source_note }(자동이면 둘 다 null)
 */
function GeometrySourceControl({
  lineId,
  version,
  current,
  currentNote,
  candidates,
  disabled,
  onSaved,
  onPick,
  pending,
}: {
  lineId: string;
  version: number | undefined;
  current: GeometrySource | null;
  currentNote: string | null;
  candidates: { source: string; km: number }[];
  disabled: boolean;
  onSaved: () => Promise<void>;
  /** 통합 편집: 저장하지 않고 초안에 담는다 */
  onPick?: (patch: { geometry_source: string | null; geometry_source_note: string | null }) => void;
  pending?: boolean;
}) {
  const [sel, setSel] = useState<string>(current ?? '');
  const [note, setNote] = useState(currentNote ?? '');
  const [error, setError] = useState<string | null>(null);
  const options = candidates.filter((c) => isCode('lineGeometrySource', c.source));
  const dirty = sel !== (current ?? '') || (sel !== '' && note.trim() !== (currentNote ?? '').trim());
  const needNote = sel !== '' && !note.trim();

  const save = useMutation({
    mutationFn: async () =>
      api(`/v1/admin/line/${encodeURIComponent(lineId)}`, {
        method: 'PATCH',
        ifMatch: version,
        json: sel
          ? { geometry_source: sel, geometry_source_note: note.trim() }
          : { geometry_source: null, geometry_source_note: null },
      }),
    onSuccess: async () => {
      setError(null);
      toast.success('표시 선형 출처를 저장했습니다');
      await onSaved();
    },
    onError: (e) => {
      setError(errorText(e));
      toast.error(errorText(e));
    },
  });

  return (
    <div className="mt-2 flex flex-col gap-1.5 border-t border-border pt-2" data-testid="line-geometry-source">
      <Label htmlFor="line-geometry-source">표시 선형 출처</Label>
      <Select
        id="line-geometry-source"
        className="h-8"
        value={sel}
        disabled={disabled}
        onChange={(e) => {
          setSel(e.target.value);
          setError(null);
        }}
      >
        <option value="">기본 우선순위(자동)</option>
        {options.map((c) => (
          <option key={c.source} value={c.source}>
            {codeLabel('lineGeometrySource', c.source as GeometrySource)} · {c.km}km
          </option>
        ))}
        {current && !options.some((c) => c.source === current) ? (
          <option value={current}>{codeLabel('lineGeometrySource', current)} · 후보 없음</option>
        ) : null}
      </Select>
      <p className="text-[11px] text-fg-muted">
        기본 우선순위: {codes.lineGeometrySource.values.map((v) => codeLabel('lineGeometrySource', v)).join(' > ')}
      </p>
      {sel ? (
        <Input
          aria-label="선형 출처 지정 근거"
          placeholder="근거(필수) — 예: 도면 추출이 OSM 계획 선로보다 정확"
          value={note}
          disabled={disabled}
          onChange={(e) => {
            setNote(e.target.value);
            setError(null);
          }}
        />
      ) : null}
      {needNote ? <p className="text-xs text-warn">직접 지정하면 근거가 필요합니다</p> : null}
      {error ? (
        <p className="text-xs text-danger" data-testid="line-geometry-source-error">
          {error}
        </p>
      ) : null}
      {dirty ? (
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={disabled || needNote || save.isPending || version == null}
            onClick={() =>
              onPick
                ? onPick(
                    sel
                      ? { geometry_source: sel, geometry_source_note: note.trim() }
                      : { geometry_source: null, geometry_source_note: null },
                  )
                : save.mutate()
            }
          >
            {save.isPending ? '저장 중…' : onPick ? (pending ? '출처 담김(저장 전)' : '출처 담기') : '출처 저장'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSel(current ?? '');
              setNote(currentNote ?? '');
              setError(null);
            }}
          >
            되돌리기
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** 경유역 검색 추가(지도 클릭 대신) — 좌표는 자체 좌표 */
function AddStation({ onAdd, stations }: { onAdd: (v: Via) => void; stations: FeatureCollection | null }) {
  const [key, setKey] = useState(0);
  return (
    <div data-testid="via-add">
      <RefInput
        key={key}
        target="station"
        value={null}
        onChange={(id) => {
          if (!id) return;
          const f = stations?.features.find((x) => x.properties?.station_id === id);
          setKey((k) => k + 1);
          if (!f) {
            toast.error('좌표가 있는 역만 경유역이 될 수 있습니다(V-H07)');
            return;
          }
          const p = f.properties!;
          const coord =
            (p.own_coord as Coord | null) ?? ((f.geometry as { coordinates: Coord }).coordinates.slice(0, 2) as Coord);
          onAdd({ id, name: String(p.name_ko ?? id), coord });
        }}
      />
    </div>
  );
}
