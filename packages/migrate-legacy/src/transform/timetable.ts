/**
 * TAGO 역 코드 대응. 계획 시간표(옛 역별 세트 timetable_set/entry) 변환은 0084(2026-12-03)에서 표·수집기와 함께 없앴다 —
 * 시간표는 이관 대상이 아니고 열차 단위 수집기(train-timetable)가 새로 넣는다.
 */
import type { LStation } from '../read/types';

export function tagoStationMap(stations: LStation[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of stations) {
    const c = s.codes?.tago_subway;
    if (!c) continue;
    for (const t of Array.isArray(c) ? c : [c]) m.set(t, s.id);
  }
  return m;
}
