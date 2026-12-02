/**
 * 한국철도공사 광역전철 시간표 파일(xlsx, 노선별) 해석 — 2026-12-02.
 * 파일: 1호선 평일·휴일 / 경의중앙선·경춘선 평일·휴일 / 수인분당선 / 안산과천선 / 대경선 / 동해선(`YYYYMMDD_코레일_<노선>_시간표.xlsx`).
 * 같은 틀: 시트 = 노선·요일·방향, 1행 "조정안"/"개정안"(없는 시트도 있음), 시발역·종착역·열차번호 행, 그 아래 정거장마다 두 줄
 * (이름이 있는 줄 = 도착, 다음 줄 = 출발). 열 = 열차.
 *
 * - **통과**: 도착 칸이 비고 출발 칸만 있으면 그 정거장을 지나간다(통과 시각). 첫 정거장(시발)은 출발만 있어도 정차.
 *   운행유형 express = 급행 시트(경인급행·서울급행)이거나 같은 시트의 다른 열차가 서는 정거장을 지나가는 열차.
 *   운전 정거장·화물역만 지나가는 열차는 local.
 * - 요일: 시트 이름(없으면 파일 이름)의 평일 → 월~금, 휴일 → 토·일·공휴일(광역전철은 토요일과 휴일이 한 시간표).
 * - 방향: 시트 이름의 상 → up, 하 → down.
 * - 노선 이름(route_code, 대응표 dataset_key korail_metro_diagram): 시트 이름에서 요일·방향을 뺀 것, 없으면 파일 이름의 노선.
 * - 시각: 엑셀 Date(1900·1904 날짜 체계 둘 다 — 경의중앙선·경춘선 파일은 1904) · "HH:MM:SS" 글자.
 * - ITX-청춘 시트의 열차번호 앞 글자(S2002)는 뗀다 — 코레일 일반열차(2001~)다.
 * - 읽지 않는 파일: KTX·일반열차(다른 형식) · 관광열차(다른 틀) · 경인선_급행(2026-05-26 — 1호선 파일(2026-09-01)의 경인급행 시트와 같은 열차).
 */
import { readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cellText, clockSec, warn, type ParsedFile, type RawPiece, type RawStop, type TripDays } from './model';
import { readXlsxGrids, type SheetGrid } from './parse-matrix';

export const KORAIL_DIAGRAM_FILE = /^(20\d{6})_코레일_(.+)_시간표\.xlsx$/;
const SKIP_FILE = /KTX|일반열차|관광열차|경인선_급행/;

const WEEKDAY: TripDays = { days: 31, special_days: [] };
const WEEKEND: TripDays = { days: 224, special_days: [] };

/** 셀 → 그날 0시 기준 초(자정을 넘긴 값은 86400+). 시각이 아니면 null */
export function diagramTime(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    const y = v.getUTCFullYear();
    // 1900 체계의 0일 = 1899-12-30, 1904 체계의 0일 = 1904-01-01
    const base = y <= 1900 ? Date.UTC(1899, 11, 30) : y === 1904 ? Date.UTC(1904, 0, 1) : NaN;
    const s = Math.round((v.getTime() - base) / 1000);
    return Number.isFinite(s) && s >= 0 && s < 172800 ? s : null;
  }
  if (typeof v === 'number') return v >= 0 && v < 2 ? Math.round(v * 86400) : null;
  const t = cellText(v);
  return t ? clockSec(t) : null;
}

export interface SheetKey {
  route: string;
  holiday: boolean;
  direction: 'up' | 'down';
}

/** 시트 이름(+ 파일 이름) → 노선 이름·요일·방향. 알 수 없으면 null */
export function sheetKeyOf(sheet: string, fileRoute: string, fileHoliday: boolean | null): SheetKey | null {
  const n = sheet.normalize('NFC');
  const holiday = /휴일/.test(n) ? true : /평일/.test(n) ? false : fileHoliday;
  // 서울급행(천안·신창 → 서울)은 요일·방향 표시가 없다 — 정거장 순서가 상행 표와 같다
  const dir = /상/.test(n) ? 'up' : /하/.test(n) ? 'down' : /^서울급행/.test(n) ? 'up' : null;
  if (holiday === null || !dir) return null;
  const route =
    n
      .replace(/평일|휴일|상행|하행|\(상\)|\(하\)/g, ' ')
      .replace(/\(\s*\)/g, ' ')
      .replace(/[_\s]+(상|하)(?=$|[_\s])/g, ' ')
      .replace(/[_\s]+/g, ' ')
      .trim()
      .replace(/선$/, '') || fileRoute;
  return { route: route.replace(/\s+/g, ''), holiday, direction: dir };
}

export function parseDiagramGrid(
  grid: SheetGrid,
  key: SheetKey,
  ref: string,
  into: RawPiece[],
  w: Map<string, string[]>,
): void {
  const rows = (grid as unknown as { rows: unknown[][] }).rows;
  const head = (label: string) => rows.findIndex((r, i) => i < 8 && cellText(r?.[0]) === label);
  const rNo = head('열차번호');
  if (rNo < 0) {
    warn(w, '열차번호 행이 없는 시트', ref);
    return;
  }
  const rFrom = head('시발역');
  const rTo = head('종착역');
  const itx = /ITX/.test(key.route);
  const nos = rows[rNo] ?? [];
  const made: { piece: RawPiece; passed: string[] }[] = [];
  const stoppable = new Set<string>();
  for (let c = 1; c < nos.length; c++) {
    let no = cellText(nos[c]);
    if (!no) continue;
    if (!/^[A-Za-z]?\d{1,5}$/.test(no)) {
      warn(w, '열차번호가 아님', `${ref} ${c + 1}열 "${no}"`);
      continue;
    }
    if (itx) no = no.replace(/^[A-Za-z]/, '');
    const stops: RawStop[] = [];
    for (let r = rNo + 1; r < rows.length; r++) {
      const name = cellText(rows[r]?.[0]);
      if (!name) continue;
      // 이름 줄 = 도착, 바로 다음 줄(이름 없음) = 출발
      const next = rows[r + 1];
      const hasDepRow = next !== undefined && !cellText(next?.[0]);
      const arr = diagramTime(rows[r]?.[c]);
      const dep = hasDepRow ? diagramTime(next?.[c]) : null;
      if (arr === null && dep === null) continue;
      stops.push({ name, arr, dep });
    }
    if (stops.length < 2) continue;
    // 통과 = 도착 없이 출발(통과 시각)만 — 시발 정거장은 뺀다
    const passed: string[] = [];
    stops.forEach((s, i) => {
      if (i > 0 && s.arr === null && s.dep !== null) {
        s.pass = true;
        s.arr = s.dep;
        passed.push(s.name);
      } else stoppable.add(s.name);
    });
    const piece: RawPiece = {
      train_no: no,
      days_raw: key.holiday ? '휴일' : '평일',
      days: key.holiday ? WEEKEND : WEEKDAY,
      route_code: key.route,
      route_label: key.route,
      direction: key.direction,
      run_type: 'local',
      class_raw: itx ? 'ITX-청춘' : null,
      operator_id: itx ? 'op-korail' : null,
      origin_raw: rFrom >= 0 ? cellText(rows[rFrom]?.[c]) || null : null,
      dest_raw: rTo >= 0 ? cellText(rows[rTo]?.[c]) || null : null,
      notes: [],
      source_ref: `${ref} ${no}`,
      stops,
    };
    made.push({ piece, passed });
  }
  // 급행 = 급행 시트이거나, 이 시트의 다른 열차가 서는 정거장을 지나가는 열차(운전 정거장·화물역 통과는 급행이 아니다)
  const expressSheet = /급행/.test(key.route);
  for (const { piece, passed } of made) {
    if (expressSheet || passed.some((n) => stoppable.has(n))) piece.run_type = 'express';
    into.push(piece);
  }
}

export async function parseKorailDiagramFiles(path: string): Promise<ParsedFile> {
  const warnings = new Map<string, string[]>();
  const pieces: RawPiece[] = [];
  const files = (statSync(path).isDirectory() ? readdirSync(path).map((f) => join(path, f)) : [path])
    .filter(
      (f) => KORAIL_DIAGRAM_FILE.test(basename(f).normalize('NFC')) && !SKIP_FILE.test(basename(f).normalize('NFC')),
    )
    .sort();
  if (!files.length) throw new Error(`korail_diagram: ${path} 에 코레일 광역전철 시간표 파일이 없음`);
  let asOf: string | null = null;
  const sheets: string[] = [];
  for (const f of files) {
    const name = basename(f).normalize('NFC');
    const m = KORAIL_DIAGRAM_FILE.exec(name)!;
    const date = `${m[1]!.slice(0, 4)}-${m[1]!.slice(4, 6)}-${m[1]!.slice(6, 8)}`;
    if (!asOf || date > asOf) asOf = date;
    const fileHoliday = /휴일/.test(m[2]!) ? true : /평일/.test(m[2]!) ? false : null;
    const fileRoute = m[2]!.replace(/_?(평일|휴일)/g, '').replace(/선$/, '');
    for (const g of await readXlsxGrids(f)) {
      const sheetName = (g as unknown as { name: string }).name;
      const key = sheetKeyOf(sheetName, fileRoute, fileHoliday);
      const ref = `${name} [${sheetName}]`;
      if (!key) {
        warn(warnings, '요일·방향을 알 수 없는 시트', ref);
        continue;
      }
      const before = pieces.length;
      parseDiagramGrid(g, key, ref, pieces, warnings);
      sheets.push(
        `${ref} → ${key.route} ${key.holiday ? '휴일' : '평일'} ${key.direction} 열차 ${pieces.length - before}`,
      );
    }
  }
  return { format: 'ops', pieces, data_as_of: asOf, meta: { files: files.map((f) => basename(f)), sheets }, warnings };
}
