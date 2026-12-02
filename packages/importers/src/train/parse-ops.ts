/**
 * 운행정보 표(행 = 열차 × 정거장) 해석 — 한국철도공사 도시광역철도 운행정보 · 전국 표준데이터 운행정보(전 기관).
 * 열: 열차번호 · 노선번호 · 노선명 · 운행구간기점명 · 운행구간종점명 · 운행유형(일반·급행·직통) · 요일구분 ·
 *     운행구간정거장 · 정거장도착시각 · 정거장출발시각(표준데이터는 "정가장출발시각" 오타) · 데이터기준일자.
 * - 머리글 행은 "열차번호" 칸이 있는 첫 행(코레일 파일은 앞에 "※ 필수입력항목" 행).
 * - 운행 키 = (열차번호, 요일구분, 노선번호). 행 순서 = 정차 순서.
 * - 표준데이터 일부 기관은 열차 1편이 1행 — 정거장·시각이 '+'(또는 ',')로 이어지고 항목 앞 순번("002-05:31")으로 맞춘다.
 * - 빈 칸 = 시각 없음. `00:00:00` 은 이 자료에서는 실제 자정 시각(자정 넘김 규칙으로 편다).
 */
import ExcelJS from 'exceljs';
import { toDate } from '../timetable/kric-xlsx';
import { cellText, cellTime, warn, type ParsedFile, type RawPiece, type RawStop, type TripRunType } from './model';

const RUN_TYPES: Record<string, TripRunType> = { 일반: 'local', 급행: 'express', 직통: 'through' };

const timeOf = (v: unknown): number | null => {
  const t = cellTime(v);
  return t && 'sec' in t ? t.sec : null;
};

/** "002-05:31" → [2, "05:31"], "칠곡경대병원" → [null, …]. 앞 순번·역번호("D12-")를 뗀다 */
function splitItem(s: string): [number | null, string] {
  const m = /^([A-Za-z]{0,3})(\d{2,4})-(.*)$/.exec(s.trim());
  if (!m) return [null, s.trim()];
  return [m[1] ? null : Number(m[2]), m[3]!.trim()];
}

/** 행 단위 해석기(시험은 이 클래스로 — xlsx 읽기와 분리) */
export class OpsRowParser {
  private header: string[] = [];
  headerRow = 0;
  rows = 0;
  dataAsOf = '';
  readonly warnings = new Map<string, string[]>();
  private trips = new Map<string, RawPiece>();
  /** 중간 정거장의 도착 = 출발을 통과로 본다(코레일 운행정보만 — 다른 기관 자료는 시각 하나만 주는 곳이 있다) */
  passByEqualTimes = false;

  push(rowNumber: number, vals: unknown[], sheet = ''): void {
    if (!this.header.length) {
      const texts = vals.map(cellText);
      if (texts.includes('열차번호')) {
        this.header = texts.map((h) => h.replace(/\s+/g, ''));
        this.headerRow = rowNumber;
      }
      return;
    }
    const o: Record<string, unknown> = {};
    this.header.forEach((h, i) => {
      if (h && !(h in o)) o[h] = vals[i];
    });
    const no = cellText(o['열차번호']);
    const lineNo = cellText(o['노선번호']);
    if (!no || !lineNo) return;
    this.rows++;
    const day = cellText(o['요일구분']);
    const asOf = o['데이터기준일자'] != null ? toDate(o['데이터기준일자']) : '';
    if (asOf > this.dataAsOf) this.dataAsOf = asOf;
    const key = `${no}|${day}|${lineNo}`;
    let T = this.trips.get(key);
    if (!T) {
      const kind = cellText(o['운행유형']) || '일반';
      const runType = RUN_TYPES[kind];
      if (!runType) warn(this.warnings, '운행유형을 해석할 수 없음(일반으로 봄)', `${lineNo} ${no} "${kind}"`);
      const strip = (s: string) => splitItem(s)[1];
      this.trips.set(
        key,
        (T = {
          train_no: no,
          days_raw: day,
          route_code: lineNo,
          route_label: cellText(o['노선명']) || null,
          direction: null,
          run_type: runType ?? 'local',
          origin_raw: strip(cellText(o['운행구간기점명'])) || null,
          dest_raw: strip(cellText(o['운행구간종점명'])) || null,
          notes: [],
          source_ref: `${sheet ? `${sheet}!` : ''}${rowNumber}행 ${lineNo} ${no} ${day}`,
          stops: [],
          data_as_of: asOf || null,
        }),
      );
    }
    const stRaw = cellText(o['운행구간정거장']);
    const arrRaw = o['정거장도착시각'];
    const depRaw = o['정거장출발시각'] ?? o['정가장출발시각'];
    const sep = stRaw.includes('+') ? '+' : stRaw.includes(',') ? ',' : undefined;
    if (!sep) {
      T.stops.push({ name: splitItem(stRaw)[1], arr: timeOf(arrRaw), dep: timeOf(depRaw) });
      return;
    }
    // 1행 = 열차 1편: 순번으로 맞춘다(도착 목록은 2번부터, 출발 목록은 끝 역이 빠지는 식)
    const names = stRaw.split(sep).map(splitItem);
    const listOf = (v: unknown) => {
      const m = new Map<number, number | null>();
      const arr: (number | null)[] = [];
      for (const it of cellText(v).split(sep)) {
        if (!it.trim()) continue;
        const [idx, t] = splitItem(it);
        const sec = timeOf(t);
        if (idx !== null) m.set(idx, sec);
        arr.push(sec);
      }
      return { m, arr };
    };
    const arrs = listOf(arrRaw);
    const deps = listOf(depRaw);
    names.forEach(([idx, name], i) => {
      const pick = (l: ReturnType<typeof listOf>) =>
        idx !== null && l.m.size ? (l.m.get(idx) ?? null) : (l.arr[i] ?? null);
      T.stops.push({ name, arr: pick(arrs), dep: pick(deps) });
    });
  }

  finish(minRows = 5): { pieces: RawPiece[]; skipped: Record<string, number> } {
    // 노선번호의 행이 너무 적으면(김포골드라인 L41G2~ 처럼 셀 깨짐) 건너뛴다(kric-xlsx 와 같은 규칙)
    const rowsOf = new Map<string, number>();
    for (const t of this.trips.values()) rowsOf.set(t.route_code, (rowsOf.get(t.route_code) ?? 0) + t.stops.length);
    const skipped: Record<string, number> = {};
    const pieces: RawPiece[] = [];
    for (const t of this.trips.values()) {
      const n = rowsOf.get(t.route_code) ?? 0;
      if (n < minRows) {
        skipped[t.route_code] = n;
        continue;
      }
      t.stops = t.stops.filter((s: RawStop) => s.arr !== null || s.dep !== null);
      // 중간 정거장에서 도착 = 출발이면 통과(2026-12-02 확인 — 급행의 구일·오류동, 운전 정거장 고모·가천·마전이 그렇게 실린다)
      if (this.passByEqualTimes)
        t.stops.forEach((s: RawStop, i: number) => {
          if (i > 0 && i < t.stops.length - 1 && s.arr !== null && s.arr === s.dep) s.pass = true;
        });
      if (t.stops.length) pieces.push(t);
    }
    return { pieces, skipped };
  }
}

/** 첫 시트 행을 차례로 넘긴다. 스트리밍 읽기는 부하가 클 때 워크시트 항목을 통합 문서 정보보다 먼저 처리해
 * exceljs 가 `sheets` 오류를 낼 수 있다 — 그러면 일반 읽기로 다시 읽는다(작은 파일·시험 병렬 실행) */
async function eachFirstSheetRow(path: string, onRow: (n: number, cells: unknown[]) => void): Promise<string> {
  try {
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(path, {
      entries: 'emit',
      sharedStrings: 'cache',
      worksheets: 'emit',
    });
    const rows: [number, unknown[]][] = [];
    let sheet = '';
    for await (const ws of reader) {
      if (sheet) break; // 첫 시트만
      sheet = (ws as unknown as { name?: string }).name ?? 'sheet1';
      for await (const row of ws as AsyncIterable<ExcelJS.Row>)
        rows.push([row.number, (row.values as unknown[]).slice(1)]);
    }
    for (const [n, cells] of rows) onRow(n, cells);
    return sheet;
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path);
    const ws = wb.worksheets[0];
    if (!ws) return '';
    ws.eachRow({ includeEmpty: false }, (row) => onRow(row.number, (row.values as unknown[]).slice(1)));
    return ws.name;
  }
}

/** 운행정보 xlsx(첫 시트) → 조각 */
export async function parseOpsXlsx(path: string, opts: { passByEqualTimes?: boolean } = {}): Promise<ParsedFile> {
  const p = new OpsRowParser();
  p.passByEqualTimes = opts.passByEqualTimes === true;
  const sheet = await eachFirstSheetRow(path, (n, cells) => p.push(n, cells));
  const { pieces, skipped } = p.finish();
  for (const [k, n] of Object.entries(skipped)) warn(p.warnings, '행이 적어 건너뛴 노선번호(셀 깨짐)', `${k} (${n}행)`);
  return {
    format: 'ops',
    pieces,
    data_as_of: p.dataAsOf || null,
    meta: { sheet, header_row: p.headerRow, rows: p.rows },
    warnings: p.warnings,
  };
}
