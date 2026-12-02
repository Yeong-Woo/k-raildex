/**
 * 운영기관 시간표 파일·API 원문 해석(2026-12-02): 인천교통공사 1호선 · 대구교통공사 1~3호선 · 부산교통공사(오픈 API 원문).
 * 모두 수집기 안에서는 운행정보 형식(format ops)의 조각으로 바꾼다 — route_code = 노선코드(대응표 dataset_key kric_std_ops),
 * 방향·운행일은 자료가 밝힌 대로(RawPiece.days). `--file` 은 파일들이 든 디렉터리(파일 하나도 됨).
 *
 * - 인천 1호선(CSV 4개: 평일·휴일 × 상선·하선): 행 = 열차(시발역·종착역·열차번호), 열 = 정거장, 칸 = 시각 하나(초 단위).
 *   토요일 구분이 없다 — 휴일 = 토·일·공휴일. 인천 2호선 파일은 열차번호가 없어 읽지 않는다(2026-12-02 사용자 결정: 보류).
 * - 대구(CSV 6개: 호선 × 상선·하선): 행 = (요일별, 역명, 도착|출발), 열 = 열차번호. 요일별 = 평일·토요일·휴일(+ "(상)"·"(하)").
 * - 부산(API getTrainTime 응답 쪽 JSON 들): 행 = (역 코드·역명·호선·열차번호·도착 시각·요일 구분·상하행·종착역 코드).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  clockSec,
  warn,
  type ParsedFile,
  type RawPiece,
  type RawStop,
  type TripDays,
  type TripDirection,
} from './model';
import { csvCells, decodeText } from './parse-seoul';

export type OperatorFormat = 'incheon' | 'daegu' | 'busan';

const filesOf = (path: string, re: RegExp): string[] =>
  statSync(path).isDirectory()
    ? readdirSync(path)
        .filter((f) => re.test(f.normalize('NFC')))
        .sort()
        .map((f) => join(path, f))
    : [path];

const nameDate = (name: string): string | null => {
  const m = /(20\d{2})(\d{2})(\d{2})/.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};
const maxDate = (ds: (string | null)[]): string | null =>
  ds
    .filter((d): d is string => !!d)
    .sort()
    .at(-1) ?? null;

const WEEKDAY: TripDays = { days: 31, special_days: [] };
const SATURDAY: TripDays = { days: 32, special_days: [] };
/** 일요일·공휴일 */
const HOLIDAY: TripDays = { days: 192, special_days: [] };
/** 토·일·공휴일(토요일 구분이 없는 기관의 "휴일") */
const WEEKEND: TripDays = { days: 224, special_days: [] };

/** 시각 순으로 늘어놓고, 새벽 값이 저녁 값과 섞여 있으면 자정을 넘긴 것으로 편다 */
function finish(stops: RawStop[]): RawStop[] {
  const all = stops.flatMap((s) => [s.arr, s.dep]).filter((x): x is number => x !== null);
  if (all.some((x) => x < 4 * 3600) && all.some((x) => x >= 20 * 3600))
    for (const s of stops) {
      if (s.arr !== null && s.arr < 4 * 3600) s.arr += 86400;
      if (s.dep !== null && s.dep < 4 * 3600) s.dep += 86400;
    }
  return stops.sort((a, b) => (a.arr ?? a.dep!) - (b.arr ?? b.dep!) || (a.dep ?? a.arr!) - (b.dep ?? b.arr!));
}

// ---------------------------------------------------------------- 인천 1호선

export const INCHEON1_FILE = /인천교통공사_1호선.*열차운행\s*시각표.*\.csv$/;

export function parseIncheon1Text(text: string, fileName: string, into: RawPiece[], w: Map<string, string[]>): void {
  const name = fileName.normalize('NFC');
  const holiday = /휴일/.test(name);
  const direction: TripDirection | null = /상선/.test(name) ? 'up' : /하선/.test(name) ? 'down' : null;
  if (!direction) warn(w, '방향을 파일 이름에서 알 수 없음', name);
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const header = csvCells(lines[0] ?? '');
  if (header[0] !== '시발역' || header[2] !== '열차번호') throw new Error(`인천 1호선 시각표: 머리글이 다름(${name})`);
  for (let i = 1; i < lines.length; i++) {
    const c = csvCells(lines[i]!);
    const no = c[2] ?? '';
    if (!/^\d{3,5}$/.test(no)) {
      warn(w, '열차번호가 아님', `${name} ${i + 1}행 "${no}"`);
      continue;
    }
    const stops: RawStop[] = [];
    for (let k = 3; k < header.length; k++) {
      const t = c[k] ? clockSec(c[k]!) : null;
      if (t !== null) stops.push({ name: header[k]!, arr: t, dep: t });
    }
    if (stops.length < 2) continue;
    finish(stops);
    stops[0]!.arr = null;
    stops[stops.length - 1]!.dep = null;
    into.push({
      train_no: no,
      days_raw: holiday ? '휴일' : '평일',
      days: holiday ? WEEKEND : WEEKDAY,
      route_code: 'S2801',
      route_label: '인천 도시철도 1호선',
      direction,
      run_type: 'local',
      origin_raw: c[0] || null,
      dest_raw: c[1] || null,
      notes: [],
      source_ref: `${name} ${i + 1}행`,
      stops,
    });
  }
}

// ---------------------------------------------------------------- 대구 1~3호선

export const DAEGU_FILE = /대구교통공사_([123])호선 열차시각표\((상선|하선)\).*\.csv$/;

const DAEGU_DAYS: [RegExp, string, TripDays][] = [
  [/^평일/, '평일', WEEKDAY],
  [/^토요일/, '토요일', SATURDAY],
  [/^(휴일|일요일|공휴일)/, '휴일', HOLIDAY],
];

export function parseDaeguText(text: string, fileName: string, into: RawPiece[], w: Map<string, string[]>): void {
  const name = fileName.normalize('NFC');
  const m = DAEGU_FILE.exec(name);
  if (!m) throw new Error(`대구 시각표: 파일 이름에서 호선·방향을 알 수 없음(${name})`);
  const lineNo = m[1]!;
  const direction: TripDirection = m[2] === '상선' ? 'up' : 'down';
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const header = csvCells(lines[0] ?? '');
  if (header[0] !== '요일별' || header[1] !== '역명') throw new Error(`대구 시각표: 머리글이 다름(${name})`);
  // (요일, 열차 열) → 역 → 도착·출발
  const trips = new Map<string, { day: [string, TripDays]; col: number; stops: Map<string, RawStop> }>();
  for (let i = 1; i < lines.length; i++) {
    const c = csvCells(lines[i]!);
    const day = DAEGU_DAYS.find(([re]) => re.test(c[0] ?? ''));
    if (!day) {
      warn(w, '요일 구분을 해석할 수 없음', `${name} ${i + 1}행 "${c[0]}"`);
      continue;
    }
    // 환승역은 이름 끝에 호선 숫자가 붙는다("반월당1"·"명덕3") — 그 파일의 호선 숫자만 뗀다
    const station = (c[1] ?? '').replace(new RegExp(`${lineNo}$`), '');
    const isArr = c[2] === '도착';
    if (!station || (c[2] !== '도착' && c[2] !== '출발')) continue;
    for (let k = 3; k < header.length; k++) {
      const t = c[k] ? clockSec(c[k]!) : null;
      if (t === null) continue;
      const key = `${day[1]}|${k}`;
      const T = trips.get(key) ?? trips.set(key, { day: [day[1], day[2]], col: k, stops: new Map() }).get(key)!;
      const s = T.stops.get(station) ?? T.stops.set(station, { name: station, arr: null, dep: null }).get(station)!;
      if (isArr) s.arr = t;
      else s.dep = t;
    }
  }
  for (const T of trips.values()) {
    const no = header[T.col] ?? '';
    if (!/^\d{3,5}$/.test(no)) {
      warn(w, '열차번호가 아님', `${name} ${T.col + 1}열 "${no}"`);
      continue;
    }
    const stops = finish([...T.stops.values()]);
    if (stops.length < 2) continue;
    into.push({
      train_no: no,
      days_raw: T.day[0],
      days: T.day[1],
      route_code: `S270${lineNo}`,
      route_label: `대구 도시철도 ${lineNo}호선`,
      direction,
      run_type: 'local',
      origin_raw: stops[0]!.name,
      dest_raw: stops[stops.length - 1]!.name,
      notes: [],
      source_ref: `${name} ${T.day[0]} ${no}열`,
      stops,
    });
  }
}

// ---------------------------------------------------------------- 부산(오픈 API 원문)

export const BUSAN_FILE = /^page-\d+\.json$/;

/** 호선 → 노선코드(부산 4호선은 경전철 분류라 L) */
const BUSAN_LINE: Record<string, string> = { '1': 'S2601', '2': 'S2602', '3': 'S2603', '4': 'L2604' };
/** dayType: 1 평일 · 2 토요일 · 3 공휴일(일요일 포함) — API 응답 값(2026-12-02 확인) */
const BUSAN_DAYS: Record<string, [string, TripDays]> = {
  '1': ['평일', WEEKDAY],
  '2': ['토요일', SATURDAY],
  '3': ['휴일', HOLIDAY],
};

export interface BusanRow {
  scode: string;
  sname: string;
  line: string;
  trainno: string;
  arrtime: string;
  dayType: string;
  updown: string;
  endcode?: string;
}

export function parseBusanRows(rows: BusanRow[], into: RawPiece[], w: Map<string, string[]>): void {
  const trips = new Map<string, RawPiece>();
  const names = new Map<string, string>();
  for (const r of rows) names.set(r.scode, r.sname);
  for (const r of rows) {
    const code = BUSAN_LINE[r.line];
    const day = BUSAN_DAYS[r.dayType];
    const t = clockSec(r.arrtime ?? '');
    if (!code || !day || t === null || !r.trainno) {
      warn(w, '해석할 수 없는 행', `${r.line}호선 ${r.trainno} ${r.sname} ${r.arrtime} dayType=${r.dayType}`);
      continue;
    }
    const key = `${r.line}|${r.dayType}|${r.trainno}`;
    let T = trips.get(key);
    if (!T)
      trips.set(
        key,
        (T = {
          train_no: r.trainno,
          days_raw: day[0],
          days: day[1],
          route_code: code,
          route_label: `부산 도시철도 ${r.line}호선`,
          // 상하행 값(0·1)의 뜻은 문서에 없다 — 열차번호 번호대의 짝·홀 규칙으로 정한다(build)
          direction: null,
          run_type: 'local',
          origin_raw: null,
          dest_raw: r.endcode ? (names.get(r.endcode.padStart(3, '0')) ?? names.get(r.endcode) ?? null) : null,
          notes: [],
          source_ref: `getTrainTime ${r.line}호선 ${day[0]} ${r.trainno}`,
          stops: [],
        }),
      );
    // 역 이름의 호선 표기 "서면(1)" 은 뗀다(같은 호선 안에서는 이름만으로 정해진다)
    T.stops.push({ name: r.sname.replace(/\(\d\)$/, ''), arr: t, dep: t });
  }
  for (const T of trips.values()) {
    finish(T.stops);
    if (T.stops.length < 2) continue;
    T.origin_raw = T.stops[0]!.name;
    T.stops[0]!.arr = null;
    T.stops[T.stops.length - 1]!.dep = null;
    into.push(T);
  }
}

// ---------------------------------------------------------------- 진입점

export function parseOperatorFiles(format: OperatorFormat, path: string): ParsedFile {
  const warnings = new Map<string, string[]>();
  const pieces: RawPiece[] = [];
  const re = format === 'incheon' ? INCHEON1_FILE : format === 'daegu' ? DAEGU_FILE : BUSAN_FILE;
  const files = filesOf(path, re);
  if (!files.length) throw new Error(`${format}: ${path} 에 맞는 파일이 없음(${re})`);
  if (format === 'busan') {
    const rows: BusanRow[] = [];
    for (const f of files) {
      const d = JSON.parse(readFileSync(f, 'utf8')) as { body?: { items?: { item?: BusanRow[] } } };
      rows.push(...(d.body?.items?.item ?? []));
    }
    parseBusanRows(rows, pieces, warnings);
    return {
      format: 'ops',
      pieces,
      data_as_of: nameDate(basename(path)),
      meta: { files: files.length, rows: rows.length, trips: pieces.length },
      warnings,
    };
  }
  for (const f of files) {
    const text = decodeText(readFileSync(f));
    if (format === 'incheon') parseIncheon1Text(text, basename(f), pieces, warnings);
    else parseDaeguText(text, basename(f), pieces, warnings);
  }
  return {
    format: 'ops',
    pieces,
    data_as_of: maxDate(files.map((f) => nameDate(basename(f)))),
    meta: { files: files.map((f) => basename(f)), trips: pieces.length },
    warnings,
  };
}
