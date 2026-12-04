/** 0011: 엑셀식 표 내려받기 — csv(BOM·따옴표·수식 막기)·xlsx(시트·숫자·출처 시트) */
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { adminSheetExportSchema } from '@k-raildex/contracts';
import { buildSheetFile, sheetToCsv } from '../src/sheet-export';

const input = adminSheetExportSchema.parse({
  format: 'xlsx',
  filename: '4차-반영항목-20261204',
  sheet_name: '반영 항목',
  columns: [
    { key: 'no', label: '번호', kind: 'number' },
    { key: 'name', label: '사업명' },
    { key: 'km', label: '연장(km)', kind: 'number' },
  ],
  rows: [
    { no: 1, name: '경부고속선 수색~서울~광명 복선전철', km: 26.6 },
    { no: 2, name: '쉼표, "따옴표"', km: null },
    { no: 3, name: '=1+1', km: '7.1' },
  ],
  sources: [{ label: '출처', value: '제4차 국가철도망 구축계획(2021-07-05 확인)' }],
});

describe('sheet export', () => {
  it('csv: BOM·머리줄·따옴표·수식 막기', () => {
    const csv = sheetToCsv(input);
    expect(csv.startsWith('﻿번호,사업명,연장(km)\r\n')).toBe(true);
    expect(csv).toContain('2,"쉼표, ""따옴표""",\r\n');
    expect(csv).toContain("3,'=1+1,7.1\r\n");
  });

  it('xlsx: 시트 이름·숫자 칸·출처 시트', async () => {
    const f = await buildSheetFile(input);
    expect(f.filename).toBe('4차-반영항목-20261204.xlsx');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(f.body as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('반영 항목')!;
    expect(ws.getRow(1).values).toEqual([undefined, '번호', '사업명', '연장(km)']);
    expect(ws.getRow(2).getCell(3).value).toBe(26.6);
    expect(ws.getRow(4).getCell(3).value).toBe(7.1);
    expect(ws.getRow(4).getCell(2).value).toBe('=1+1');
    expect(wb.getWorksheet('출처')!.getRow(2).getCell(2).value).toContain('제4차');
  });

  it('csv 파일 이름·형식', async () => {
    const f = await buildSheetFile({ ...input, format: 'csv', filename: 'a/b' });
    expect(f.filename).toBe('a_b.csv');
    expect(f.contentType).toContain('text/csv');
  });
});
