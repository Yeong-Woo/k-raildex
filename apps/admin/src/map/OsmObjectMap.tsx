/**
 * [OSM 객체] 지도(2026-11-30): 목록 쪽의 객체 점(회색 맥락), 고른 객체의 OSM 모양(점·영역·구성 선로 — 공사 중 주황 점선·계획 초록 점선·폐선 회색 점선)과
 * 연결된 우리 역 그룹·시설의 자체 좌표(보라 — OSM 아님)를 함께 그려 OSM 에서 어떻게 표시되는지 본다. OSM(ODbL) — 표시만.
 */
import { useEffect } from 'react';
import type { MapLayerMouseEvent } from 'maplibre-gl';
import type { LayerSpec } from '@k-raildex/map';
import { boundsOf, EMPTY_FC, useGeoJsonLayer, useMapLibre, type FeatureCollection } from './useMap';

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
}: {
  /** 목록 쪽 객체 점(properties.ref) */
  context: FeatureCollection | undefined;
  /** 고른 객체의 지도 GeoJSON(osm/objects/:category/:ref 의 geojson) */
  selected: FeatureCollection | undefined;
  /** 노선: 강조할 구성 선로 id */
  highlightWay: number | null;
  onSelect: (ref: string) => void;
  onWay?: (wayId: number) => void;
}) {
  const { container, map } = useMapLibre();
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
        <span className="text-fg-muted">© OpenStreetMap 기여자(ODbL)</span>
      </div>
    </div>
  );
}
