import { describe, expect, it } from 'vitest';
import { adminSheetExportSchema } from '@k-raildex/contracts';
import { dispositionName } from './download';
import { itemGroup, itemName, lineageLine } from './plan-items';
import {
  buildExport,
  codeOptions,
  editOps,
  EMPTY_FILTER,
  filterRows,
  parseInput,
  parseTsv,
  rangeOf,
  setEdit,
  sortRows,
  toTsv,
  ymd,
  type SheetColumnBase,
} from './sheet';

interface R {
  id: string;
  name: string | null;
  km: number | null;
  cls: string;
}
const rows: R[] = [
  { id: 'a', name: '서울~부산', km: 400, cls: 'new' },
  { id: 'b', name: '대전~세종', km: 20, cls: 'review' },
  { id: 'c', name: null, km: null, cls: 'carried' },
  { id: 'd', name: '광주~나주', km: 20, cls: 'new' },
];
const CLASS = codeOptions('planRefClass');
const cols: SheetColumnBase<R>[] = [
  { key: 'id', label: 'id', value: (r) => r.id },
  { key: 'name', label: '이름', value: (r) => r.name },
  { key: 'km', label: '연장', kind: 'number', value: (r) => r.km },
  { key: 'cls', label: '분류', options: CLASS, value: (r) => r.cls },
];
const ids = (rs: R[]) => rs.map((r) => r.id).join('');

describe('sortRows', () => {
  it('sorts numbers, keeps blanks last in both directions and is stable', () => {
    expect(ids(sortRows(rows, cols, { key: 'km', dir: 'asc' }))).toBe('bdac');
    expect(ids(sortRows(rows, cols, { key: 'km', dir: 'desc' }))).toBe('abdc');
    expect(ids(sortRows(rows, cols, null))).toBe('abcd');
  });
  it('sorts code columns by option order', () => {
    // new · carried · continued · review
    expect(ids(sortRows(rows, cols, { key: 'cls', dir: 'asc' }))).toBe('adcb');
  });
  it('sorts Korean text', () => {
    expect(ids(sortRows(rows, cols, { key: 'name', dir: 'asc' }))).toBe('dbac');
  });
});

describe('filterRows', () => {
  it('text filter = all words contained, case-insensitive', () => {
    expect(ids(filterRows(rows, cols, { name: '~부산' }))).toBe('a');
    expect(ids(filterRows(rows, cols, { name: '서울 부산' }))).toBe('a');
    expect(ids(filterRows(rows, cols, { id: 'A' }))).toBe('a');
  });
  it('code filter = exact value, EMPTY_FILTER = blank', () => {
    expect(ids(filterRows(rows, cols, { cls: 'new' }))).toBe('ad');
    expect(ids(filterRows(rows, cols, { name: EMPTY_FILTER }))).toBe('c');
    expect(ids(filterRows(rows, cols, { cls: 'new', km: '20' }))).toBe('d');
  });
});

describe('TSV', () => {
  it('quotes cells with tabs/newlines/quotes and round-trips', () => {
    const m = [
      ['a', 'b\tc', 'd'],
      ['줄\n바꿈', '"따옴표"', ''],
    ];
    const t = toTsv(m);
    expect(t).toBe('a\t"b\tc"\td\n"줄\n바꿈"\t"""따옴표"""\t');
    expect(parseTsv(t)).toEqual(m);
    expect(parseTsv('1\t2\r\n3\t4\r\n')).toEqual([
      ['1', '2'],
      ['3', '4'],
    ]);
  });
});

describe('parseInput', () => {
  it('parses numbers, codes by value or label, blanks as null', () => {
    expect(parseInput({ type: 'number' }, '1,234.5')).toBe(1234.5);
    expect(parseInput({ type: 'number' }, 'x')).toBeUndefined();
    expect(parseInput({ type: 'text' }, '  ')).toBeNull();
    expect(parseInput({ type: 'select', options: CLASS }, '이월')).toBe('carried');
    expect(parseInput({ type: 'select', options: CLASS }, 'review')).toBe('review');
    expect(parseInput({ type: 'select', options: CLASS }, '없음')).toBeUndefined();
    const dirs = [{ value: '3', label: '(3) 대도시권 교통난 해소' }];
    expect(parseInput({ type: 'select', options: dirs, numeric: true }, '(3) 대도시권 교통난 해소')).toBe(3);
  });
});

describe('edits', () => {
  it('setEdit drops values equal to the original', () => {
    let e = setEdit({}, 'a', 'km', 410, 400);
    expect(e).toEqual({ a: { km: 410 } });
    e = setEdit(e, 'a', 'km', 400, 400);
    expect(e).toEqual({});
    expect(setEdit({}, 'a', 'name', null, null)).toEqual({});
  });
  it('editOps builds one update op per row with expected_version', () => {
    const ops = editOps(
      'plan_item',
      [
        { id: 'a', version: 3 },
        { id: 'b', version: 1 },
      ],
      { a: { km: 410, name: '' }, gone: { km: 1 } },
    );
    expect(ops).toEqual([
      { op: 'update', entity_type: 'plan_item', id: 'a', data: { km: 410, name: null }, expected_version: 3 },
    ]);
  });
  it('rangeOf normalises corners', () => {
    expect(rangeOf({ r: 3, c: 1 }, { r: 1, c: 4 })).toEqual({ r0: 1, r1: 3, c0: 1, c1: 4 });
  });
});

describe('buildExport', () => {
  it('sends visible columns and rows as shown (labels for codes, numbers for number columns)', () => {
    const p = buildExport({
      format: 'xlsx',
      filename: '4차-반영항목-20261204',
      sheetName: '반영 항목',
      columns: [cols[1]!, { ...cols[2]!, width: 80 }, cols[3]!],
      rows: sortRows(rows, cols, { key: 'km', dir: 'asc' }),
      sources: [{ label: '출처', value: '국토교통부 고시' }],
    });
    expect(p.columns).toEqual([
      { key: 'name', label: '이름', kind: 'text' },
      { key: 'km', label: '연장', kind: 'number', width: 10 },
      { key: 'cls', label: '분류', kind: 'text' },
    ]);
    expect(p.rows[0]).toEqual({ name: '대전~세종', km: 20, cls: '추가검토' });
    expect(p.rows[3]).toEqual({ name: null, km: null, cls: '이월' });
    expect(adminSheetExportSchema.safeParse(p).success).toBe(true);
  });
  it('ymd is KST', () => {
    expect(ymd(new Date('2026-12-03T16:00:00Z'))).toBe('20261204');
  });
  it('reads the download name from Content-Disposition', () => {
    const n = encodeURIComponent('계획사업-20261204.xlsx');
    expect(dispositionName(`attachment; filename="${n}"; filename*=UTF-8''${n}`)).toBe('계획사업-20261204.xlsx');
    expect(dispositionName(null)).toBeNull();
  });
});

describe('plan item helpers', () => {
  const base = {
    title: null,
    line_name: '문경·경북선',
    section: '문경~점촌',
    content: '단선전철',
  };
  it('itemName joins 노선명 + 사업구간 + 사업내용 unless the document gives a title', () => {
    expect(itemName(base)).toBe('문경·경북선 문경~점촌 단선전철');
    expect(itemName({ ...base, line_name: null })).toBe('문경~점촌 단선전철');
    expect(itemName({ ...base, title: '원문 사업명' })).toBe('원문 사업명');
  });
  it('lineageLine', () => {
    const from = [{ id: 'pi-x', program_short: '3차', section: '대구~광주', class: 'review' }];
    expect(lineageLine({ lineage: 'split_from', from_items: from })).toBe('분리 — 3차 추가검토 대구~광주에서');
    expect(lineageLine({ lineage: 'first', from_items: [] })).toBe('');
    expect(lineageLine({ lineage: null, from_items: [] })).toBe('');
  });
  it('itemGroup orders by direction then 신규·이월 before 기시행, 추가검토 last', () => {
    const dirs = [
      { no: 1, name: '철도운영 효율성 제고' },
      { no: 3, name: '대도시권 교통난 해소' },
    ];
    const g = (cls: 'new' | 'carried' | 'continued' | 'review', d: number | null) =>
      itemGroup({ class: cls, direction_no: d }, dirs);
    expect(g('new', 3).key).toBe(g('carried', 3).key);
    expect(g('new', 3).label).toBe('(3) 대도시권 교통난 해소 · 신규·이월 사업');
    const order = [g('review', null), g('continued', 3), g('new', 3), g('new', null), g('continued', 1)]
      .sort((a, b) => a.order - b.order)
      .map((x) => x.key);
    expect(order).toEqual(['1:1', '3:0', '3:1', 'none:0', 'review']);
  });
});
