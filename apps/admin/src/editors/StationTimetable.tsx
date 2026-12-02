/**
 * 역 그룹 [시간표] 탭(ST-38, 읽기 전용): 판을 골라(기본 = 오늘 유효한 판 전부) 정거장 × 운행 노선 × 운행 노선 방향 × 요일 구분(평일·토요일·휴일)
 * 발차. 같은 정거장에 옛 역별 시간표(timetable_set — ST-21 대조 기준)가 있으면 발차 수·시각 차이를 나란히 보인다.
 * 옛 세트의 방향 표기는 운행 노선 방향과 다를 수 있어, 방향 코드가 같으면 그대로, 아니면 발차 분이 가장 많이 겹치는 것끼리 짝짓는다.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  codeLabel,
  codes,
  type AdminStationTimetable,
  type AdminTimetableCompare,
  type Code,
} from '@k-raildex/contracts';
import { Badge, Card, CardHeader, cn, Empty, Select } from '@k-raildex/ui';
import { useState } from 'react';
import { api, errorText, qs } from '../lib/api';
import { editionLabel } from '../pages/Trains';

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const MATCH_LABEL: Record<AdminTimetableCompare['match'], string> = {
  direction: '방향 같음',
  minutes: '분 겹침으로 짝',
  new_only: '새 자료만',
  legacy_only: '옛 세트만',
};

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
  const lsIds = [
    ...new Set([
      ...d.line_stations.map((x) => x.id),
      ...d.groups.map((g) => g.line_station_id),
      ...d.legacy_sets.map((s) => s.line_station_id),
    ]),
  ].filter(
    (id) => d.groups.some((g) => g.line_station_id === id) || d.legacy_sets.some((s) => s.line_station_id === id),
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
        <span className="text-xs text-fg-muted">
          열차 단위 판 {d.edition_ids.length}개 · 옛 역별 시간표 세트 {d.legacy_sets.length}개 — 읽기 전용
        </span>
      </div>
      {!lsIds.length ? <Empty>이 역 그룹에 시간표 자료가 없습니다</Empty> : null}
      {lsIds.map((ls) => {
        const groups = d.groups.filter((g) => g.line_station_id === ls && g.day_type === day);
        const legacy = d.legacy_sets.filter((s) => s.line_station_id === ls && s.day_type === day);
        const cmp = d.compare.filter((c) => c.line_station_id === ls && c.day_type === day);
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
              {cmp.length ? (
                <table className="w-full" data-testid="timetable-compare">
                  <thead className="text-left text-fg-muted">
                    <tr>
                      <th className="px-2 py-1">새 방향</th>
                      <th className="px-2 py-1">옛 방향</th>
                      <th className="px-2 py-1">짝</th>
                      <th className="px-2 py-1">발차 수(옛/새)</th>
                      <th className="px-2 py-1">옛에만 있는 분</th>
                      <th className="px-2 py-1">새에만 있는 분</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cmp.map((c, i) => (
                      <tr key={i} className="border-t border-border align-top">
                        <td className="px-2 py-1">{c.new_direction ? codeLabel('direction', c.new_direction) : '—'}</td>
                        <td className="px-2 py-1">
                          {c.legacy_direction ? codeLabel('direction', c.legacy_direction) : '—'}
                        </td>
                        <td className="px-2 py-1">
                          <Badge tone={c.match === 'direction' ? 'good' : c.match === 'minutes' ? 'info' : 'warn'}>
                            {MATCH_LABEL[c.match]}
                          </Badge>
                        </td>
                        <td
                          className={cn(
                            'px-2 py-1 font-mono',
                            c.legacy_count !== c.new_count && 'font-semibold text-danger',
                          )}
                        >
                          {c.legacy_count} / {c.new_count}
                        </td>
                        <td className="px-2 py-1 font-mono text-danger">{c.legacy_only_minutes.map(hhmm).join(' ')}</td>
                        <td className="px-2 py-1 font-mono text-info">{c.new_only_minutes.map(hhmm).join(' ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div>
                  <div className="mb-1 font-semibold">열차 단위(새)</div>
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
                <div>
                  <div className="mb-1 font-semibold">옛 역별 시간표</div>
                  {!legacy.length ? <p className="text-fg-muted">없음</p> : null}
                  {legacy.map((s) => (
                    <div key={s.set_id} className="mb-2">
                      <div className="mb-0.5 text-fg-muted">
                        {s.direction_label ?? codeLabel('direction', s.direction)} (
                        {codeLabel('direction', s.direction)}) · {s.entries.length}회 · <code>{s.set_id}</code>
                        {s.data_as_of ? ` · 기준 ${s.data_as_of}` : ''}
                        {s.day_note ? ` · ${s.day_note}` : ''}
                      </div>
                      <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                        {s.entries.map((x, i) => (
                          <span key={i}>
                            <span className="font-mono">{hhmm(x.minute)}</span> {x.train_no} {x.dest_name ?? ''}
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
