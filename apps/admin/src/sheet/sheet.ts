/**
 * 엑셀식 표(SheetGrid)의 순수 계산(docs/design/plan-program-page.md 5b절): 정렬·거르기·복사(TSV)·붙여 넣기 해석·내려받기 요청.
 * 화면 부품과 떼어 단위 시험한다(sheet.test.ts).
 */
import { codes, type AdminSheetExport, type CodeDomain } from '@k-raildex/contracts';

export type CellValue = string | number | null;

export interface SheetOption {
  value: string;
  label: string;
}

/** 칸 정의의 계산에 쓰는 부분(화면 그리기는 SheetGrid 의 SheetColumn) */
export interface SheetColumnBase<R> {
  key: string;
  label: string;
  /** 정렬·내려받기 형식. 기본 text */
  kind?: 'text' | 'number';
  /** 코드 칸: 값 → 표시 이름. 거르기는 목록으로 */
  options?: readonly SheetOption[];
  /** 칸 값(정렬·거르기·복사·내려받기) */
  value: (row: R) => CellValue;
}

export type SortState = { key: string; dir: 'asc' | 'desc' } | null;

/** 거르기 목록에서 "빈 칸" */
export const EMPTY_FILTER = '__empty__';

/** 코드 표 → 표의 목록 선택지 */
export function codeOptions(domain: CodeDomain): SheetOption[] {
  const t = codes[domain] as { values: readonly string[]; labels: Record<string, { ko: string }> };
  return t.values.map((v) => ({ value: v, label: t.labels[v]?.ko ?? v }));
}

/** 화면·복사·내려받기에 쓰는 글자 */
export function displayText(col: Pick<SheetColumnBase<unknown>, 'options'>, v: CellValue): string {
  if (v == null) return '';
  if (col.options) {
    const o = col.options.find((x) => x.value === String(v));
    if (o) return o.label;
  }
  return String(v);
}

const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });

/** 두 칸 값 비교(빈 칸은 방향과 상관없이 맨 뒤 — 호출하는 쪽이 처리). 코드 칸은 선택지 순서 */
export function compareCells(col: SheetColumnBase<never>, a: CellValue, b: CellValue): number {
  if (col.options) {
    const ia = col.options.findIndex((o) => o.value === String(a));
    const ib = col.options.findIndex((o) => o.value === String(b));
    if (ia !== -1 || ib !== -1) return (ia === -1 ? 1e9 : ia) - (ib === -1 ? 1e9 : ib);
  }
  if (col.kind === 'number' || (typeof a === 'number' && typeof b === 'number')) {
    const na = typeof a === 'number' ? a : Number(a);
    const nb = typeof b === 'number' ? b : Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  }
  return collator.compare(String(a), String(b));
}

const isBlank = (v: CellValue) => v == null || v === '';

/** 정렬(안정 — 같으면 원래 순서). sort 가 없으면 그대로 */
export function sortRows<R>(rows: readonly R[], cols: readonly SheetColumnBase<R>[], sort: SortState): R[] {
  if (!sort) return [...rows];
  const col = cols.find((c) => c.key === sort.key);
  if (!col) return [...rows];
  const sign = sort.dir === 'asc' ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i, v: col.value(r) }))
    .sort((x, y) => {
      const bx = isBlank(x.v);
      const by = isBlank(y.v);
      if (bx || by) return bx === by ? x.i - y.i : bx ? 1 : -1;
      return sign * compareCells(col as SheetColumnBase<never>, x.v, y.v) || x.i - y.i;
    })
    .map((x) => x.r);
}

/** 거르기: 목록 칸 = 값 같음(EMPTY_FILTER = 빈 칸), 글자 칸 = 표시 글자에 포함(대소문자 무시, 빈칸으로 나눈 낱말 모두) */
export function filterRows<R>(
  rows: readonly R[],
  cols: readonly SheetColumnBase<R>[],
  filters: Readonly<Record<string, string>>,
): R[] {
  const active = cols
    .map((c) => ({ c, f: filters[c.key] ?? '' }))
    .filter((x) => x.f.trim() !== '')
    .map(({ c, f }) => ({ c, f, words: f.toLowerCase().split(/\s+/).filter(Boolean) }));
  if (!active.length) return [...rows];
  return rows.filter((r) =>
    active.every(({ c, f, words }) => {
      const v = c.value(r);
      if (c.options) return f === EMPTY_FILTER ? isBlank(v) : String(v ?? '') === f;
      if (f === EMPTY_FILTER) return isBlank(v);
      const text = displayText(c, v).toLowerCase();
      return words.every((w) => text.includes(w));
    }),
  );
}

/** 탭 구분 글자(엑셀 붙여 넣기). 탭·줄바꿈·따옴표가 든 칸은 따옴표로 감싼다 */
export function toTsv(matrix: readonly (readonly string[])[]): string {
  return matrix
    .map((row) => row.map((s) => (/[\t\r\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)).join('\t'))
    .join('\n');
}

/** 붙여 넣은 탭 구분 글자 → 칸 배열(엑셀이 감싼 따옴표·칸 안 줄바꿈 처리) */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const s = text.replace(/\r\n?/g, '\n');
  while (i < s.length) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === '\t') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
    i++;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * 입력 글자 → 칸 값. 빈 글자 = null. 숫자 칸은 숫자(쉼표 허용)가 아니면 undefined(받지 않음).
 * 목록 칸은 값 또는 표시 이름이 맞아야 한다(numeric = 값이 숫자 — 추진방향 번호).
 */
export function parseInput(
  edit: { type: 'text' | 'number' | 'select'; options?: readonly SheetOption[]; numeric?: boolean },
  raw: string,
): CellValue | undefined {
  const s = raw.trim();
  if (s === '') return null;
  if (edit.type === 'number') {
    const n = Number(s.replace(/,/g, ''));
    return Number.isFinite(n) ? n : undefined;
  }
  if (edit.type === 'select') {
    const o = edit.options?.find((x) => x.value === s || x.label === s);
    if (!o) return undefined;
    return edit.numeric ? Number(o.value) : o.value;
  }
  return s;
}

/** 오늘(한국 시간) YYYYMMDD — 내려받기 파일 이름 */
export function ymd(d: Date = new Date()): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '');
}

/** 화면 칸 너비(px) → 엑셀 칸 너비(글자 수) */
export const excelWidth = (px: number) => Math.max(4, Math.min(80, Math.round(px / 8)));

/** 내려받기 요청: 보이는 칸·행 그대로. 코드 칸은 표시 이름, 숫자 칸은 숫자 */
export function buildExport<R>(p: {
  format: 'xlsx' | 'csv';
  filename: string;
  sheetName: string;
  columns: readonly (SheetColumnBase<R> & { width?: number })[];
  rows: readonly R[];
  sources?: readonly { label: string; value: string }[];
}): AdminSheetExport {
  return {
    format: p.format,
    filename: p.filename,
    sheet_name: p.sheetName.slice(0, 31),
    columns: p.columns.map((c) => ({
      key: c.key,
      label: c.label,
      kind: c.kind ?? 'text',
      ...(c.width ? { width: excelWidth(c.width) } : {}),
    })),
    rows: p.rows.map((r) => {
      const o: Record<string, CellValue> = {};
      for (const c of p.columns) {
        const v = c.value(r);
        if (c.kind === 'number') {
          const n = typeof v === 'number' ? v : v == null || v === '' ? null : Number(v);
          o[c.key] = n != null && Number.isFinite(n) ? n : v == null || v === '' ? null : String(v);
        } else o[c.key] = v == null || v === '' ? null : displayText(c, v);
      }
      return o;
    }),
    sources: [...(p.sources ?? [])],
  };
}

/** 고친 값(행 key → 칸 key → 값)에서 원래 값과 같은 것은 지운다 */
export function setEdit(
  edits: Readonly<Record<string, Readonly<Record<string, CellValue>>>>,
  rowKey: string,
  colKey: string,
  value: CellValue,
  original: CellValue,
): Record<string, Record<string, CellValue>> {
  const next: Record<string, Record<string, CellValue>> = { ...edits };
  const row = { ...(next[rowKey] ?? {}) };
  const same =
    (value ?? null) === (original ?? null) || (value != null && original != null && String(value) === String(original));
  if (same) delete row[colKey];
  else row[colKey] = value;
  if (Object.keys(row).length) next[rowKey] = row;
  else delete next[rowKey];
  return next;
}

/** 선택 범위(양 끝 포함) */
export function rangeOf(a: { r: number; c: number }, b: { r: number; c: number }) {
  return { r0: Math.min(a.r, b.r), r1: Math.max(a.r, b.r), c0: Math.min(a.c, b.c), c1: Math.max(a.c, b.c) };
}

/** 변경 묶음 update op(관리 API POST /v1/admin/changesets — 도메인 적용기가 검증) */
export interface UpdateOp {
  op: 'update';
  entity_type: string;
  id: string;
  data: Record<string, CellValue>;
  expected_version: number;
}

/** 고친 값 → 행마다 update op 하나(빈 글자는 null). 행이 없어진 것은 건너뛴다 */
export function editOps(
  entityType: string,
  rows: readonly { id: string; version: number }[],
  edits: Readonly<Record<string, Readonly<Record<string, CellValue>>>>,
): UpdateOp[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ops: UpdateOp[] = [];
  for (const [id, e] of Object.entries(edits)) {
    const row = byId.get(id);
    if (!row || !Object.keys(e).length) continue;
    const data: Record<string, CellValue> = {};
    for (const [k, v] of Object.entries(e)) data[k] = typeof v === 'string' && v.trim() === '' ? null : v;
    ops.push({ op: 'update', entity_type: entityType, id, data, expected_version: row.version });
  }
  return ops;
}
