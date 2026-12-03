/**
 * 정거장·시설 상세 [OSM] 탭(0058 → 0072 정거장 단위): 대응한 OSM 객체(지정·철도 노선 relation·철도 노선 선로 위·역 묶음·이름 자동·영역 안)와
 * 둘레 1km 의 대응 안 된 객체. [제외](exclude_refs 에 더함)·[지정](feature_refs 에 더함)·[지정 해제] — 개체 PATCH { osm_map }(If-Match).
 * 역 그룹 상세는 정거장 대응을 모은 것을 읽기로만 보인다(고치기는 정거장 [OSM] 탭).
 * OSM 좌표는 표시·검증만(C-5) — 자체 좌표에 쓰지 않는다.
 */
import { Link } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button } from '@k-raildex/ui';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorText, qs, type EntityResponse } from '../lib/api';

const OsmPointsMiniMap = lazy(() => import('../map/OsmPointsMiniMap'));

interface OsmMapLike {
  feature_refs?: string[];
  exclude_refs?: string[];
  [k: string]: unknown;
}
interface Match {
  id: string;
  name_ko: string;
  source: string;
  distance_m: number | null;
}
interface FeatureProps {
  ref: string;
  osm_type: 'n' | 'w' | 'r';
  osm_id: number;
  kind: string;
  name: string | null;
  tags: Record<string, string>;
  stations: Match[];
  /** 0072: 정거장 대응 */
  stops: (Match & { line_id: string; station_id: string })[];
  facilities: Match[];
}
interface Fc {
  features: { geometry: { coordinates: [number, number] }; properties: FeatureProps }[];
}

const OSM_URL: Record<string, string> = { n: 'node', w: 'way', r: 'relation' };
/** 대응 출처·OSM 객체 종류 라벨(OSM 객체 둘러보기와 함께 씀) */
export const SOURCE: Record<string, string> = {
  map_ref: '지정',
  route_stop: '노선 relation',
  line_stop: '노선 선로 위',
  stop_area: '역 묶음',
  auto_name: '이름 자동',
  auto_area: '영역 안 자동',
};
export const KIND: Record<string, string> = {
  station: '역',
  halt: '간이역',
  tram_stop: '트램 정류장',
  station_construction: '공사 중 역',
  station_proposed: '계획 역',
  station_disused: '폐역',
  rail_area: '철도 부지',
  yard: '조차장',
  signal_box: '신호 취급소',
  // 0072 정거장 시설
  platform: '승강장',
  stop_position: '정차 위치',
  stop_area: '역 묶음',
  station_building: '역사 건물',
  other: '기타',
};
const STATION_KINDS = [
  'station',
  'halt',
  'tram_stop',
  'station_construction',
  'station_proposed',
  'station_disused',
  'signal_box',
  'platform',
  'stop_position',
  'stop_area',
  'station_building',
];
const SHOWN_TAGS = [
  'railway',
  'public_transport',
  'operator',
  'network',
  'ref',
  'railway:ref',
  'name:en',
  'old_name',
  'wikidata',
];

function distanceM(a: [number, number], b: { lat: number; lng: number }) {
  const r = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a[1]) * rad;
  const dLng = (b.lng - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * r * Math.asin(Math.sqrt(h)));
}

export function OsmFeaturesPanel({
  type,
  id,
  geom,
}: {
  type: 'station' | 'line_station' | 'facility';
  id: string;
  geom: { lat: number; lng: number } | null;
}) {
  const qc = useQueryClient();
  const key = type === 'station' ? 'station_id' : type === 'line_station' ? 'line_station_id' : 'facility_id';
  // 역 그룹은 정거장 대응을 모은 읽기 전용(0072)
  const readOnly = type === 'station';
  const stopLike = type !== 'facility';
  const matched = useQuery({
    queryKey: ['osm-features', type, id],
    queryFn: () => api<Fc>(`/v1/admin/map/osm-features${qs({ [key]: id })}`),
  });
  const d = 0.012;
  const nearby = useQuery({
    queryKey: ['osm-features-near', type, id, geom?.lat, geom?.lng],
    enabled: !!geom,
    queryFn: () =>
      api<Fc>(
        `/v1/admin/map/osm-features${qs({ bbox: [geom!.lng - d, geom!.lat - d, geom!.lng + d, geom!.lat + d].join(',') })}`,
      ),
  });
  const patch = useMutation({
    mutationFn: async (fn: (m: OsmMapLike) => OsmMapLike) => {
      const path = `/v1/admin/${type}/${encodeURIComponent(id)}`;
      const cur = await api<EntityResponse<{ osm_map?: OsmMapLike | null }>>(path);
      return api(path, {
        method: 'PATCH',
        ifMatch: cur.version,
        json: { osm_map: fn({ ...(cur.data.osm_map ?? {}) }) },
      });
    },
    onSuccess: async () => {
      // 역 그룹 대응은 물리화 뷰(0059) — 파생 뷰 갱신(데이터 변경 2초 뒤) 뒤에 다시 불러온다
      toast.success(stopLike ? 'OSM 대응을 고쳤습니다(몇 초 뒤 반영)' : 'OSM 대응을 고쳤습니다');
      const reload = () =>
        Promise.all([
          qc.invalidateQueries({ queryKey: ['osm-features'] }),
          qc.invalidateQueries({ queryKey: ['osm-features-near'] }),
          qc.invalidateQueries({ queryKey: ['entity'] }),
          qc.invalidateQueries({ queryKey: ['entities'] }),
        ]);
      await reload();
      if (stopLike) for (const ms of [4000, 10000]) setTimeout(() => void reload(), ms);
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const add = (field: 'feature_refs' | 'exclude_refs', ref: string, removeFrom?: 'feature_refs' | 'exclude_refs') =>
    patch.mutate((m) => ({
      ...m,
      [field]: [...new Set([...(m[field] ?? []), ref])],
      ...(removeFrom ? { [removeFrom]: (m[removeFrom] ?? []).filter((x) => x !== ref) } : {}),
    }));
  const remove = (field: 'feature_refs' | 'exclude_refs', ref: string) =>
    patch.mutate((m) => ({ ...m, [field]: (m[field] ?? []).filter((x) => x !== ref) }));

  const mine = matched.data?.features ?? [];
  const mineRefs = new Set(mine.map((f) => f.properties.ref));
  const wantKinds = stopLike ? STATION_KINDS : ['rail_area', 'yard', 'signal_box', 'other'];
  const others = (nearby.data?.features ?? []).filter(
    (f) => !mineRefs.has(f.properties.ref) && wantKinds.includes(f.properties.kind),
  );

  const row = (f: Fc['features'][number], matchedRow: boolean) => {
    const p = f.properties;
    const pool: Match[] = type === 'station' ? p.stations : type === 'line_station' ? (p.stops ?? []) : p.facilities;
    const m = pool.find((x) => x.id === id);
    const dist = m?.distance_m ?? (geom ? distanceM(f.geometry.coordinates, geom) : null);
    const others = pool.filter((x) => x.id !== id);
    return (
      <tr key={p.ref} className="border-t border-border align-top" data-testid="osm-feature-row">
        <td className="px-2 py-1.5">
          <a
            href={`https://www.openstreetmap.org/${OSM_URL[p.osm_type]}/${p.osm_id}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 hover:underline"
          >
            <code>{p.ref}</code> <ExternalLink className="size-3" />
          </a>
        </td>
        <td className="px-2 py-1.5">
          {p.name ?? <span className="text-fg-muted">(이름 없음)</span>}
          <div className="text-[11px] text-fg-muted">
            {SHOWN_TAGS.filter((k) => p.tags[k])
              .map((k) => `${k}=${p.tags[k]}`)
              .join(' · ')}
          </div>
          {others.length ? (
            <div className="text-[11px] text-warn">다른 개체에도 대응: {others.map((o) => o.name_ko).join(', ')}</div>
          ) : null}
        </td>
        <td className="px-2 py-1.5">{KIND[p.kind] ?? p.kind}</td>
        <td className="px-2 py-1.5 whitespace-nowrap font-mono text-[11px]" data-testid="osm-feature-coord">
          {f.geometry.coordinates[1].toFixed(6)}, {f.geometry.coordinates[0].toFixed(6)}
        </td>
        <td className="px-2 py-1.5">
          {dist == null ? '-' : <Badge tone={dist > 300 ? 'warn' : 'good'}>{dist.toLocaleString()}m</Badge>}
        </td>
        <td className="px-2 py-1.5">{matchedRow && m ? (SOURCE[m.source] ?? m.source) : '-'}</td>
        <td className="px-2 py-1.5 whitespace-nowrap">
          {readOnly ? null : matchedRow ? (
            m?.source === 'map_ref' ? (
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => remove('feature_refs', p.ref)}>
                지정 해제
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                data-testid="osm-exclude"
                onClick={() => add('exclude_refs', p.ref)}
              >
                제외
              </Button>
            )
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              data-testid="osm-include"
              onClick={() => add('feature_refs', p.ref, 'exclude_refs')}
            >
              지정
            </Button>
          )}
        </td>
      </tr>
    );
  };

  const head = (
    <thead className="text-left text-fg-muted">
      <tr>
        <th className="px-2 py-1">객체</th>
        <th className="px-2 py-1">이름·태그</th>
        <th className="px-2 py-1">종류</th>
        <th className="px-2 py-1">좌표(위도, 경도)</th>
        <th className="px-2 py-1">거리</th>
        <th className="px-2 py-1">대응</th>
        <th className="px-2 py-1" />
      </tr>
    </thead>
  );

  return (
    <div className="flex flex-col gap-4 text-xs" data-testid="osm-features-panel">
      <p className="text-fg-muted">
        OSM(ODbL) 객체는 표시·검증용입니다 — 좌표를 이 개체에 옮겨 적지 않습니다. 자동 대응 ={' '}
        {stopLike
          ? '그 노선 OSM relation 의 정차 구성원 · 그 노선 선로 50m 안의 정차 위치·승강장 · 역 묶음 · 이름이 같고 반경(정확 좌표 500m·근사 3000m) 안'
          : '좌표를 품은 철도 부지이거나 이름이 같고 반경 안'}
        .
        {readOnly
          ? ' 역 그룹은 정거장 대응을 모아 보여 줍니다 — 지정·제외는 정거장 [OSM] 탭에서 합니다(노선마다).'
          : ''}
      </p>
      {readOnly ? <StopOsmLinks stationId={id} /> : null}
      <section className="flex flex-col gap-1">
        <div className="text-fg-muted">
          우리 좌표:{' '}
          {geom ? (
            <span className="font-mono" data-testid="osm-own-coord">
              {geom.lat.toFixed(6)}, {geom.lng.toFixed(6)}
            </span>
          ) : (
            '없음'
          )}
        </div>
        <Suspense fallback={<p className="text-fg-muted">지도 불러오는 중…</p>}>
          <OsmPointsMiniMap
            own={geom}
            matched={mine.map((f) => f.geometry.coordinates)}
            others={others.map((f) => f.geometry.coordinates)}
          />
        </Suspense>
      </section>
      <section>
        <h4 className="mb-1 font-semibold">대응한 OSM 객체 {mine.length}</h4>
        {matched.isLoading ? (
          <p className="text-fg-muted">불러오는 중…</p>
        ) : mine.length ? (
          <table className="w-full">
            {head}
            <tbody>{mine.map((f) => row(f, true))}</tbody>
          </table>
        ) : (
          <p className="text-fg-muted">
            없음 — 아래 둘레 객체에서 [지정]하거나, 이름이 다르면 OSM 역 대응의 이름에 더합니다.
          </p>
        )}
      </section>
      {geom ? (
        <section>
          <h4 className="mb-1 font-semibold">둘레 약 1km 의 다른 OSM 객체 {others.length}</h4>
          {others.length ? (
            <table className="w-full">
              {head}
              <tbody>{others.map((f) => row(f, false))}</tbody>
            </table>
          ) : (
            <p className="text-fg-muted">없음</p>
          )}
        </section>
      ) : (
        <p className="text-fg-muted">좌표가 없어 둘레 객체를 찾지 않습니다(지정만 가능).</p>
      )}
    </div>
  );
}

/** 역 그룹 [OSM] 탭에서 정거장별 [OSM] 탭으로 바로 가는 링크(지정·제외는 정거장에서 — 품질 검토 U-6) */
function StopOsmLinks({ stationId }: { stationId: string }) {
  const list = useQuery({
    queryKey: ['lookup', 'line_station', { station_id: stationId }],
    queryFn: () =>
      api<{ items: { id: string; label?: string; name_ko?: string }[] }>(
        `/v1/admin/line-station${qs({ station_id: stationId, limit: 100, info: 'false' })}`,
      ),
  });
  if (!list.data?.items.length) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="station-stop-osm-links">
      <span className="text-fg-muted">정거장에서 지정·제외:</span>
      {list.data.items.map((it) => (
        <Link
          key={it.id}
          to="/data/$type/$id"
          params={{ type: 'line-station', id: it.id }}
          search={{ tab: 'osm' }}
          className="text-primary hover:underline"
        >
          {it.id}
        </Link>
      ))}
    </p>
  );
}
