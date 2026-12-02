/**
 * 역 그룹 [앞뒤 정거장] 탭(StopNeighbors) = 모든 노선의 앞뒤 정거장과 거리.
 * (노선 [정거장 순서] 탭의 보기 표는 2026-11-29 사용자 지시로 없앰 — 편집 표만 둔다)
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Badge, Card, CardHeader, Empty } from '@k-raildex/ui';
import { api, errorText } from '../lib/api';

interface Neighbor {
  line_id: string;
  line_name_ko: string | null;
  branch: string | null;
  direction: 'prev' | 'next';
  neighbor_station_id: string;
  neighbor_name: string | null;
  distance_km: number | null;
  basis: 'sequence' | 'branch';
}

function StationLink({ id, name }: { id: string; name: string | null }) {
  return (
    <Link to="/data/$type/$id" params={{ type: 'station', id }} search={{}} className="hover:underline">
      {name ?? id}
    </Link>
  );
}

/** 역 그룹 [앞뒤 정거장] 탭 */
export function StopNeighbors({ stationId }: { stationId: string }) {
  const q = useQuery({
    queryKey: ['stop-neighbors', stationId],
    queryFn: () => api<{ items: Neighbor[] }>(`/v1/admin/stations/${encodeURIComponent(stationId)}/stop-neighbors`),
  });
  if (q.isLoading) return <Empty>불러오는 중…</Empty>;
  if (q.error) return <Empty>{errorText(q.error)}</Empty>;
  const items = q.data?.items ?? [];
  const byLine = new Map<string, Neighbor[]>();
  for (const n of items) byLine.set(n.line_id, [...(byLine.get(n.line_id) ?? []), n]);
  return (
    <Card data-testid="stop-neighbors">
      <CardHeader title="앞뒤 정거장(노선별, 분기면 여러 개)" />
      {items.length === 0 ? (
        <Empty>정거장이 없습니다.</Empty>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-fg-muted">
            <tr>
              <th className="px-4 py-2">철도 노선</th>
              <th className="px-2 py-2">앞 정거장(거리)</th>
              <th className="px-2 py-2">뒤 정거장(거리)</th>
            </tr>
          </thead>
          <tbody>
            {[...byLine.entries()].map(([lineId, list]) => (
              <tr key={lineId} className="border-t border-border align-top" data-testid="neighbor-row">
                <td className="px-4 py-1.5">
                  <Link
                    to="/data/$type/$id"
                    params={{ type: 'line', id: lineId }}
                    search={{ tab: 'stations' } as never}
                  >
                    {list[0]!.line_name_ko ?? lineId}
                  </Link>
                </td>
                {(['prev', 'next'] as const).map((d) => (
                  <td key={d} className="px-2 py-1.5 text-xs">
                    <ul className="flex flex-col gap-0.5">
                      {list
                        .filter((n) => n.direction === d)
                        .map((n) => (
                          <li key={`${n.neighbor_station_id}:${n.basis}`} className="flex flex-wrap items-center gap-1">
                            <StationLink id={n.neighbor_station_id} name={n.neighbor_name} />
                            <span className={n.distance_km == null ? 'text-fg-muted' : ''}>
                              {n.distance_km == null ? '미확인' : `${n.distance_km.toFixed(1)} km`}
                            </span>
                            {n.basis === 'branch' ? <Badge>분기 {n.branch}</Badge> : null}
                          </li>
                        ))}
                    </ul>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
