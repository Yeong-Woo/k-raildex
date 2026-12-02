/**
 * [OSM 객체] 지도(2026-11-30): 목록 쪽의 객체 점(회색 맥락), 고른 객체의 OSM 모양(점·영역·구성 선로 — 공사 중 주황 점선·계획 초록 점선·폐선 회색 점선)과
 * 연결된 우리 역 그룹·시설의 자체 좌표(보라 — OSM 아님)를 함께 그려 OSM 에서 어떻게 표시되는지 본다. OSM(ODbL) — 표시만.
 * 지도 범위의 OSM 객체(역·시설 = 점, 철도 노선·선로 묶음·계획 선로 = 선로)도 옅게 그리고 눌러서 고른다(2026-11-30 사용자 지시).
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { MapLayerMouseEvent, MapMouseEvent } from 'maplibre-gl';
import type { LayerSpec } from '@k-raildex/map';
import { api, qs } from '../lib/api';
import { bboxParam } from './geo';
import { boundsOf, EMPTY_FC, useGeoJsonLayer, useMapLibre, type FeatureCollection } from './useMap';

/** 지도 범위 객체: points = osm/features(역·시설), ways = osm/ways(철도 노선·선로 묶음·계획 선로) */
export interface ViewSpec {
  kind: 'points' | 'ways';
  /** 점: 이 종류만(역 / 시설) · 선로: 계획 선로만(true) / 계획 선로 빼고(false) / 모두(null) */
  pointKinds?: string[];
  pointKindsExclude?: boolean;
  proposed?: boolean | null;
  /** 범위 객체를 눌렀을 때 — 점 = ref, 선로 = 그 선로 속성(way_id·relation_ids·name) */
  onPick: (p: Record<string, unknown>) => void;
}
const VIEW = '#64748B';
const HIT_PX = 7;
const VIEW_LAYERS: LayerSpec[] = [
  {
    id: 'osmobj-view-way',
    type: 'line',
    source: 'osm-objects-view',
    filter: ['==', ['geometry-type'], 'LineString'],
    layout: { 'line-cap': 'round' },
    paint: {
      'line-color': [
        'case',
        ['==', ['get', 'proposed'], true],
        '#0E9F6E',
        ['==', ['get', 'is_construction'], true],
        '#E07B00',
        VIEW,
      ],
      'line-width': 2,
      'line-opacity': 0.55,
    },
  },
  {
    id: 'osmobj-view-pt',
    type: 'circle',
    source: 'osm-objects-view',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 3.5,
      'circle-color': VIEW,
      'circle-opacity': 0.55,
      'circle-stroke-color': '#FFFFFF',
      'circle-stroke-width': 1,
    },
  },
];
const VIEW_IDS = ['osmobj-view-pt', 'osmobj-view-way'];

const OSM = '#2563EB';
const OSM_CONS = '#E07B00';
const OSM_PROP = '#0E9F6E';
const OSM_OLD = '#9CA3AF';
const OWN = '#8B3FD9';
const CONTEXT = '#6B7280';
const role = (r: string) => ['==', ['get', 'role'], r];

const CONTEXT_LAYERS: LayerSpec[] = [
  {
    id: 'osmobj-ctx',
    type: 'circle',
    source: 'osm-objects-ctx',
    paint: {
      'circle-radius': 4,
      'circle-color': CONTEXT,
      'circle-opacity': 0.6,
      'circle-stroke-color': '#FFFFFF',
      'circle-stroke-width': 1,
    },
  },
];
const SEL_LAYERS: LayerSpec[] = [
  {
    id: 'osmobj-area-fill',
    type: 'fill',
    source: 'osm-object',
    filter: role('osm_area'),
    paint: { 'fill-color': OSM, 'fill-opacity': 0.15 },
  },
  {
    id: 'osmobj-area-line',
    type: 'line',
    source: 'osm-object',
    filter: role('osm_area'),
    paint: { 'line-color': OSM, 'line-width': 1.5 },
  },
  {
    id: 'osmobj-way',
    type: 'line',
    source: 'osm-object',
    filter: role('osm_way'),
    paint: { 'line-color': OSM, 'line-width': 3.5, 'line-opacity': 0.85 },
  },
  {
    id: 'osmobj-way-cons',
    type: 'line',
    source: 'osm-object',
    filter: role('osm_way_construction'),
    paint: { 'line-color': OSM_CONS, 'line-width': 3.5, 'line-dasharray': [2, 1.2], 'line-opacity': 0.9 },
  },
  {
    id: 'osmobj-way-prop',
    type: 'line',
    source: 'osm-object',
    filter: role('osm_way_proposed'),
    paint: { 'line-color': OSM_PROP, 'line-width': 3, 'line-dasharray': [1, 1.5], 'line-opacity': 0.9 },
  },
  {
    id: 'osmobj-way-old',
    type: 'line',
    source: 'osm-object',
    filter: role('osm_way_old'),
    paint: { 'line-color': OSM_OLD, 'line-width': 3, 'line-dasharray': [0.6, 1.4], 'line-opacity': 0.9 },
  },
  {
    id: 'osmobj-way-hi',
    type: 'line',
    source: 'osm-object',
    filter: [
      'all',
      ['in', ['get', 'role'], ['literal', ['osm_way', 'osm_way_construction', 'osm_way_proposed', 'osm_way_old']]],
      ['==', ['get', 'hi'], true],
    ],
    paint: { 'line-color': '#F2B705', 'line-width': 8, 'line-opacity': 0.6 },
  },
  {
    id: 'osmobj-point',
    type: 'circle',
    source: 'osm-object',
    filter: role('osm_point'),
    paint: { 'circle-radius': 7, 'circle-color': OSM, 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2 },
  },
  {
    id: 'osmobj-own',
    type: 'circle',
    source: 'osm-object',
    filter: role('entity'),
    paint: { 'circle-radius': 4.5, 'circle-color': OWN, 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2 },
  },
];

const WAY_LAYERS = ['osmobj-way', 'osmobj-way-cons', 'osmobj-way-prop', 'osmobj-way-old'];

export default function OsmObjectMap({
  context,
  selected,
  highlightWay,
  onSelect,
  onWay,
  view,
}: {
  /** 목록 쪽 객체 점(properties.ref) */
  context: FeatureCollection | undefined;
  /** 고른 객체의 지도 GeoJSON(osm/objects/:category/:ref 의 geojson) */
  selected: FeatureCollection | undefined;
  /** 노선: 강조할 구성 선로 id */
  highlightWay: number | null;
  onSelect: (ref: string) => void;
  onWay?: (wayId: number) => void;
  /** 지도 범위의 OSM 객체(분류별) */
  view?: ViewSpec;
}) {
  const { container, map } = useMapLibre();
  // 지도 범위(점 줌 12 이상, 선로 줌 10 이상 — 넓으면 상한에 걸린다)
  const [bbox, setBbox] = useState<string | null>(null);
  const minZoom = view?.kind === 'points' ? 12 : 10;
  useEffect(() => {
    if (!map) return;
    const onMove = () => setBbox(map.getZoom() >= minZoom ? bboxParam(map.getBounds()) : null);
    onMove();
    map.on('moveend', onMove);
    return () => {
      map.off('moveend', onMove);
    };
  }, [map, minZoom]);
  const viewQ = useQuery({
    queryKey: ['osm-objects-view', view?.kind, bbox],
    enabled: !!view && !!bbox,
    queryFn: () =>
      api<FeatureCollection>(
        `/v1/admin/map/${view!.kind === 'points' ? 'osm-features' : 'osm-ways'}${qs({ bbox: bbox! })}`,
      ),
    staleTime: 60_000,
  });
  const viewFc: FeatureCollection = (() => {
    const fc = viewQ.data;
    if (!view || !fc) return EMPTY_FC;
    const features = fc.features.filter((f) => {
      const p = f.properties ?? {};
      if (view.kind === 'points' && view.pointKinds) {
        const inKinds = view.pointKinds.includes(String(p.kind));
        return view.pointKindsExclude ? !inKinds : inKinds;
      }
      if (view.kind === 'ways' && view.proposed != null) return Boolean(p.proposed) === view.proposed;
      return true;
    });
    return { type: 'FeatureCollection', features };
  })();
  useGeoJsonLayer(map, 'osm-objects-view', viewFc, VIEW_LAYERS);
  const sel: FeatureCollection | undefined = selected && {
    ...selected,
    features: selected.features.map((f) =>
      highlightWay != null && f.properties?.way_id === highlightWay
        ? { ...f, properties: { ...f.properties, hi: true } }
        : f,
    ),
  };
  useGeoJsonLayer(map, 'osm-objects-ctx', context ?? EMPTY_FC, CONTEXT_LAYERS);
  useGeoJsonLayer(map, 'osm-object', sel ?? EMPTY_FC, SEL_LAYERS);

  // 고른 객체로(없으면 목록 전체로) 맞춘다
  useEffect(() => {
    if (!map) return;
    const target = selected?.features.length ? selected : context;
    const b = target?.features.length ? boundsOf(target) : null;
    if (!b) return;
    if (b[0][0] === b[1][0] && b[0][1] === b[1][1]) map.flyTo({ center: b[0], zoom: Math.max(map.getZoom(), 15) });
    else map.fitBounds(b, { padding: 48, maxZoom: 16, duration: 500 });
  }, [map, selected, selected ? null : context]);

  // 고른 선로로 이동
  useEffect(() => {
    if (!map || highlightWay == null || !selected) return;
    const f = selected.features.filter((x) => x.properties?.way_id === highlightWay);
    const b = f.length ? boundsOf({ type: 'FeatureCollection', features: f }) : null;
    if (b) map.fitBounds(b, { padding: 80, maxZoom: 16, duration: 400 });
  }, [map, highlightWay]);

  // 범위 객체 고르기(선이 가늘어 누른 점 둘레 HIT_PX 안에서 찾는다). 고른 객체·목록 점이 위에 있으면 그쪽이 먼저(아래 핸들러)
  useEffect(() => {
    if (!map || !view) return;
    const near = (p: { x: number; y: number }) => {
      const own = ['osmobj-ctx', ...WAY_LAYERS, 'osmobj-point'].filter((l) => map.getLayer(l));
      const box: [[number, number], [number, number]] = [
        [p.x - HIT_PX, p.y - HIT_PX],
        [p.x + HIT_PX, p.y + HIT_PX],
      ];
      if (own.length && map.queryRenderedFeatures(box, { layers: own }).length) return [];
      const layers = VIEW_IDS.filter((l) => map.getLayer(l));
      return layers.length ? map.queryRenderedFeatures(box, { layers }) : [];
    };
    const click = (e: MapMouseEvent) => {
      const f = near(e.point)[0];
      if (f?.properties) view.onPick(f.properties as Record<string, unknown>);
    };
    const move = (e: MapMouseEvent) => {
      if (near(e.point).length) map.getCanvas().style.cursor = 'pointer';
    };
    map.on('click', click);
    map.on('mousemove', move);
    return () => {
      map.off('click', click);
      map.off('mousemove', move);
    };
  }, [map, view]);

  useEffect(() => {
    if (!map) return;
    const click = (e: MapLayerMouseEvent) => {
      const ref = e.features?.[0]?.properties?.ref;
      if (typeof ref === 'string') onSelect(ref);
    };
    const wayClick = (e: MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.way_id;
      if (typeof id === 'number') onWay?.(id);
    };
    const enter = () => (map.getCanvas().style.cursor = 'pointer');
    const leave = () => (map.getCanvas().style.cursor = '');
    map.on('click', 'osmobj-ctx', click);
    for (const l of WAY_LAYERS) map.on('click', l, wayClick);
    for (const l of ['osmobj-ctx', ...WAY_LAYERS]) {
      map.on('mouseenter', l, enter);
      map.on('mouseleave', l, leave);
    }
    return () => {
      map.off('click', 'osmobj-ctx', click);
      for (const l of WAY_LAYERS) map.off('click', l, wayClick);
      for (const l of ['osmobj-ctx', ...WAY_LAYERS]) {
        map.off('mouseenter', l, enter);
        map.off('mouseleave', l, leave);
      }
    };
  }, [map, onSelect, onWay]);

  return (
    <div className="relative h-full w-full">
      <div ref={container} className="h-full w-full" data-testid="osm-object-map" />
      <div className="absolute left-2 top-2 flex flex-col gap-1 rounded bg-bg-elevated/90 px-2 py-1.5 text-[11px] shadow">
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-full" style={{ background: OSM }} /> OSM 객체·선로
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0 w-5 border-t-2 border-dashed" style={{ borderColor: OSM_CONS }} /> 공사 중
          선로
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0 w-5 border-t-2 border-dotted" style={{ borderColor: OSM_PROP }} /> 계획 선로
          · <span className="inline-block h-0 w-5 border-t-2 border-dotted" style={{ borderColor: OSM_OLD }} /> 폐선
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-full" style={{ background: OWN }} /> 연결된 우리 데이터의 좌표
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-full" style={{ background: CONTEXT, opacity: 0.6 }} /> 목록의
          다른 객체
        </span>
        {view ? (
          <span className="flex items-center gap-1.5" data-testid="osm-object-view-legend">
            <span className="inline-block size-2.5 rounded-full" style={{ background: VIEW, opacity: 0.55 }} /> 지도
            범위의 OSM {view.kind === 'points' ? '객체' : '선로'}(눌러서 고르기
            {bbox ? '' : view.kind === 'points' ? ' — 줌 12 이상' : ' — 줌 10 이상'})
          </span>
        ) : null}
        <span className="text-fg-muted">© OpenStreetMap 기여자(ODbL)</span>
      </div>
    </div>
  );
}
