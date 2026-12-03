/**
 * 열차 단위 시간표 수집기(train-timetable)의 공통 모델·시각·운행일 해석.
 * docs/design/service-timetable-redesign.md ST-3·ST-4·ST-17·ST-18·ST-35, docs/spec/03-data-model.md 4-17-1절.
 * - 시각: 0시 기준 초(자정 넘으면 86400+). 한 운행 안에서 시각이 줄면 자정을 넘은 것으로 보고 +86400.
 * - 운행일: train_trip.days 비트 월 1 · 화 2 · 수 4 · 목 8 · 금 16 · 토 32 · 일 64 · 공휴일 128(0077).
 */

export type TrainFormat = 'ktx' | 'intercity' | 'ops' | 'seoul';
export type TripDirection = 'up' | 'down' | 'inner' | 'outer' | 'unknown';
export type TripRunType = 'local' | 'express' | 'rapid' | 'limited' | 'through';

export interface RawStop {
  /** 자료 역명 원문 */
  name: string;
  arr: number | null;
  dep: number | null;
  /** 통과(서지 않음) — 자료가 밝힌 경우만: 코레일 운행정보는 중간 정거장의 도착 = 출발이 통과(급행 통과역·운전 정거장) */
  pass?: boolean;
}

/** 자료 한 조각(시트 한 열·한 행, 운행정보 한 열차) — 같은 열차가 여러 시트에 나오면 조각 여럿 */
export interface RawPiece {
  train_no: string;
  days_raw: string;
  /** 자료가 운행일을 따로 밝힌 경우(기관 파일의 요일 구분) — 있으면 days_raw 해석 대신 이 값을 쓴다 */
  days?: TripDays;
  /** 운행 노선 대응표의 source_code: 시트 이름 · 노선번호 · 호선 */
  route_code: string;
  route_label?: string | null;
  direction: TripDirection | null;
  run_type: TripRunType;
  /** 열차종별 원문(ITX-새마을) */
  class_raw?: string | null;
  /** 편성 원문(KTX-산천) — 차량 형식, 등급 아님(C-3) */
  stock_raw?: string | null;
  /** 자료가 밝힌 열차 운영기관(서울교통공사 자료의 코레일 열차 등). 없으면 판 운영기관 */
  operator_id?: string | null;
  origin_raw?: string | null;
  dest_raw?: string | null;
  notes: string[];
  source_ref: string;
  /** 시각 순(자정 넘김 반영 전 원시 초) */
  stops: RawStop[];
  /** 운행정보 데이터 기준일(행마다) */
  data_as_of?: string | null;
}

export interface ParsedFile {
  format: TrainFormat;
  pieces: RawPiece[];
  /** 자료 전체의 데이터 기준일(가장 늦은 값) */
  data_as_of: string | null;
  /** 자료 구조 메모(시트·머리글 행·행 수) */
  meta: Record<string, unknown>;
  /** 해석하면서 건너뛴 것(종류 → 예) */
  warnings: Map<string, string[]>;
}

export function warn(w: Map<string, string[]>, kind: string, detail: string): void {
  const l = w.get(kind) ?? [];
  w.set(kind, l);
  l.push(detail);
}

// ---------------------------------------------------------------- 시각

/** "HH:MM(:SS)" → 초(24시 이후 표기 허용, 47:59:59 까지). 아니면 null */
export function clockSec(raw: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  const s = Number(m[3] ?? 0);
  if (h > 47 || mi > 59 || s > 59) return null;
  return h * 3600 + mi * 60 + s;
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

export type CellTime = { sec: number } | { text: string } | null;

/**
 * 엑셀 셀 → 시각. Date(1899-12-30 기준 — 24시 넘는 값은 다음 날로 들어옴) · 일 단위 소수 · "HH:MM:SS" 문자열.
 * 빈 칸은 null, 시각이 아닌 글자는 { text }.
 */
export function cellTime(v: unknown): CellTime {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    const s = Math.round((v.getTime() - EXCEL_EPOCH) / 1000);
    return s >= 0 && s < 172800 ? { sec: s } : { text: v.toISOString() };
  }
  if (typeof v === 'number') {
    if (v >= 0 && v < 2) return { sec: Math.round(v * 86400) };
    return { text: String(v) };
  }
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('result' in o) return cellTime(o.result);
    if (Array.isArray(o.richText)) return cellTime((o.richText as { text: string }[]).map((t) => t.text).join(''));
    if ('text' in o) return cellTime(o.text);
    return null;
  }
  const t = String(v as string | boolean).trim();
  if (!t) return null;
  const s = clockSec(t);
  return s === null ? { text: t } : { sec: s };
}

/** 셀 → 글자(줄바꿈·연속 공백 정리) */
/** 날짜 칸(데이터기준일자): Date / 엑셀 일련번호(46173) / "2026-05-31" → YYYY-MM-DD. 못 읽으면 글자 그대로 */
export function cellDate(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000)
    return new Date(Date.UTC(1899, 11, 30) + v * 86400000).toISOString().slice(0, 10);
  const t = cellText(v);
  const m = /^(\d{4})[-.](\d{2})[-.](\d{2})/.exec(t);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : t;
}

export function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.richText)) return cellText((o.richText as { text: string }[]).map((t) => t.text).join(''));
    if ('result' in o) return cellText(o.result);
    if ('text' in o) return cellText(o.text);
    return '';
  }
  return String(v as string | number | boolean)
    .replace(/\s+/g, ' ')
    .trim();
}

/** 열차번호 칸(숫자·"K7501"·"S902")인가 */
export function trainNoOf(v: unknown): string | null {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return String(v);
  const t = cellText(v);
  return /^[A-Za-z]{0,3}\d{1,6}[A-Za-z]?$/.test(t) ? t : null;
}

/**
 * 한 운행의 정차 시각을 자정 넘김에 맞춰 편다(제자리 수정): 순서대로 보면서 시각이 줄면 +86400.
 * 172799 를 넘는 값은 null 로 버린다(스키마 범위).
 */
export function unwrapMidnight(stops: RawStop[]): void {
  let offset = 0;
  let last = -1;
  const fix = (t: number | null): number | null => {
    if (t === null) return null;
    let v = t + offset;
    if (last >= 0 && v < last - 60) {
      offset += 86400;
      v = t + offset;
    }
    last = Math.max(last, v);
    return v < 172800 ? v : null;
  };
  for (const s of stops) {
    s.arr = fix(s.arr);
    s.dep = fix(s.dep);
  }
}

/** 시각 키(정렬용): 출발, 없으면 도착 */
export const stopTime = (s: { arr: number | null; dep: number | null }): number => s.dep ?? s.arr ?? -1;

export const secToHhmm = (s: number | null | undefined): string =>
  s === null || s === undefined
    ? '-'
    : `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;

// ---------------------------------------------------------------- 운행일

export interface TripDays {
  /** 비트 월 1 … 일 64 · 공휴일 128 */
  days: number;
  special_days: string[];
}

export const DAY_BIT = { mon: 1, tue: 2, wed: 4, thu: 8, fri: 16, sat: 32, sun: 64, holiday: 128 } as const;
const WEEKDAY_CHARS: Record<string, number> = { 월: 1, 화: 2, 수: 4, 목: 8, 금: 16, 토: 32, 일: 64 };

/**
 * KTX·일반열차 시간표 비고(운행 요일): "매일" = 255, 요일 글자는 그 요일 비트만(금토일 = 16|32|64, 공휴일 비트 없음).
 * 빈칸은 매일로 본다(시간표 비고는 매일이 아닌 열차에만 적는다). 해석 못 하면 null.
 */
export function timetableDays(raw: string): TripDays | null {
  const t = raw.replace(/[\s·,/]/g, '');
  if (t === '' || t === '매일') return { days: 255, special_days: [] };
  if (t === '평일') return { days: 31, special_days: [] };
  if (t === '주말') return { days: 96, special_days: [] };
  let d = 0;
  for (const ch of t) {
    const b = WEEKDAY_CHARS[ch];
    if (!b) return null;
    d |= b;
  }
  return d ? { days: d, special_days: [] } : null;
}

/** 운행정보(코레일·표준데이터) 요일구분 → 운행일(0077) */
const OPS_DAYS: Record<string, TripDays> = {
  평일: { days: 31, special_days: [] },
  토요일: { days: 32, special_days: [] },
  일요일: { days: 192, special_days: [] },
  휴일: { days: 224, special_days: [] },
  '토요일+공휴일': { days: 160, special_days: [] },
  '토+공휴일': { days: 160, special_days: [] },
  공휴일: { days: 128, special_days: [] },
  '토요일+휴일': { days: 224, special_days: [] },
  '토요일+일요일+공휴일': { days: 224, special_days: [] },
  '주말+공휴일': { days: 224, special_days: [] },
  '평일+토요일+공휴일': { days: 191, special_days: [] },
  명절: { days: 0, special_days: ['festival'] },
};

export function opsDays(raw: string): TripDays | null {
  const d = OPS_DAYS[raw.replace(/\s+/g, '')];
  return d ? { days: d.days, special_days: [...d.special_days] } : null;
}

/** 서울교통공사 시각표 주중주말 → 운행일 */
const SEOUL_DAYS: Record<string, number> = { DAY: 31, SAT: 32, END: 192 };

export function seoulDays(raw: string): TripDays | null {
  const d = SEOUL_DAYS[raw.trim().toUpperCase()];
  return d === undefined ? null : { days: d, special_days: [] };
}
