/**
 * 운행구간 이름·열차 운행 요일·시각 표시 도우미(관리 앱·공개 사이트·공개 읽기 모델 공용).
 * - 운행구간 이름(ST-16·ST-32): 수기 이름(service_route_label)이 있으면 그것, 없으면 "종점행 + 운행유형 + (기점발) + 경유"
 *   — 재료는 v_service_route 한 행(docs/spec/03-data-model.md 4-17-1절).
 * - 운행일: train_trip.days 비트(월=1 … 일=64 · 공휴일=128, 0077). 공휴일 날짜(달력)는 계산하지 않는다.
 * - 시각: 0시 기준 초(자정 넘으면 86400+, ST-17). 화면은 분.
 */
import { codeLabel, codes, isCode, type Code } from './codes';

/** v_service_route 의 이름 재료 */
export interface ServiceRouteNameParts {
  label_ko?: string | null;
  dest_name: string;
  origin_name: string;
  run_type: string;
  origin_qualify: boolean;
  via_name?: string | null;
}

/** 운행구간 이름: "광운대행", "동인천행 급행", "인천행(용산발)", "부산행 수원 경유" */
export function serviceRouteName(r: ServiceRouteNameParts): string {
  if (r.label_ko) return r.label_ko;
  let s = `${r.dest_name}행`;
  if (r.run_type !== 'local') s += ` ${isCode('runType', r.run_type) ? codeLabel('runType', r.run_type) : r.run_type}`;
  if (r.origin_qualify) s += `(${r.origin_name}발)`;
  if (r.via_name) s += ` ${r.via_name} 경유`;
  return s;
}

export type RunDay = Code<'runDay'>;

/** 운행일 비트 → 운행일 목록(월 → 일 → 공휴일 순) */
export function runDaysOf(days: number): RunDay[] {
  return codes.runDay.values.filter((_, i) => (days & (1 << i)) !== 0);
}

/** 운행일 비트 → 짧은 표시("매일"·"평일"·"일·공휴일"·"월·수·금") */
export function daysLabel(days: number): string {
  const d = days & 255;
  if (d === 255) return '매일';
  if (d === 0) return '운행일 없음';
  const parts: string[] = [];
  let rest = d;
  if ((d & 31) === 31) {
    parts.push('평일');
    rest &= ~31;
  }
  for (const w of runDaysOf(rest)) parts.push(codeLabel('runDay', w));
  return parts.join('·');
}

/** 시간표 요일 구분(dayType, 0077): 평일 = 월~금 비트 · 토요일 · 휴일 = 일요일/공휴일 비트 */
export const DAY_TYPE_BITS: Readonly<Record<Code<'dayType'>, number>> = { weekday: 31, saturday: 32, holiday: 192 };

/** 요일 비트가 속하는 역 시간표 요일 묶음 */
export function dayTypesOf(days: number): Code<'dayType'>[] {
  return codes.dayType.values.filter((t) => (days & DAY_TYPE_BITS[t]) !== 0);
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** 초 → "HH:MM"(자정 넘으면 24시 이상 그대로). null 은 null */
export function secToHm(sec: number | null | undefined): string | null {
  if (sec == null) return null;
  const m = Math.floor(sec / 60);
  return `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;
}

/** 초 → "HH:MM:SS" */
export function secToHms(sec: number | null | undefined): string | null {
  if (sec == null) return null;
  return `${p2(Math.floor(sec / 3600))}:${p2(Math.floor((sec % 3600) / 60))}:${p2(sec % 60)}`;
}

/** 초 → 0시 기준 분(내림) */
export function secToMinute(sec: number | null | undefined): number | null {
  return sec == null ? null : Math.floor(sec / 60);
}

/** 운영기관 id ↔ 열차 페이지 주소 조각(ST-36: `op-` 를 뗌 — /trains/korail/101) */
export function operatorSlug(operatorId: string): string {
  return operatorId.replace(/^op-/, '');
}
export function operatorIdFromSlug(slug: string): string {
  return `op-${slug}`;
}
