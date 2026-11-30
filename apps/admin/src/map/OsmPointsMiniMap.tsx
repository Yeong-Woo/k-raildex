/**
 * 역 그룹·시설 [OSM] 탭의 작은 지도(2026-11-30 사용자 지시): 우리 좌표(파랑 — 이 개체에 저장된 좌표)와 대응한 OSM 객체(빨강)·
 * 둘레 OSM 객체(회색)의 좌표를 함께 그려 비교한다. OSM(ODbL) 좌표는 표시만 — 이 개체에 옮겨 적지 않는다(C-5).
 */
import { useEffect, useMemo } from 'react';
import type { LayerSpec } from '@k-raildex/map';
import { boundsOf, useGeoJsonLayer, useMapLibre, type FeatureCollection } from './useMap';

const OWN = '#2563EB';
const MATCHED = '#DC2626';
const OTHER = '#6B7280';

const LAYERS: LayerSpec[] = [
  {
    id: 'osmmini-other',
    type: 'circle',
    source: 'osm-mini',
    filter: ['==', ['get', 'role'], 'other'],
    paint: {
      'circle-radius': 4,
      'circle-color': OTHER,
      'circle-opacity': 0.7,
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 1,
    },
  },
  {
    id: 'osmmini-matched',
    type: 'circle',
    source: 'osm-mini',
    filter: ['==', ['get', 'role'], 'matched'],
    paint: { 'circle-radius': 7, 'circle-color': MATCHED, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
  },
  {
    id: 'osmmini-own',
    type: 'circle',
    source: 'osm-mini',
    filter: ['==', ['get', 'role'], 'own'],
    paint: { 'circle-radius': 8, 'circle-color': OWN, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 },
  },
];

export default function OsmPointsMiniMap({
  own,
  matched,
  others,
}: {
  own: { lat: number; lng: number } | null;
  matched: [number, number][];
  others: [number, number][];
}) {
  const { container, map } = useMapLibre();
  const fc = useMemo<FeatureCollection>(() => {
    const pt = (c: [number, number], role: string) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point', coordinates: c },
      properties: { role },
    });
    return {
      type: 'FeatureCollection',
      features: [
        ...others.map((c) => pt(c, 'other')),
        ...matched.map((c) => pt(c, 'matched')),
        ...(own ? [pt([own.lng, own.lat], 'own')] : []),
      ],
    };
  }, [own, matched, others]);
  useGeoJsonLayer(map, 'osm-mini', fc, LAYERS);
  // 우리 좌표와 대응 OSM 객체가 다 보이게(둘레 객체는 맞추는 범위에 넣지 않는다)
  useEffect(() => {
    if (!map) return;
    const focus: FeatureCollection = {
      type: 'FeatureCollection',
      features: fc.features.filter((f) => f.properties?.role !== 'other'),
    };
    const b = boundsOf(focus.features.length ? focus : fc);
    if (!b) return;
    if (b[0][0] === b[1][0] && b[0][1] === b[1][1]) map.jumpTo({ center: b[0], zoom: 16 });
    else map.fitBounds(b, { padding: 60, maxZoom: 17, duration: 0 });
  }, [map, fc]);
  return (
    <div className="relative h-64 w-full overflow-hidden rounded border border-border">
      <div ref={container} className="h-full w-full" data-testid="osm-mini-map" />
      <div className="absolute left-2 top-2 flex flex-col gap-0.5 rounded bg-bg-elevated/90 px-2 py-1 text-[11px] shadow">
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-full" style={{ background: OWN }} /> 우리 좌표
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-full" style={{ background: MATCHED }} /> 대응한 OSM 객체
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-full" style={{ background: OTHER }} /> 둘레 OSM 객체
        </span>
        <span className="text-fg-muted">© OpenStreetMap 기여자(ODbL)</span>
      </div>
    </div>
  );
}
