/**
 * 노선 상세 [OSM] 탭(2026-11-30 사용자 지시 — "위치"에서 OSM 대응을 떼어 역 그룹·시설 [OSM] 탭처럼): 배정된 OSM 선로 요약(운영·공사 중
 * 길이), 지정한 relation·선로 이름·선로 id(→ [OSM 수집] OSM 객체), 착공 전 노선의 OSM 계획 선로, 지도(선로·정거장 자체 좌표).
 * 고치는 곳은 아래 "OSM 대응" 묶음(저장은 화면 위 [저장]) 또는 [OSM 매핑 점검]. OSM(ODbL)은 표시만.
 */
import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Badge, Card, Empty } from '@k-raildex/ui';
import { ExternalLink } from 'lucide-react';
import type { LayerSpec } from '@k-raildex/map';
import { api } from '../lib/api';
import { boundsOf, useGeoJsonLayer, useMapLibre, type FeatureCollection } from '../map/useMap';

interface LineGeometryResponse extends FeatureCollection {
  osm_map: {
    relation_ids?: number[];
    way_names?: string[];
    way_ids?: number[];
    include_construction?: boolean;
    note?: string | null;
  } | null;
  osm_length_km: { operating?: number; construction?: number };
  relations: { id: number; name: string | null; ref: string | null; route: string | null }[];
  truncated: boolean;
}
interface OwnGeometryResponse extends FeatureCollection {
  osm_ways: FeatureCollection['features'];
  line: { status: string | null; stored_status: string | null };
}

const OSM_URL = 'https://www.openstreetmap.org';
const LAYERS: LayerSpec[] = [
  {
    id: 'lineosm-way',
    type: 'line',
    source: 'line-osm',
    filter: ['all', ['==', ['get', 'kind'], 'osm_way'], ['!=', ['get', 'is_construction'], true]],
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': '#2563EB', 'line-width': 3.5 },
  },
  {
    id: 'lineosm-way-cons',
    type: 'line',
    source: 'line-osm',
    filter: ['all', ['==', ['get', 'kind'], 'osm_way'], ['==', ['get', 'is_construction'], true]],
    paint: { 'line-color': '#E07B00', 'line-width': 3.5, 'line-dasharray': [2, 1.2] },
  },
  {
    id: 'lineosm-prop',
    type: 'line',
    source: 'line-osm',
    filter: ['==', ['get', 'kind'], 'osm_proposed'],
    paint: { 'line-color': '#0E9F6E', 'line-width': 3, 'line-dasharray': [1, 1.5] },
  },
  {
    id: 'lineosm-station',
    type: 'circle',
    source: 'line-osm',
    filter: ['==', ['get', 'kind'], 'station'],
    paint: { 'circle-radius': 4, 'circle-color': '#8B3FD9', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 },
  },
];

function LineOsmMap({ fc }: { fc: FeatureCollection }) {
  const { container, map } = useMapLibre();
  useGeoJsonLayer(map, 'line-osm', fc, LAYERS);
  useEffect(() => {
    if (!map) return;
    const b = boundsOf(fc);
    if (b) map.fitBounds(b, { padding: 40, maxZoom: 15, duration: 0 });
  }, [map, fc]);
  return (
    <div className="relative h-80 w-full overflow-hidden rounded border border-border">
      <div ref={container} className="h-full w-full" data-testid="line-osm-map" />
      <div className="absolute left-2 top-2 flex flex-col gap-0.5 rounded bg-bg-elevated/90 px-2 py-1 text-[11px] shadow">
        <span>
          <span className="inline-block h-0 w-5 border-t-2 align-middle" style={{ borderColor: '#2563EB' }} /> OSM 선로
          ·{' '}
          <span
            className="inline-block h-0 w-5 border-t-2 border-dashed align-middle"
            style={{ borderColor: '#E07B00' }}
          />{' '}
          공사 중 ·{' '}
          <span
            className="inline-block h-0 w-5 border-t-2 border-dotted align-middle"
            style={{ borderColor: '#0E9F6E' }}
          />{' '}
          계획 선로
        </span>
        <span>
          <span className="inline-block size-2.5 rounded-full align-middle" style={{ background: '#8B3FD9' }} />{' '}
          정거장(우리 좌표)
        </span>
        <span className="text-fg-muted">© OpenStreetMap 기여자(ODbL)</span>
      </div>
    </div>
  );
}

const objLink = (cat: 'line' | 'way' | 'proposed', ref: string, label: string) => (
  <Link to="/osm" search={{ view: 'objects', cat, ref } as never} className="hover:underline">
    {label}
  </Link>
);

export function LineOsmPanel({ lineId }: { lineId: string }) {
  const geo = useQuery({
    queryKey: ['line-osm', lineId],
    queryFn: () => api<LineGeometryResponse>(`/v1/admin/map/line-geometry/${encodeURIComponent(lineId)}`),
  });
  const own = useQuery({
    queryKey: ['line-own-geometry', lineId],
    queryFn: () => api<OwnGeometryResponse>(`/v1/admin/map/line-own-geometry/${encodeURIComponent(lineId)}`),
  });
  const proposed = own.data?.osm_ways ?? [];
  const fc = useMemo<FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: [
        ...(geo.data?.features ?? []),
        ...proposed.map((f) => ({ ...f, properties: { ...f.properties, kind: 'osm_proposed' } })),
      ],
    }),
    [geo.data, proposed],
  );
  if (geo.isLoading) return <Empty>불러오는 중…</Empty>;
  if (!geo.data) return <Empty>OSM 정보를 불러오지 못했습니다</Empty>;
  const d = geo.data;
  const ways = d.features.filter((f) => f.properties?.kind === 'osm_way');
  const cons = ways.filter((f) => f.properties?.is_construction).length;
  const m = d.osm_map;
  const rels = new Map(d.relations.map((r) => [r.id, r]));
  const proposedNames = [...new Set(proposed.map((f) => String(f.properties?.name ?? `w${f.properties?.way_id}`)))];
  return (
    <Card className="flex flex-col gap-3 p-4 text-sm" data-testid="line-osm-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">OSM</h3>
        <span className="text-fg-muted" data-testid="line-osm-summary">
          배정된 OSM 선로 {ways.length}
          {cons ? ` (공사 중 ${cons})` : ''} · 운영 {d.osm_length_km.operating ?? 0}km
          {d.osm_length_km.construction ? ` · 공사 중 ${d.osm_length_km.construction}km` : ''}
          {proposed.length ? ` · OSM 계획 선로 ${proposed.length}` : ''}
        </span>
        <Link
          to="/map"
          search={{ tab: 'edit', target: 'line', mode: 'osm', line: lineId } as never}
          className="ml-auto text-xs text-primary hover:underline"
          data-testid="line-osm-mapping-link"
        >
          OSM 매핑 점검에서 열기
        </Link>
      </div>
      <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-y-1 text-xs">
        <dt className="text-fg-muted">relation</dt>
        <dd>
          {m?.relation_ids?.length ? (
            <ul className="space-y-0.5">
              {m.relation_ids.map((id) => {
                const r = rels.get(id);
                return (
                  <li key={id} className="flex flex-wrap items-center gap-1">
                    {objLink('line', `r${id}`, `r${id}`)}
                    <span>{r?.name ?? <span className="text-fg-muted">(추출에 없음)</span>}</span>
                    {r?.route ? <Badge tone="neutral">{r.route}</Badge> : null}
                    <a href={`${OSM_URL}/relation/${id}`} target="_blank" rel="noreferrer" title="openstreetmap.org">
                      <ExternalLink className="size-3" />
                    </a>
                  </li>
                );
              })}
            </ul>
          ) : (
            <span className="text-fg-muted">없음</span>
          )}
        </dd>
        <dt className="text-fg-muted">선로 이름 지정</dt>
        <dd>{m?.way_names?.length ? m.way_names.join(' · ') : <span className="text-fg-muted">없음</span>}</dd>
        <dt className="text-fg-muted">선로 id 지정</dt>
        <dd className="flex flex-wrap gap-x-2">
          {m?.way_ids?.length ? (
            m.way_ids.map((id) => <span key={id}>{objLink('way', `w${id}`, `w${id}`)}</span>)
          ) : (
            <span className="text-fg-muted">없음</span>
          )}
        </dd>
        <dt className="text-fg-muted">공사 중 선로</dt>
        <dd>{m?.include_construction ? '포함' : '제외'}</dd>
        {proposed.length ? (
          <>
            <dt className="text-fg-muted">OSM 계획 선로</dt>
            <dd className="flex flex-wrap gap-x-2">
              {proposedNames.map((n) => {
                const f = proposed.find((x) => String(x.properties?.name ?? `w${x.properties?.way_id}`) === n);
                return <span key={n}>{objLink('proposed', `w${f?.properties?.way_id}`, n)}</span>;
              })}
            </dd>
          </>
        ) : null}
        {m?.note ? (
          <>
            <dt className="text-fg-muted">메모</dt>
            <dd className="whitespace-pre-wrap">{m.note}</dd>
          </>
        ) : null}
      </dl>
      {fc.features.length ? (
        <LineOsmMap fc={fc} />
      ) : (
        <p className="text-xs text-fg-muted">지도에 그릴 OSM 선로가 없습니다</p>
      )}
      {d.truncated ? <p className="text-xs text-warn">선로가 많아 일부만 그렸습니다</p> : null}
    </Card>
  );
}
