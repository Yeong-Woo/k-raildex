/**
 * 열차 단위 시간표 수집기 시험 픽스처 생성기(실제 자료의 모양만 본뜬 몇 행짜리 합성 자료).
 *   npx tsx packages/importers/test/fixtures/train/make.ts
 * 역명은 domain 픽스처 망(가·나·다·라)을 쓴다. 서울 시각표는 UTF-8 판을 쓴 뒤 cp949 판을 만든다:
 *   iconv -f utf-8 -t cp949 seoul.u8.csv > seoul.csv
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const DIR = dirname(fileURLToPath(import.meta.url));
const t = (hms: string) => {
  const [h, m, s] = hms.split(':').map(Number);
  return (h! * 3600 + m! * 60 + (s ?? 0)) / 86400;
};
const timeFmt = (ws: ExcelJS.Worksheet) =>
  ws.eachRow((row) =>
    row.eachCell((c) => {
      if (typeof c.value === 'number' && c.value < 1) c.numFmt = 'hh:mm:ss';
    }),
  );

async function ktx(): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('시험선');
  ws.getCell('B1').value = '시험선 하행 (From Ga to Da)';
  ws.getCell('I1').value = '시험선 상행 (From Da to Ga)';
  const head = (c0: number, names: string[]) => {
    ws.getCell(2, c0).value = '열차번호';
    ws.mergeCells(2, c0, 4, c0);
    ws.getCell(2, c0 + 1).value = '편성';
    names.forEach((n, i) => {
      ws.getCell(2, c0 + 2 + i).value = n;
      ws.getCell(3, c0 + 2 + i).value = `${n}漢`;
      ws.getCell(4, c0 + 2 + i).value = `${n}-en`;
    });
    ws.getCell(2, c0 + 2 + names.length).value = c0 === 2 ? '비고' : '비고(정차역)';
  };
  head(2, ['가', '나', '다']);
  head(9, ['다', '나', '가']);
  const rows: unknown[][] = [
    // B 열차번호, C 편성, D 가, E 나, F 다, G 비고, H 빈칸, I 열차번호, J 편성, K 다, L 나, M 가, N 비고
    [
      1,
      'KTX',
      t('05:00:00'),
      t('00:00:00'),
      t('05:30:30'),
      '매일',
      null,
      2,
      'KTX-산천',
      t('23:50:00'),
      t('00:10:00'),
      t('00:30:00'),
      '금토일',
    ],
    [
      9001,
      'KTX-이음',
      t('05:00:00'),
      t('05:10:00'),
      t('05:30:30'),
      '토일',
      null,
      4,
      'KTX_산천',
      t('06:00:00'),
      '경유 표시',
      t('06:40:00'),
      '월화수목',
    ],
  ];
  rows.forEach((r, i) => r.forEach((v, j) => v !== null && (ws.getCell(5 + i, 2 + j).value = v as ExcelJS.CellValue)));
  timeFmt(ws);
  await wb.xlsx.writeFile(join(DIR, 'ktx.xlsx'));
}

async function intercity(): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('보는방법').getCell('A1').value = '보는 방법(무시)';
  const sheet = (
    name: string,
    title: string,
    stations: string[],
    trains: { cls: string; no: number; times: unknown[]; days: unknown; from: string; to: string }[],
  ) => {
    const ws = wb.addWorksheet(name);
    ws.getCell('A1').value = title;
    for (let r = 4; r <= 7; r++) ws.getCell(r, 1).value = '시발역';
    ws.mergeCells(4, 1, 7, 1);
    ws.getCell('A8').value = '열차종별';
    ws.getCell('A9').value = '열차번호';
    stations.forEach((s, i) => (ws.getCell(10 + i, 1).value = s));
    const daysRow = 10 + stations.length;
    ws.getCell(daysRow, 1).value = '비 고';
    ws.getCell(daysRow + 1, 1).value = '종착역';
    trains.forEach((tr, j) => {
      const c = 2 + j;
      ws.getCell(4, c).value = tr.from;
      ws.getCell(7, c).value = tr.times.find((x) => typeof x === 'number') as number;
      ws.getCell(8, c).value = tr.cls;
      ws.getCell(9, c).value = tr.no;
      tr.times.forEach((v, i) => v !== null && (ws.getCell(10 + i, c).value = v as ExcelJS.CellValue));
      if (tr.days !== null) ws.getCell(daysRow, c).value = tr.days as ExcelJS.CellValue;
      ws.getCell(daysRow + 1, c).value = tr.to;
    });
    ws.getCell(9, 2 + trains.length).value = '列車番號';
    timeFmt(ws);
  };
  sheet(
    '시험선',
    '시험선 하행',
    ['가', '나(도착)', '나(출발)', '다'],
    [
      // 1201: 자정을 넘어 다른 시트(연장선)로 이어진다. 비고 칸 00:00:00 = 빈칸(매일)
      {
        cls: '무궁화',
        no: 1201,
        times: [t('23:40:00'), t('23:55:00'), t('23:57:00'), t('00:10:00')],
        days: t('00:00:00'),
        from: '가',
        to: '라',
      },
      {
        cls: 'ITX-새마을',
        no: 1203,
        times: [t('06:00:00'), t('00:00:00'), t('00:00:00'), t('06:30:00')],
        days: '월화수목금',
        from: '가',
        to: '다',
      },
    ],
  );
  sheet(
    '연장선',
    '연장선 하행',
    ['가', '다', '라'],
    [
      {
        cls: '무궁화',
        no: 1201,
        times: ['시험선 경유', t('00:12:00'), t('00:30:00')],
        days: null,
        from: '가',
        to: '라',
      },
    ],
  );
  await wb.xlsx.writeFile(join(DIR, 'intercity.xlsx'));
}

async function ops(): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('운행정보');
  ws.addRow(['※ 필수입력항목']);
  ws.addRow([
    '열차번호',
    '노선번호',
    '노선명',
    '운행구간기점명',
    '운행구간종점명',
    '운행유형',
    '요일구분',
    '운행구간정거장',
    '정거장도착시각',
    '정거장출발시각',
    '운행속도',
    '운영기관전화번호',
    '데이터기준일자',
  ]);
  const r = (no: string, kind: string, day: string, st: string, a: string, d: string, from = '가', to = '다') =>
    ws.addRow([no, 'I0001', '시험선', from, to, kind, day, st, a, d, null, null, '2026-05-31']);
  // K101: 자정 넘김
  r('K101', '일반', '평일', '가', '23:58:00', '23:59:00');
  r('K101', '일반', '평일', '나', '00:02:00', '00:02:30');
  r('K101', '일반', '평일', '다역', '00:05:00', '00:05:00');
  // K102: 토요일+공휴일 급행(나 통과)
  r('K102', '급행', '토요일+공휴일', '가', '06:00:00', '06:00:00');
  r('K102', '급행', '토요일+공휴일', '다', '06:05:00', '06:05:00');
  // K103: 명절, 미해석 역명
  r('K103', '직통', '명절', '가', '07:00:00', '07:00:00', '가', '없는역');
  r('K103', '직통', '명절', '없는역', '07:10:00', '07:10:00', '가', '없는역');
  // 1행 = 열차 1편('+' 로 이어짐, 순번으로 맞춤)
  ws.addRow([
    'K105',
    'I0001',
    '시험선',
    '001-가',
    '003-다',
    '일반',
    '평일',
    '001-가+002-나+003-다',
    '002-08:01+003-08:05',
    '001-08:00+002-08:02',
    null,
    null,
    '2026-05-31',
  ]);
  await wb.xlsx.writeFile(join(DIR, 'ops.xlsx'));
}

async function seoul(): Promise<void> {
  const rows = [
    '"고유번호","호선","역사코드","역사명","주중주말","방향","급행여부","열차코드","열차도착시간","열차출발시간","출발역","도착역"',
    // 2001: 역 순으로 실려 있고(시각 순 아님), 첫 역 도착 00:00:00, 24시 넘는 값
    '1,"2","0201",다,DAY,DOWN,"0",2001,"24:05:00","00:00:00",가,다',
    '2,"2","0202",가,DAY,DOWN,"0",2001,"00:00:00","23:58:00",가,다',
    '3,"2","0203",나,DAY,DOWN,"0",2001,"24:01:00","24:01:30",가,다',
    // K201: 코레일 열차(K 접두), 급행
    '4,"1","0101",가,END,UP,"1",K201,"","10:00:00",가,나',
    '5,"1","0102",나,END,UP,"1",K201,"10:05:00","",가,나',
    // 5001: 2호선·5호선에 같은 코드(이어지지 않음 — 다른 열차)
    '6,"2","0201",가,SAT,IN,"0",5001,"","05:00:00",가,나',
    '7,"2","0202",나,SAT,IN,"0",5001,"05:03:00","",가,나',
    '8,"5","0501",다,SAT,OUT,"0",5001,"","05:01:00",다,나',
    '9,"5","0502",나,SAT,OUT,"0",5001,"05:09:00","",다,나',
  ];
  const text = rows.join('\r\n') + '\r\n';
  writeFileSync(join(DIR, 'seoul.u8.csv'), text);
}

await ktx();
await intercity();
await ops();
await seoul();
console.log('fixtures written to', DIR);
