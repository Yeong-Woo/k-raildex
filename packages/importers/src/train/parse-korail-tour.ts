/**
 * 한국철도공사 관광열차 시각표 파일(xlsx, `YYYYMMDD_코레일_관광열차_시간표.xlsx`) 해석 — 2026-12-03.
 *
 * 한 시트에 열차별 작은 표가 가로·세로로 놓인다. 표 하나 =
 *   제목 줄(위쪽 어딘가): "동해산타열차(목~일)" · "정선아리랑열차(2·7일 장날, 토~일)" — 열차 이름(운행 요일)
 *   열차 줄: "#2502(강릉→영주)"
 *   머리 줄: 역명 · 도착 · 출발 (세 칸)
 *   정거장 줄들: 역명 칸이 비거나 다른 표의 제목·열차 줄이 나올 때까지
 * 같은 세 칸 아래에 다음 열차 표가 이어지기도 한다(제목은 위 표와 같다).
 *
 * - 운행 요일: 제목 괄호의 "목~일"(월요일을 넘겨 도는 "목~월" 포함) → 요일 비트. "2·7일 장날"처럼 날짜로 정하는 운행은 요일로 옮길 수 없어 메모로 남긴다.
 * - 노선 이름(route_code, 대응표 dataset_key korail_tourist_timetable): 제목에서 요일 괄호를 뺀 것("남도해양열차(경전선)").
 * - 통과 표시는 없다(표에 있는 정거장은 모두 정차).
 */
import { basename } from 'node:path';
import { cellText, warn, type ParsedFile, type RawPiece, type RawStop, type TripDays } from './model';
import { diagramTime } from './parse-korail-diagram';
import { readXlsxGrids, type SheetGrid } from './parse-matrix';

export const KORAIL_TOUR_FILE = /^(20\d{6})_코레일_관광열차_시간표\.xlsx$/;

const DAY_BIT: Record<string, number> = { 월: 1, 화: 2, 수: 4, 목: 8, 금: 16, 토: 32, 일: 64 };
const DAY_ORDER = ['월', '화', '수', '목', '금', '토', '일'];

/** "목~일" · "목~월" · "토·일" → 요일 비트(해석 못 하면 null) */
export function tourDays(text: string): number | null {
  const t = text.replace(/\s/g, '');
  const range = /^([월화수목금토일])~([월화수목금토일])$/.exec(t);
  if (range) {
    let i = DAY_ORDER.indexOf(range[1]!);
    const end = DAY_ORDER.indexOf(range[2]!);
    let bits = 0;
    for (let n = 0; n < 7; n++) {
      bits |= DAY_BIT[DAY_ORDER[i]!]!;
      if (i === end) break;
      i = (i + 1) % 7;
    }
    return bits;
  }
  if (/^[월화수목금토일]([·,][월화수목금토일])*$/.test(t)) return t.split(/[·,]/).reduce((b, d) => b | DAY_BIT[d]!, 0);
  return null;
}

/** 제목 "정선아리랑열차(2·7일 장날, 토~일)" → 이름·요일·요일로 옮기지 못한 조건 */
export function tourTitle(
  text: string,
): { name: string; days: number | null; extra: string[]; daysText: string } | null {
  const m = /^(.+열차(?:\([^()]*선\))?)\(([^()]+)\)$/.exec(text.replace(/\s+/g, ' ').trim());
  if (!m) return null;
  let days: number | null = null;
  const extra: string[] = [];
  for (const part of m[2]!.split(',').map((x) => x.trim())) {
    const b = tourDays(part);
    if (b === null) extra.push(part);
    else days = (days ?? 0) | b;
  }
  return { name: m[1]!.trim(), days, extra, daysText: m[2]!.trim() };
}

const TRAIN_CELL = /^#(\d{3,5})\s*\((.+)→(.+)\)$/;

export function parseTourGrid(g: SheetGrid, ref: string, into: RawPiece[], warnings: Map<string, string[]>): void {
  const rows = g.rows as unknown[][];
  const at = (r: number, c: number): string => cellText(rows[r]?.[c]);
  const seen = new Set<string>();
  for (let r = 0; r < rows.length; r++) {
    const width = rows[r]?.length ?? 0;
    for (let c = 0; c < width; c++) {
      const m = TRAIN_CELL.exec(at(r, c));
      // 합친 칸은 같은 글자가 세 칸에 되풀이된다 — 머리 줄의 "역명" 칸 위의 것만 쓴다
      if (!m || at(r + 1, c) !== '역명') continue;
      const no = m[1]!;
      if (seen.has(no)) continue;
      seen.add(no);
      let title: ReturnType<typeof tourTitle> = null;
      for (let u = r - 1; u >= 0 && !title; u--) title = tourTitle(at(u, c));
      if (!title) {
        warn(warnings, '제목(열차 이름·요일)을 찾지 못한 표', `${ref} #${no}`);
        continue;
      }
      const stops: RawStop[] = [];
      for (let k = r + 2; k < rows.length; k++) {
        const name = at(k, c);
        if (!name || TRAIN_CELL.test(name) || tourTitle(name) || name === '역명') break;
        const arr = diagramTime(rows[k]?.[c + 1]);
        const dep = diagramTime(rows[k]?.[c + 2]);
        if (arr === null && dep === null) break;
        stops.push({ name, arr, dep });
      }
      if (stops.length < 2) {
        warn(warnings, '정거장이 2곳 미만인 표', `${ref} #${no}`);
        continue;
      }
      if (title.days === null) warn(warnings, '요일을 읽지 못한 제목', `${ref} #${no} "${title.daysText}"`);
      const days: TripDays = { days: title.days ?? 0, special_days: [] };
      into.push({
        train_no: no,
        days_raw: title.daysText,
        days,
        route_code: title.name,
        route_label: title.name,
        direction: null,
        run_type: 'local', // KTX·일반열차 판과 같게(등급으로 구분하는 열차라 운행유형은 쓰지 않는다)
        class_raw: null,
        operator_id: null,
        origin_raw: m[2]!.replace(/→.*$/, '').trim() || null,
        dest_raw: m[3]!.replace(/^.*→/, '').trim() || null,
        notes: [`${title.name}(${title.daysText})`, ...title.extra.map((x) => `요일 밖 운행: ${x}`)],
        source_ref: `${ref} #${no}`,
        stops,
      });
    }
  }
}

export async function parseKorailTourFile(path: string): Promise<ParsedFile> {
  const name = basename(path).normalize('NFC');
  const m = KORAIL_TOUR_FILE.exec(name);
  if (!m) throw new Error(`korail_tour: 파일 이름이 "YYYYMMDD_코레일_관광열차_시간표.xlsx" 가 아님 — ${name}`);
  const warnings = new Map<string, string[]>();
  const pieces: RawPiece[] = [];
  const sheets: string[] = [];
  for (const g of await readXlsxGrids(path)) {
    const before = pieces.length;
    parseTourGrid(g, `${name} [${g.name}]`, pieces, warnings);
    sheets.push(`${g.name} → 열차 ${pieces.length - before}`);
  }
  return {
    format: 'ops',
    pieces,
    data_as_of: `${m[1]!.slice(0, 4)}-${m[1]!.slice(4, 6)}-${m[1]!.slice(6, 8)}`,
    meta: { files: [name], sheets },
    warnings,
  };
}
