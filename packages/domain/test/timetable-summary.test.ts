/** 역 그룹 시간표 요약 — 요일 한정 열차를 따로 센다(품질 검토 P-3) */
import { describe, expect, it } from 'vitest';
import { summarizeSet } from '../src/public/timetable';

type Set = Parameters<typeof summarizeSet>[0];
const entry = (minute: number, note: string | null): Set['entries'][number] => ({
  minute,
  dest_name: null,
  dest_station_id: null,
  train_no: String(minute),
  note,
  operator_id: 'op-x',
  run_type: null,
  train_class: null,
});
const set = (entries: Set['entries']): Set => ({
  set_id: 's',
  kind: 'trips',
  line_station_id: 'ls-x',
  edition_id: null,
  line_id: 'line-x',
  service_id: null,
  route_code: null,
  day_type: 'weekday',
  direction: 'up',
  direction_label: null,
  day_note: null,
  data_as_of: null,
  source_id: null,
  entries,
});

describe('summarizeSet', () => {
  it('내내 다니는 열차와 요일 한정 열차를 나눠 센다 — 첫차·막차는 내내 다니는 열차 기준', () => {
    const s = summarizeSet(set([entry(300, '금만'), entry(360, null), entry(600, null), entry(1400, '월만')]));
    expect([s.count, s.limited_count, s.first_minute, s.last_minute]).toEqual([2, 2, 360, 600]);
    expect(s.by_hour.reduce((a, b) => a + b, 0)).toBe(2);
  });

  it('요일 한정 열차뿐이면 횟수는 0 + 한정 N, 첫차·막차는 전체 기준', () => {
    const s = summarizeSet(set([entry(1299, '금만'), entry(1299, '금만'), entry(1299, '월·화·수·목만')]));
    expect([s.count, s.limited_count, s.first_minute, s.last_minute]).toEqual([0, 3, 1299, 1299]);
  });
});
