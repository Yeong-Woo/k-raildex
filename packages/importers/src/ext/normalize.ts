/**
 * 외부 기준 자료 변환 규칙의 공통 정규화(docs/design/external-reference-data.md 6절).
 * 비교용 정규형(이름·주소 키)은 DB 함수 ext.name_key·ext.addr_key 가 맡는다 — 여기는 저장할 값을 다듬는다.
 */
import { createHash } from 'node:crypto';

/** 앞뒤·겹친 공백 정리, 전각 공백, 빈 값 → null. 숫자는 문자열로 */
export function str(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v)
    .replace(new RegExp(String.fromCharCode(0x3000), 'g'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s === '' || s === '-' ? null : s;
}

/** "8.0"·"974,148" → 숫자. 못 읽으면 null */
export function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = str(v);
  if (s === null) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** 끝의 괄호를 부역명으로 나눈다: "청량리(서울시립대입구)" → { name: 청량리, sub: 서울시립대입구 } */
export function splitName(v: unknown): { name: string | null; sub: string | null } {
  const s = str(v);
  if (s === null) return { name: null, sub: null };
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(s);
  if (!m || !m[1]) return { name: s, sub: null };
  return { name: m[1].trim(), sub: str(m[2]) };
}

/** 시·도 이름을 지금 이름으로(주소 맨 앞만). DB 함수 ext.addr_key 와 같은 규칙 */
const PROVINCES: [RegExp, string][] = [
  [/^서울시 /, '서울특별시 '],
  [/^인천시 /, '인천광역시 '],
  [/^부산시 /, '부산광역시 '],
  [/^대구시 /, '대구광역시 '],
  [/^대전시 /, '대전광역시 '],
  [/^광주시 /, '광주광역시 '],
  [/^강원도 /, '강원특별자치도 '],
  [/^전라북도 /, '전북특별자치도 '],
];
function province(s: string): string {
  for (const [re, to] of PROVINCES) if (re.test(s)) return s.replace(re, to);
  return s;
}

/**
 * 도로명주소: 시·도 이름을 지금 이름으로, 건물번호 뒤의 덧붙임을 뗀다 — 괄호 참고항목은 남긴다.
 * "… 청파로 378 (동자동) 공항철도 서울역" → "… 청파로 378 (동자동)", "… 다대로 지하 230 장림역" → "… 다대로 지하 230"
 * 건물번호 = 도로명(…로·…길) 바로 뒤(또는 "지하" 뒤)의 숫자(-숫자). 찾지 못하면 시·도 이름만 고친다.
 */
export function roadAddress(v: unknown): string | null {
  const s0 = str(v);
  if (s0 === null) return null;
  const s = province(s0);
  const tokens = s.split(' ');
  const isRoad = (t: string | undefined) => !!t && /(로|길)(\d+(번)?길)?$/.test(t);
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]!;
    const prev = tokens[i - 1];
    const number = /^(지하)?\d+(-\d+)?(\(.*)?$/.test(t);
    const hit = number && (isRoad(prev) || (prev === '지하' && !t.startsWith('지하') && isRoad(tokens[i - 2])));
    if (!hit) continue;
    // 건물번호에 붙은 괄호가 여러 낱말에 걸치면("지하2(남대문로 5가)") 닫는 괄호까지
    let end = i;
    if (t.includes('(') && !t.includes(')')) while (end + 1 < tokens.length && !tokens[end]!.includes(')')) end++;
    const keep = tokens.slice(0, end + 1);
    const next = tokens.slice(end + 1).join(' ');
    const paren = /^(\([^()]*\))/.exec(next);
    return (paren ? [...keep, paren[1]] : keep).join(' ');
  }
  return s;
}

/** 지번주소: 시·도 이름, 지번 뒤의 덧붙임("… 73-6 서울역(1호선)", "1187-21 철") 떼기 */
export function jibunAddress(v: unknown): string | null {
  const s0 = str(v);
  if (s0 === null) return null;
  const tokens = province(s0).split(' ');
  const i = tokens.findIndex((t, k) => k > 1 && /^\d+(-\d+)?$/.test(t));
  return (i >= 0 ? tokens.slice(0, i + 1) : tokens).join(' ').replace(/번지$/, '').trim() || null;
}

/** 좌표(WGS84) — 0·한국 범위 밖은 버린다 */
export function point(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const a = num(lat);
  const o = num(lng);
  if (a === null || o === null) return null;
  if (a < 33 || a > 39 || o < 124 || o > 132) return null;
  return { lat: a, lng: o };
}

/** 소수 자릿수(끝의 0 은 채움으로 보고 뺀다): "35.28000000" → 2, "37.55473000" → 5 */
export function decimals(v: unknown): number {
  const s = str(v);
  if (s === null) return 0;
  const frac = s.split('.')[1] ?? '';
  return frac.replace(/0+$/, '').length;
}

/** 좌표 — 위도·경도 모두 소수 minDecimals 자리 이상일 때만(정밀도가 낮은 자료를 거른다) */
export function precisePoint(lat: unknown, lng: unknown, minDecimals: number): { lat: number; lng: number } | null {
  if (decimals(lat) < minDecimals || decimals(lng) < minDecimals) return null;
  return point(lat, lng);
}

/** 키 순서를 고정한 JSON(해시용) */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v ?? null);
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
