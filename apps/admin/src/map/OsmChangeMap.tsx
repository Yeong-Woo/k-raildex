/**
 * [OSM 수집] 바뀐 점 지도(2026-11-30): 교체 전 모양(빨강 점선·빨간 점)·후 모양(초록 실선·초록 점), 고른 변경은 굵게 강조.
 * OSM(ODbL) 모양 — 표시만.
 */
import { useEffect } from 'react';
import type { MapLayerMouseEvent } from 'maplibre-gl';
import type { LayerSpec } from '@k-raildex/map';
import { boundsOf, EMPTY_FC, useGeoJsonLayer, useMapLibre, type FeatureCollection } from './useMap';

const BEFORE = '#CB4644';
const AFTER = '#2A904B';
const SEL = '#F2B705';
const isLine = ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]];
const isPoint = ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]];
const side = (s: 'before' | 'after') => ['==', ['get', 'side'], s];

const LAYERS: LayerSpec[] = [
  {
    id: 'osmchg-before-line',
    type: 'line',
    source: 'osm-changes',
    filter: ['all', isLine, side('before')],
    paint: { 'line-color': BEFORE, 'line-width': 3, 'line-dasharray': [2, 1.5], 'line-opacity': 0.85 },
  },
  {
    id: 'osmchg-after-line',
    type: 'line',
    source: 'osm-changes',
    filter: ['all', isLine, side('after')],
    paint: { 'line-color': AFTER, 'line-width': 2.5, 'line-opacity': 0.9 },
  },
  {
    id: 'osmchg-before-point',
    type: 'circle',
    source: 'osm-changes',
    filter: ['all', isPoint, side('before')],
    paint: { 'circle-radius': 5, 'circle-color': '#FFFFFF', 'circle-stroke-color': BEFORE, 'circle-stroke-width': 2 },
  },
  {
    id: 'osmchg-after-point',
    type: 'circle',
    source: 'osm-changes',
    filter: ['all', isPoint, side('after')],
    paint: { 'circle-radius': 4, 'circle-color': AFTER, 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 1 },
  },
];
const SEL_LAYERS: LayerSpec[] = [
  {
    id: 'osmchg-sel-line',
    type: 'line',
    source: 'osm-changes-sel',
    filter: isLine,
    paint: { 'line-color': SEL, 'line-width': 7, 'line-opacity': 0.55 },
  },
  {
    id: 'osmchg-sel-point',
    type: 'circle',
    source: 'osm-changes-sel',
    filter: isPoint,
    paint: { 'circle-radius': 9, 'circle-color': SEL, 'circle-opacity': 0.55 },
  },
];
const CLICKABLE = LAYERS.map((l) => l.id);

export default function OsmChangeMap({
  data,
  selected,
  onSelect,
}: {
  data: FeatureCollection | undefined;
  selected: number | null;
  onSelect: (changeId: number) => void;
}) {
  const { container, map } = useMapLibre();
  const sel: FeatureCollection = {
    type: 'FeatureCollection',
    features: (data?.features ?? []).filter((f) => selected != null && f.properties?.change_id === selected),
  };
  useGeoJsonLayer(map, 'osm-changes-sel', sel, SEL_LAYERS);
  useGeoJsonLayer(map, 'osm-changes', data ?? EMPTY_FC, LAYERS);

  // 데이터가 바뀌면 전체, 고르면 그 변경으로
  useEffect(() => {
    if (!map) return;
    const target = selected != null && sel.features.length ? sel : data;
    const b = target ? boundsOf(target) : null;
    if (!b) return;
    if (b[0][0] === b[1][0] && b[0][1] === b[1][1]) map.flyTo({ center: b[0], zoom: Math.max(map.getZoom(), 14) });
    else map.fitBounds(b, { padding: 48, maxZoom: 15, duration: 500 });
    // sel 은 selected·data 에서 나온다
  }, [map, data, selected]);

  useEffect(() => {
    if (!map) return;
    const click = (e: MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.change_id;
      if (typeof id === 'number') onSelect(id);
    };
    const enter = () => (map.getCanvas().style.cursor = 'pointer');
    const leave = () => (map.getCanvas().style.cursor = '');
    for (const l of CLICKABLE) {
      map.on('click', l, click);
      map.on('mouseenter', l, enter);
      map.on('mouseleave', l, leave);
    }
    return () => {
      for (const l of CLICKABLE) {
        map.off('click', l, click);
        map.off('mouseenter', l, enter);
        map.off('mouseleave', l, leave);
      }
    };
  }, [map, onSelect]);

  return (
    <div className="relative h-full w-full">
      <div ref={container} className="h-full w-full" data-testid="osm-change-map" />
      <div className="absolute left-2 top-2 flex flex-col gap-1 rounded bg-bg-elevated/90 px-2 py-1.5 text-[11px] shadow">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0 w-5 border-t-2 border-dashed" style={{ borderColor: BEFORE }} /> 교체 전
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0 w-5 border-t-2" style={{ borderColor: AFTER }} /> 교체 후
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-5 rounded" style={{ background: SEL, opacity: 0.6 }} /> 고른 변경
        </span>
        <span className="text-fg-muted">© OpenStreetMap 기여자(ODbL)</span>
      </div>
    </div>
  );
}
