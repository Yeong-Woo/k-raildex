/**
 * 역 그룹 [시간표] 탭(ST-38, 읽기 전용): 판을 골라(기본 = 오늘 유효한 판 전부) 정거장 × 운행 노선 × 운행 노선 방향 × 요일 구분(평일·토요일·휴일)
 * 발차. 옛 역별 시간표(timetable_set)와의 대조는 0084 에서 표와 함께 없앴다.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { codeLabel, codes, type AdminStationTimetable, type Code } from '@k-raildex/contracts';
import { Card, CardHeader, cn, Empty, Select } from '@k-raildex/ui';
import { useState } from 'react';
import { api, errorText, qs } from '../lib/api';
import { editionLabel } from '../pages/Trains';

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export function StationTimetable({ stationId }: { stationId: string }) {
  const [edition, setEdition] = useState('current');
  const [day, setDay] = useState<Code<'dayType'>>('weekday');
  const q = useQuery({
    queryKey: ['station-timetable', stationId, edition],
    queryFn: () =>
      api<AdminStationTimetable>(
        `/v1/admin/stations/${encodeURIComponent(stationId)}/timetable${qs({ edition: edition === 'current' ? undefined : edition })}`,
      ),
  });
  if (q.isLoading) return <Empty>불러오는 중…</Empty>;
  if (q.error || !q.data) return <Empty>{errorText(q.error)}</Empty>;
  const d = q.data;
  const lsName = (id: string | null) => {
    const ls = d.line_stations.find((x) => x.id === id);
    return ls ? `${ls.line.name_ko} ${ls.name_ko}` : (id ?? '정거장 미해석');
  };
  const lsIds = [...new Set([...d.line_stations.map((x) => x.id), ...d.groups.map((g) => g.line_station_id)])].filter(
    (id) => d.groups.some((g) => g.line_station_id === id),
  );

  return (
    <div className="flex flex-col gap-3" data-testid="station-timetable">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Select className="h-8 w-96" value={edition} onChange={(e) => setEdition(e.target.value)}>
          <option value="current">오늘 유효한 판 전부</option>
          {d.editions.map((e) => (
            <option key={e.id} value={e.id}>
              {editionLabel(e)}
            </option>
          ))}
        </Select>
        {codes.dayType.values.map((t) => (
          <button
            key={t}
            className={cn(
              'rounded px-2 py-1 text-xs',
              day === t ? 'bg-primary text-primary-fg' : 'bg-muted text-fg-muted hover:text-fg',
            )}
            onClick={() => setDay(t)}
          >
            {codeLabel('dayType', t)}
          </button>
        ))}
        <span className="text-xs text-fg-muted">열차 단위 판 {d.edition_ids.length}개 — 읽기 전용</span>
      </div>
      {!lsIds.length ? <Empty>이 역 그룹에 시간표 자료가 없습니다</Empty> : null}
      {lsIds.map((ls) => {
        const groups = d.groups.filter((g) => g.line_station_id === ls && g.day_type === day);
        return (
          <Card key={ls ?? 'none'}>
            <CardHeader
              title={
                <>
                  {lsName(ls)} <code className="ml-1 text-xs font-normal text-fg-muted">{ls}</code>
                </>
              }
            />
            <div className="flex flex-col gap-3 p-3 text-xs">
              <div className="grid grid-cols-1 gap-3">
                <div>
                  <div className="mb-1 font-semibold">열차 단위</div>
                  {!groups.length ? <p className="text-fg-muted">없음</p> : null}
                  {groups.map((g) => (
                    <div key={`${g.service?.id ?? ''}-${g.direction}`} className="mb-2">
                      <div className="mb-0.5 text-fg-muted">
                        {g.service?.name_ko ?? '운행 노선 미배정'} · {codeLabel('direction', g.direction)} ·{' '}
                        {g.departures.length}회
                      </div>
                      <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                        {g.departures.map((x, i) => (
                          <span key={i} title={`${x.edition_id}${x.days_note ? ` · ${x.days_note}` : ''}`}>
                            <span className="font-mono">{hhmm(x.minute)}</span>{' '}
                            <Link
                              to="/trains/$operator/$trainNo"
                              params={{ operator: x.operator_id, trainNo: x.train_no }}
                              className="text-primary hover:underline"
                            >
                              {x.train_no}
                            </Link>{' '}
                            {x.dest?.name_ko ?? '?'}
                            {x.run_type !== 'local' ? ` ${codeLabel('runType', x.run_type)}` : ''}
                            {x.train_class ? ` ${x.train_class.name_ko}` : ''}
                            {x.days_note ? <span className="text-warn"> ({x.days_note})</span> : null}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
