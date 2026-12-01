/** 역 그룹 시간표 새(열차 단위) ↔ 옛(역별 세트) 대조 규칙(ST-38, admin-trains.ts compareTimetables) — DB 없이 */
import { describe, expect, it } from 'vitest';
import { compareTimetables } from '../src/admin-trains';

const dep = (minute: number) => ({
  minute,
  train_no: String(minute),
  operator_id: 'op-x',
  dest: null,
  run_type: 'local' as const,
  train_class: null,
  days_note: null,
  edition_id: 'tte-x',
});
const group = (ls: string, direction: 'up' | 'down' | 'unknown', minutes: number[]) => ({
  line_station_id: ls,
  direction,
  day_type: 'weekday' as const,
  departures: minutes.map(dep),
});
const set = (id: string, ls: string | null, direction: 'up' | 'down', minutes: number[]) => ({
  set_id: id,
  line_station_id: ls,
  direction,
  day_type: 'weekday' as const,
  entries: minutes.map((m) => ({ minute: m, dest_name: null, train_no: '' })),
});

describe('compareTimetables', () => {
  it('방향 코드가 같으면 짝, 같은 분 여럿은 남는 만큼 차이', () => {
    const r = compareTimetables([group('ls-a', 'up', [300, 300, 310])], [set('s1', 'ls-a', 'up', [300, 320])]);
    expect(r).toEqual([
      expect.objectContaining({
        match: 'direction',
        new_count: 3,
        legacy_count: 2,
        legacy_only_minutes: [320],
        new_only_minutes: [300, 310],
      }),
    ]);
  });

  it('방향 표기가 다르면 분이 가장 많이 겹치는 것끼리, 짝 없는 것은 따로', () => {
    const r = compareTimetables(
      [group('ls-a', 'up', [300, 400]), group('ls-a', 'unknown', [500])],
      [set('s1', 'ls-a', 'down', [300, 400]), set('s2', null, 'down', [10])],
    );
    expect(r.map((x) => [x.line_station_id, x.match, x.new_direction, x.legacy_direction])).toEqual([
      ['ls-a', 'minutes', 'up', 'down'],
      ['ls-a', 'new_only', 'unknown', null],
      [null, 'legacy_only', null, 'down'],
    ]);
    expect(r[0]!.legacy_only_minutes).toEqual([]);
  });
});
