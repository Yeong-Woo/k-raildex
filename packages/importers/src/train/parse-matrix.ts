/**
 * 코레일 KTX·일반열차 시간표(xlsx, 노선축 시트) 해석 — 행렬 모양 두 가지.
 * - KTX(열차 = 행): 머리글 행에 "열차번호 · 편성 · 정거장들 … · 비고", 같은 행 오른쪽에 반대 방향 표가 하나 더.
 *   위쪽 제목("경부선 하행 (From Seoul to Busan)")으로 방향, 머리글 아래 한자·영문 행은 건너뛴다.
 * - 일반열차(열차 = 열): A열(또는 표의 이름 열)에 시발역(이름·한자·영문·시각) · 열차종별 · 열차번호 · 정거장 행들 ·
 *   "비 고"(운행 요일) · 종착역. 표가 세로로 이어지고(하행·상행), 시트에 따라 오른쪽에 표가 하나 더 있다.
 * 공통: 시각 칸 `00:00:00` = 정차하지 않음(행을 만들지 않는다, ST-18). 글자 칸("충북선 경유")은 정차 아님 + 열차 메모.
 * 칸 하나에 시각 하나 — 출발 시각으로 두고 마지막 정차역만 도착 시각. "홍성(도착)"·"홍성(출발)" 행은 도착·출발.
 */
import ExcelJS from 'exceljs';
import {
  cellText,
  cellTime,
  timetableDays,
  trainNoOf,
  warn,
  type ParsedFile,
  type RawPiece,
  type RawStop,
} from './model';

export interface SheetGrid {
  name: string;
  /** rows[r][c] — 0부터(엑셀 r+1행 c+1열) */
  rows: unknown[][];
}

/** xlsx → 시트 격자(작은 파일용, 메모리에 모두 읽음) */
export async function readXlsxGrids(path: string): Promise<SheetGrid[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  return wb.worksheets.map((ws) => {
    const rows: unknown[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const vals = (row.values as unknown[]).slice(1);
      rows[n - 1] = vals.map((v, i) => {
        // 병합 칸은 첫 칸 값을 쓴다
        const cell = row.getCell(i + 1);
        return cell.isMerged ? cell.master.value : v;
      });
    });
    for (let i = 0; i < rows.length; i++) rows[i] ??= [];
    return { name: ws.name, rows };
  });
}

export const colLetter = (c: number): string => {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

const at = (g: SheetGrid, r: number, c: number): unknown => g.rows[r]?.[c];
const textAt = (g: SheetGrid, r: number, c: number): string => cellText(at(g, r, c));

function directionOfTitle(t: string): 'up' | 'down' | null {
  if (/하행/.test(t)) return 'down';
  if (/상행/.test(t)) return 'up';
  return null;
}

/** 시각 칸 → 정차(시각) · 메모(글자) · 없음 */
type Cell = { kind: 'time'; sec: number } | { kind: 'note'; text: string } | null;
function timeCell(v: unknown): Cell {
  const t = cellTime(v);
  if (!t) return null;
  if ('sec' in t) return t.sec === 0 ? null : { kind: 'time', sec: t.sec };
  const s = t.text.replace(/\s+/g, ' ').trim();
  return s && s !== '-' ? { kind: 'note', text: s } : null;
}

/** 비고 칸 → 요일 원문(00:00:00·빈칸 = '') */
function daysCell(v: unknown): string {
  const t = cellTime(v);
  if (t && 'sec' in t) return '';
  return cellText(v);
}

/** 비고가 요일 표기가 아니면("중앙선 경유") 메모로 옮기고 요일 원문은 빈칸(매일) */
function daysOrNote(raw: string, notes: string[], warnings: Map<string, string[]>, sheet: string, no: string): string {
  if (timetableDays(raw)) return raw;
  if (!notes.includes(raw)) notes.push(raw);
  warn(warnings, '비고가 운행 요일이 아님 — 메모로 옮기고 매일로 봄', `${sheet} ${no} "${raw}"`);
  return '';
}

/** 칸 하나 시각을 출발로, 마지막 정차역은 도착으로 */
function singleTimes(stops: { name: string; sec: number; kind: 'arr' | 'dep' | 'plain' }[]): RawStop[] {
  const out: RawStop[] = [];
  for (const s of stops) {
    const prev = out[out.length - 1] as (RawStop & { _base?: string; _arrOnly?: boolean }) | undefined;
    const base = s.name.replace(/\((출발|도착)\)$/, '').trim();
    // "홍성(도착)" 바로 뒤 "홍성(출발)" → 한 정차
    if (prev && s.kind === 'dep' && prev._arrOnly && prev._base === base) {
      prev.dep = s.sec;
      prev.name = base;
      prev._arrOnly = false;
      continue;
    }
    const st: RawStop & { _base?: string; _arrOnly?: boolean } = {
      name: s.name,
      arr: s.kind === 'arr' ? s.sec : null,
      dep: s.kind === 'arr' ? null : s.sec,
      _base: base,
      _arrOnly: s.kind === 'arr',
    };
    out.push(st);
  }
  const last = out[out.length - 1];
  if (out.length > 1 && last && last.arr === null && last.dep !== null) {
    last.arr = last.dep;
    last.dep = null;
  }
  return out.map(({ name, arr, dep }) => ({ name, arr, dep }));
}

// ---------------------------------------------------------------- KTX

export function parseKtxGrids(grids: SheetGrid[]): ParsedFile {
  const pieces: RawPiece[] = [];
  const warnings = new Map<string, string[]>();
  const tables: string[] = [];
  for (const g of grids) {
    for (let r = 0; r < g.rows.length; r++) {
      const row = g.rows[r] ?? [];
      for (let c = 0; c < row.length; c++) {
        // 병합 칸(머리글이 여러 행에 걸침)은 첫 행만
        if (textAt(g, r, c) !== '열차번호' || textAt(g, r - 1, c) === '열차번호') continue;
        const hasStock = textAt(g, r, c + 1) === '편성';
        const first = c + (hasStock ? 2 : 1);
        let end = first;
        while (end < row.length && !/^비고/.test(textAt(g, r, end).replace(/\s+/g, ''))) end++;
        const stations: { col: number; name: string }[] = [];
        for (let j = first; j < end; j++) {
          const n = textAt(g, r, j);
          if (n) stations.push({ col: j, name: n });
        }
        let title = '';
        for (let rr = r - 1; rr >= 0 && !title; rr--)
          for (let j = Math.max(0, c - 1); j <= end && !title; j++) {
            const t = textAt(g, rr, j);
            if (directionOfTitle(t)) title = t;
          }
        const direction = directionOfTitle(title);
        if (!direction) warn(warnings, '표 제목에 상행·하행이 없음', `${g.name}!${colLetter(c)}${r + 1}`);
        tables.push(`${g.name} ${title || '(제목 없음)'} — 정거장 ${stations.length}`);
        for (let rr = r + 1; rr < g.rows.length; rr++) {
          if (textAt(g, rr, c) === '열차번호' && textAt(g, rr - 1, c) !== '열차번호') break;
          const no = trainNoOf(at(g, rr, c));
          if (!no) continue;
          const notes: string[] = [];
          const raw: { name: string; sec: number; kind: 'plain' }[] = [];
          for (const s of stations) {
            const v = timeCell(at(g, rr, s.col));
            if (!v) continue;
            if (v.kind === 'note') {
              if (!notes.includes(v.text)) notes.push(v.text);
            } else raw.push({ name: s.name, sec: v.sec, kind: 'plain' });
          }
          if (!raw.length) {
            warn(warnings, '정차 시각이 없는 열차', `${g.name}!${colLetter(c)}${rr + 1} ${no}`);
            continue;
          }
          const days = daysOrNote(end < row.length ? daysCell(at(g, rr, end)) : '', notes, warnings, g.name, no);
          pieces.push({
            train_no: no,
            days_raw: days,
            route_code: g.name,
            route_label: title || null,
            direction,
            run_type: 'local',
            stock_raw: hasStock ? textAt(g, rr, c + 1) || null : null,
            origin_raw: null,
            dest_raw: null,
            notes,
            source_ref: `${g.name}!${colLetter(c)}${rr + 1}`,
            stops: singleTimes(raw),
          });
        }
      }
    }
  }
  return { format: 'ktx', pieces, data_as_of: null, meta: { sheets: grids.map((g) => g.name), tables }, warnings };
}

// ---------------------------------------------------------------- 일반열차

const isDaysLabel = (t: string) => /^비\s*고$/.test(t);

export function parseIntercityGrids(grids: SheetGrid[], opts: { skipSheets?: string[] } = {}): ParsedFile {
  const skip = new Set(opts.skipSheets ?? ['보는방법']);
  const pieces: RawPiece[] = [];
  const warnings = new Map<string, string[]>();
  const tables: string[] = [];
  for (const g of grids) {
    if (skip.has(g.name)) continue;
    for (let r = 0; r < g.rows.length; r++) {
      const row = g.rows[r] ?? [];
      const labelCols = row
        .map((_, c) => c)
        .filter((c) => textAt(g, r, c) === '열차번호' && textAt(g, r - 1, c) !== '열차번호');
      for (const [k, c] of labelCols.entries()) {
        const bound = labelCols[k + 1] ?? row.length;
        const trainCols: { col: number; no: string }[] = [];
        for (let j = c + 1; j < bound; j++) {
          const no = trainNoOf(at(g, r, j));
          if (no) trainCols.push({ col: j, no });
        }
        // 위쪽: 열차종별 · 시발역 · 제목
        let classRow = -1;
        let originRow = -1;
        let title = '';
        for (let rr = r - 1; rr >= 0; rr--) {
          const t = textAt(g, rr, c);
          if (t === '열차번호') break;
          if (t === '열차종별' && classRow < 0) classRow = rr;
          if (t.startsWith('시발역')) originRow = rr; // 위로 갈수록 첫 행(이름)
          if (directionOfTitle(t)) {
            title = t;
            break;
          }
        }
        const direction = directionOfTitle(title);
        if (!direction) warn(warnings, '표 제목에 상행·하행이 없음', `${g.name}!${colLetter(c)}${r + 1}`);
        // 아래쪽: 정거장 행 → 비 고 → 종착역
        const stationRows: { row: number; name: string }[] = [];
        let daysRow = -1;
        let destRow = -1;
        for (let rr = r + 1; rr < g.rows.length; rr++) {
          const t = textAt(g, rr, c);
          if (t === '열차번호' || t.startsWith('시발역')) break;
          if (isDaysLabel(t)) {
            daysRow = rr;
            continue;
          }
          if (t.startsWith('종착역')) {
            destRow = rr;
            break;
          }
          if (daysRow < 0 && t) stationRows.push({ row: rr, name: t });
        }
        tables.push(
          `${g.name} ${title || '(제목 없음)'} — 정거장 ${stationRows.length}, 열차 ${trainCols.length} (${colLetter(c)}${r + 1})`,
        );
        for (const tc of trainCols) {
          const notes: string[] = [];
          const raw: { name: string; sec: number; kind: 'arr' | 'dep' | 'plain' }[] = [];
          for (const s of stationRows) {
            const v = timeCell(at(g, s.row, tc.col));
            if (!v) continue;
            if (v.kind === 'note') {
              if (!notes.includes(v.text)) notes.push(v.text);
              continue;
            }
            const m = /\((출발|도착)\)$/.exec(s.name);
            raw.push({ name: s.name, sec: v.sec, kind: m ? (m[1] === '도착' ? 'arr' : 'dep') : 'plain' });
          }
          if (!raw.length) {
            warn(warnings, '정차 시각이 없는 열차', `${g.name}!${colLetter(tc.col)}${r + 1} ${tc.no}`);
            continue;
          }
          // 표의 정거장 줄은 지리 순서라 가지 선(광주선 극락강·광주)에서는 운행 순서와 다르다 — 시각이 조금 되돌아가면 시각 순으로
          // (12시간 이상 되돌아가는 것은 자정 넘김이라 건드리지 않는다)
          const drops = raw
            .slice(1)
            .map((x, i) => raw[i]!.sec - x.sec)
            .filter((d) => d > 0);
          if (drops.length && drops.every((d) => d < 12 * 3600)) {
            raw.sort((a, b) => a.sec - b.sec);
            warn(warnings, '정거장 줄 순서와 운행 순서가 달라 시각 순으로 놓은 열차', `${g.name} ${tc.no}`);
          }
          const days = daysOrNote(daysRow >= 0 ? daysCell(at(g, daysRow, tc.col)) : '', notes, warnings, g.name, tc.no);
          pieces.push({
            train_no: tc.no,
            days_raw: days,
            route_code: g.name,
            route_label: title || null,
            direction,
            run_type: 'local',
            class_raw: classRow >= 0 ? textAt(g, classRow, tc.col) || null : null,
            origin_raw: originRow >= 0 ? textAt(g, originRow, tc.col) || null : null,
            dest_raw: destRow >= 0 ? textAt(g, destRow, tc.col) || null : null,
            notes,
            source_ref: `${g.name}!${colLetter(tc.col)}${r + 1}`,
            stops: singleTimes(raw),
          });
        }
      }
    }
  }
  return {
    format: 'intercity',
    pieces,
    data_as_of: null,
    meta: { sheets: grids.filter((g) => !skip.has(g.name)).map((g) => g.name), tables },
    warnings,
  };
}
