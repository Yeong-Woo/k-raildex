/**
 * 엑셀식 표 내려받기(0011, docs/design/plan-program-page.md 5b절): 화면이 보낸 표(칸·행) 그대로 xlsx·csv 를 만든다.
 * - csv: UTF-8 BOM(엑셀에서 한글이 깨지지 않게), RFC 4180 따옴표, 줄바꿈 CRLF
 * - xlsx: 시트 하나(머리줄·첫 칸 고정, 칸 너비, 숫자 칸은 숫자) + 출처 시트(출처·확인일 — C-1)
 * 엑셀 수식으로 읽히지 않게(=·+·-·@ 로 시작하는 글자) 글자 칸은 앞에 작은따옴표를 붙인다(csv) / 글자 형식으로 둔다(xlsx).
 */
import ExcelJS from 'exceljs';
import type { AdminSheetExport } from '@k-raildex/contracts';

export interface SheetFile {
  body: Buffer;
  contentType: string;
  filename: string;
}

const FORMULA_START = /^[=+\-@\t\r]/;

function cellText(v: string | number | null | undefined): string {
  if (v == null) return '';
  return typeof v === 'number' ? String(v) : v;
}

function csvField(v: string | number | null | undefined, kind: 'text' | 'number'): string {
  let s = cellText(v);
  if (kind === 'text' && typeof v === 'string' && FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function sheetToCsv(input: AdminSheetExport): string {
  const lines = [input.columns.map((c) => csvField(c.label, 'text')).join(',')];
  for (const r of input.rows) lines.push(input.columns.map((c) => csvField(r[c.key], c.kind)).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export async function sheetToXlsx(input: AdminSheetExport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = '한국철도도감 관리 앱';
  const ws = wb.addWorksheet(input.sheet_name.replace(/[\\/?*[\]:]/g, ' '), {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }],
  });
  ws.columns = input.columns.map((c) => ({
    header: c.label,
    key: c.key,
    width: c.width ?? Math.min(40, Math.max(8, c.label.length * 2 + 2)),
  }));
  ws.getRow(1).font = { bold: true };
  for (const r of input.rows) {
    const row: Record<string, string | number | null> = {};
    for (const c of input.columns) {
      const v = r[c.key] ?? null;
      if (c.kind === 'number' && typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))
        row[c.key] = Number(v);
      else row[c.key] = v;
    }
    ws.addRow(row);
  }
  input.columns.forEach((c, i) => {
    if (c.kind === 'text') ws.getColumn(i + 1).numFmt = '@';
  });
  if (input.sources.length) {
    const ss = wb.addWorksheet('출처');
    ss.columns = [
      { header: '항목', key: 'label', width: 24 },
      { header: '내용', key: 'value', width: 80 },
    ];
    ss.getRow(1).font = { bold: true };
    for (const s of input.sources) ss.addRow(s);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function buildSheetFile(input: AdminSheetExport): Promise<SheetFile> {
  const base = input.filename.replace(/[\\/:*?"<>|\r\n]/g, '_');
  if (input.format === 'csv')
    return {
      body: Buffer.from(sheetToCsv(input), 'utf8'),
      contentType: 'text/csv; charset=utf-8',
      filename: `${base}.csv`,
    };
  return {
    body: await sheetToXlsx(input),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: `${base}.xlsx`,
  };
}
