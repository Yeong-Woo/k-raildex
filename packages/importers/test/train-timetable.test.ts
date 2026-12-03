/**
 * 열차 단위 시간표 수집기 단위 시험: 4형식 해석(합성 픽스처 test/fixtures/train — make.ts 로 생성),
 * 00:00:00 건너뜀 · 글자 칸 → 메모 · 자정 넘김 · 요일 원문 → 운행일 비트 · 여러 시트 열차 합치기와 주 운행 노선 규칙.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { internalCheck } from '../src/train/completeness';
import type { RawPiece } from '../src/train/model';
import {
  buildTrips,
  decideAlias,
  nameScore,
  canonicalTrainNo,
  evenUpDirection,
  prefixOperator,
  rawVariants,
  type NameStat,
  type TRange,
  cellTime,
  decodeText,
  editionId,
  opsDays,
  OpsRowParser,
  parseSeoulCsvText,
  parseTrainFile,
  seoulDays,
  timetableDays,
  unwrapMidnight,
  type TLineStation,
  type TrainNetwork,
} from '../src';

const FX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'train');

/** 작은 망: 노선 A(가·나·다), 노선 B(다·라), 운행 노선 sa(A)·sb(B)·sab(A+B) */
function net(over: Partial<TrainNetwork> = {}): TrainNetwork {
  const ls = (id: string, line: string, stn: string, seq: number): [string, TLineStation] => [
    id,
    { id, line_id: line, station_id: stn, seq, status: 'operating', line_role: null },
  ];
  const lineStations = new Map([
    ls('ls-a-ga', 'line-a', 'stn-ga', 1),
    ls('ls-a-na', 'line-a', 'stn-na', 2),
    ls('ls-a-da', 'line-a', 'stn-da', 3),
    ls('ls-b-da', 'line-b', 'stn-da', 1),
    ls('ls-b-ra', 'line-b', 'stn-ra', 2),
  ]);
  const nameIndex = new Map<string, Set<string>>([
    ['가', new Set(['ls-a-ga'])],
    ['나', new Set(['ls-a-na'])],
    ['다', new Set(['ls-a-da', 'ls-b-da'])],
    ['라', new Set(['ls-b-ra'])],
    ['가락시장', new Set(['ls-a-ga'])],
  ]);
  return {
    lineStations,
    stationNames: new Map([
      ['stn-ga', '가'],
      ['stn-na', '나'],
      ['stn-da', '다'],
      ['stn-ra', '라'],
    ]),
    lineNames: new Map(),
    services: new Map([
      ['svc-a', { id: 'svc-a', name_ko: 'A', kind: 'intercity', line_ids: ['line-a'] }],
      ['svc-b', { id: 'svc-b', name_ko: 'B', kind: 'intercity', line_ids: ['line-b'] }],
    ]),
    sourceRoutes: new Map([
      ['korail_intercity_timetable|시험선', ['svc-a']],
      ['korail_intercity_timetable|연장선', ['svc-b']],
      ['korail_metro_ops|I0001', ['svc-b', 'svc-a']],
    ]),
    nameIndex,
    classByName: new Map([
      ['무궁화', 'tc-mugunghwa'],
      ['itx새마을', 'tc-itx-saemaeul'],
      ['ktx', 'tc-ktx'],
      ['ktx이음', 'tc-ktx-eum'],
    ]),
    stockByName: new Map([['ktx산천', 'rsm-ktx-sancheon']]),
    ranges: [],
    lineCodeLines: new Map(),
    lineOperators: new Map(),
    operators: new Map([['op-korail', '한국철도공사']]),
    sources: new Set(),
    ...over,
  };
}

/** 번호대 접두(ST-42): K = 코레일(넓은 범위), S = 서울교통공사, B = 코레일·네오트랜스(번호로 가름) */
const rg = (id: string, op: string, prefix: string | null, from: number, to: number): TRange => ({
  id,
  operator_id: op,
  code_prefix: prefix,
  range_from: from,
  range_to: to,
  train_class_id: null,
  parity_rule: null,
  service_ids: [],
});
const RANGES: TRange[] = [
  rg('tnr-k', 'op-korail', 'K', 1, 9999),
  rg('tnr-s', 'op-seoul-metro', 'S', 11, 5907),
  rg('tnr-b1', 'op-korail', 'B', 3001, 8999),
  rg('tnr-b2', 'op-neotrans', 'B', 2, 344),
  rg('tnr-none', 'op-korail', null, 1, 9999),
];

describe('열차 운영기관 = 열차번호 접두(ST-42)', () => {
  it('접두의 번호대 운영기관, 같은 접두가 여러 기관이면 번호 범위로, 접두 없음·대응 없음은 null', () => {
    expect(prefixOperator({ ranges: RANGES }, 'K7501')).toBe('op-korail');
    expect(prefixOperator({ ranges: RANGES }, 'S902')).toBe('op-seoul-metro');
    expect(prefixOperator({ ranges: RANGES }, 'S9999')).toBe('op-seoul-metro'); // 범위 밖이어도 접두 기관이 하나
    expect(prefixOperator({ ranges: RANGES }, 'B100')).toBe('op-neotrans');
    expect(prefixOperator({ ranges: RANGES }, 'B5000')).toBe('op-korail');
    // 노선 운영기관이 그 접두를 쓰면 범위 밖 번호도 그 기관(9호선 E9902)
    expect(prefixOperator({ ranges: RANGES }, 'B5000', 'op-neotrans')).toBe('op-neotrans');
    expect(prefixOperator({ ranges: RANGES }, 'K7501', 'op-neotrans')).toBe('op-korail');
    // 숫자만 있는 번호는 그 기관 번호대의 접두로(서울교통공사 3018 → S3018), 접두 없는 번호대에 들면 그대로
    expect(canonicalTrainNo({ ranges: RANGES }, 'op-seoul-metro', '902')).toBe('S902');
    expect(canonicalTrainNo({ ranges: RANGES }, 'op-korail', '101')).toBe('101');
    // 방향 없는 자료: 짝수 상행·홀수 하행
    expect([evenUpDirection('K802'), evenUpDirection('K7501'), evenUpDirection('X')]).toEqual(['up', 'down', null]);
    expect(prefixOperator({ ranges: RANGES }, 'B9500')).toBeNull();
    expect(prefixOperator({ ranges: RANGES }, '1001')).toBeNull();
    expect(prefixOperator({ ranges: RANGES }, 'Q12')).toBeNull();
  });

  it('코레일 운행정보의 S 열차 = 서울교통공사(판 운영기관은 코레일 그대로)', () => {
    const r = new OpsRowParser();
    r.push(1, ['열차번호', '노선번호', '요일구분', '운행구간정거장', '정거장도착시각', '정거장출발시각']);
    for (const [i, [no, st]] of [
      ['S4001', '가'],
      ['S4001', '나'],
      ['K1', '가'],
      ['K1', '나'],
      ['1001', '가'],
      ['1001', '나'],
    ].entries())
      r.push(2 + i, [no, 'I0001', '평일', st, '06:00:00', '06:00:30']);
    const { pieces } = r.finish(1);
    const eds = buildTrips(
      { format: 'ops', pieces, data_as_of: null, meta: {}, warnings: new Map() },
      net({ ranges: RANGES }),
      {
        format: 'ops',
        datasetKey: 'korail_metro_ops',
        operatorId: 'op-korail',
      },
    );
    expect(eds.map((e) => e.operator_id)).toEqual(['op-korail']);
    expect(Object.fromEntries(eds[0]!.trips.map((t) => [t.train_no, t.operator_id]))).toEqual({
      '1001': 'op-korail',
      K1: 'op-korail',
      S4001: 'op-seoul-metro',
    });
  });
});

describe('원문 역명 별칭 제안 판단(ST-39)', () => {
  const stat = (services: string[], resolved?: [string, number][]): NameStat => ({
    count: 3,
    routes: new Set(['I0001']),
    services: new Set(services),
    resolved: resolved ? new Map(resolved) : undefined,
  });
  it('이름 유사도: 같음 > 앞부분 > 포함 > 글자 순서', () => {
    expect(nameScore('가락', '가락')).toBe(100);
    expect(nameScore('가락', '가락시장')).toBe(80);
    expect(nameScore('로데오', '압구정로데오')).toBe(60);
    expect(nameScore('평지제', '평택지제')).toBe(40);
    expect(nameScore('과천청', '정부과천청사')).toBe(60);
    expect(nameScore('시흥청', '정왕시흥시청')).toBe(30);
    expect(nameScore('없음', '가락시장')).toBe(0);
    expect(rawVariants('미아4').map((v) => v.v)).toEqual(['미아4', '미아']);
  });
  it('확실한 후보 하나 → 그 정거장, 같은 점수 여럿·후보 없음·운행 노선 없음 → 수기 확인', () => {
    const n = net();
    // "가락시" — 운행 노선 sa 노선 위 "가락시장"(별칭) 앞부분 → ls-a-ga
    const a = decideAlias('가락시', stat(['svc-a']), 'unresolved', n);
    expect(a).toMatchObject({ manual: null, station_id: 'stn-ga', line_station_ids: ['ls-a-ga'] });
    // 운행 노선 sb 노선(다·라) 위에는 비슷한 이름 없음
    expect(decideAlias('가락시', stat(['svc-b']), 'unresolved', n).manual).toMatch(/비슷한 이름 없음/);
    expect(decideAlias('가락시', stat([]), 'unresolved', n).manual).toMatch(/운행 노선이 배정되지 않은/);
    // 같은 점수(앞부분 일치 둘)
    const tie = net({
      nameIndex: new Map([
        ['동대문', new Set(['ls-a-ga'])],
        ['동대입구', new Set(['ls-a-na'])],
      ]),
    });
    expect(decideAlias('1동대', stat(['svc-a']), 'unresolved', tie).manual).toMatch(/같은 점수/);
    // 접두 일치로 푼 이름은 그 정거장
    expect(decideAlias('1가락시', stat(['svc-a'], [['ls-a-ga', 3]]), 'prefix', n)).toMatchObject({
      manual: null,
      line_station_ids: ['ls-a-ga'],
    });
  });
});

describe('시각·운행일', () => {
  it('셀 시각: 엑셀 시각·24시 넘는 Date·글자', () => {
    expect(cellTime(0.25)).toEqual({ sec: 21600 });
    expect(cellTime(new Date(Date.UTC(1899, 11, 31, 1, 0, 0)))).toEqual({ sec: 90000 });
    expect(cellTime('25:10:00')).toEqual({ sec: 90600 });
    expect(cellTime('충북선 경유')).toEqual({ text: '충북선 경유' });
    expect(cellTime('')).toBeNull();
  });

  it('자정 넘김: 시각이 줄면 +86400', () => {
    const s = [
      { name: 'a', arr: null, dep: 86000 },
      { name: 'b', arr: 100, dep: 130 },
      { name: 'c', arr: 400, dep: null },
    ];
    unwrapMidnight(s);
    expect(s.map((x) => [x.arr, x.dep])).toEqual([
      [null, 86000],
      [86500, 86530],
      [86800, null],
    ]);
  });

  it('시간표 비고 → 비트(매일 255, 요일 글자만, 빈칸 = 매일)', () => {
    expect(timetableDays('매일')).toEqual({ days: 255, special_days: [] });
    expect(timetableDays('금토일')?.days).toBe(16 | 32 | 64);
    expect(timetableDays('월화수목')?.days).toBe(15);
    expect(timetableDays('')?.days).toBe(255);
    expect(timetableDays('중앙선 경유')).toBeNull();
  });

  it('운행정보 요일구분 → 비트(공휴일 128)', () => {
    expect(opsDays('평일')?.days).toBe(31);
    expect(opsDays('토요일')?.days).toBe(32);
    expect(opsDays('일요일')?.days).toBe(192);
    expect(opsDays('휴일')?.days).toBe(224);
    expect(opsDays('토요일+공휴일')?.days).toBe(160);
    expect(opsDays('토+공휴일')?.days).toBe(160);
    expect(opsDays('공휴일')?.days).toBe(128);
    expect(opsDays('토요일+일요일+공휴일')?.days).toBe(224);
    expect(opsDays('주말+공휴일')?.days).toBe(224);
    expect(opsDays('평일+토요일+공휴일')?.days).toBe(191);
    expect(opsDays('명절')).toEqual({ days: 0, special_days: ['festival'] });
    expect(opsDays('모름')).toBeNull();
    expect([seoulDays('DAY')?.days, seoulDays('SAT')?.days, seoulDays('END')?.days]).toEqual([31, 32, 192]);
  });

  it('판 id: op- 를 떼고 범위의 _ 는 -', () => {
    expect(editionId('op-korail', 'korail_ktx', '2026-11-01')).toBe('tte-korail-korail-ktx-20261101');
  });
});

describe('KTX 시간표(열차 = 행)', () => {
  it('하행·상행 표, 00:00:00 건너뜀, 마지막 역 도착, 글자 칸 → 메모, 편성', async () => {
    const p = await parseTrainFile('ktx', join(FX, 'ktx.xlsx'));
    const byNo = new Map(p.pieces.map((x) => [x.train_no, x]));
    expect([...byNo.keys()].sort()).toEqual(['1', '2', '4', '9001']);
    const t1 = byNo.get('1')!;
    expect(t1).toMatchObject({ direction: 'down', days_raw: '매일', stock_raw: 'KTX', route_code: '시험선' });
    // 나 = 00:00:00 → 정차 아님
    expect(t1.stops).toEqual([
      { name: '가', arr: null, dep: 18000 },
      { name: '다', arr: 19830, dep: null },
    ]);
    expect(byNo.get('2')).toMatchObject({ direction: 'up', days_raw: '금토일', stock_raw: 'KTX-산천' });
    expect(byNo.get('4')!.notes).toEqual(['경유 표시']);
    expect(byNo.get('4')!.stops.map((s) => s.name)).toEqual(['다', '가']);
  });

  it('등급: 편성이 등급 이름과 맞으면(KTX-이음) 그 등급, 아니면 KTX. 차량 형식은 이름 정규화(KTX_산천)', async () => {
    const p = await parseTrainFile('ktx', join(FX, 'ktx.xlsx'));
    const [ed] = buildTrips(p, net(), {
      format: 'ktx',
      datasetKey: 'korail_ktx_timetable',
      operatorId: 'op-korail',
      defaultClassName: 'KTX',
    });
    const t = new Map(ed!.trips.map((x) => [x.train_no, x]));
    expect(t.get('9001')!.train_class_id).toBe('tc-ktx-eum');
    expect(t.get('2')!.train_class_id).toBe('tc-ktx');
    expect(t.get('4')!.rolling_stock_model_id).toBe('rsm-ktx-sancheon');
    expect(t.get('1')!.days).toBe(255);
    expect(t.get('2')!.days).toBe(112);
    // 자정 넘김(23:50 → 00:10 → 00:30)
    expect(t.get('2')!.stops.map((s) => [s.arr_sec, s.dep_sec])).toEqual([
      [null, 85800],
      [null, 87000],
      [88200, null],
    ]);
    // 대응표 없음 → 운행 노선 없음, 보고서에 시트 이름
    expect(t.get('1')!.service_id).toBeNull();
    expect(ed!.diag.assign_fail.get('시험선')?.reason).toBe('대응표 없음');
  });
});

describe('일반열차 시간표(열차 = 열)', () => {
  it('보는방법 시트 무시, 도착·출발 행, 시발역·종착역, 비고 00:00:00 = 빈칸', async () => {
    const p = await parseTrainFile('intercity', join(FX, 'intercity.xlsx'));
    expect(p.meta.sheets).toEqual(['시험선', '연장선']);
    const a = p.pieces.find((x) => x.train_no === '1201' && x.route_code === '시험선')!;
    expect(a).toMatchObject({ class_raw: '무궁화', origin_raw: '가', dest_raw: '라', days_raw: '', direction: 'down' });
    expect(a.stops).toEqual([
      { name: '가', arr: null, dep: 85200 },
      { name: '나', arr: 86100, dep: 86220 },
      { name: '다', arr: 600, dep: null },
    ]);
    const b = p.pieces.find((x) => x.train_no === '1203')!;
    expect(b.days_raw).toBe('월화수목금');
    expect(b.stops.map((s) => s.name)).toEqual(['가', '다']);
    const c = p.pieces.find((x) => x.route_code === '연장선')!;
    expect(c.notes).toEqual(['시험선 경유']);
  });

  it('여러 시트에 나온 열차 = 운행 하나(정차 합집합·자정 넘김), 주 운행 노선 = 정차역 많은 시트, 나머지 = 경유', async () => {
    const p = await parseTrainFile('intercity', join(FX, 'intercity.xlsx'));
    const [ed] = buildTrips(p, net(), {
      format: 'intercity',
      datasetKey: 'korail_intercity_timetable',
      operatorId: 'op-korail',
    });
    expect(ed!.trips).toHaveLength(2);
    expect(ed!.diag.merged_trips).toBe(1);
    const t = ed!.trips.find((x) => x.train_no === '1201')!;
    expect(t).toMatchObject({
      service_id: 'svc-a',
      via_service_ids: ['svc-b'],
      train_class_id: 'tc-mugunghwa',
      days: 255,
      note: '시험선 경유',
      origin_raw: '가',
      dest_raw: '라',
    });
    // 다(접속역)는 두 시트 시각(00:10 도착, 00:12 출발)을 한 정차로, 다음 정차역(라 — 노선 B) 쪽 정거장
    expect(t.stops).toEqual([
      { seq: 1, line_station_id: 'ls-a-ga', raw_name: '가', arr_sec: null, dep_sec: 85200, stops: true },
      { seq: 2, line_station_id: 'ls-a-na', raw_name: '나', arr_sec: 86100, dep_sec: 86220, stops: true },
      { seq: 3, line_station_id: 'ls-b-da', raw_name: '다', arr_sec: 87000, dep_sec: 87120, stops: true },
      { seq: 4, line_station_id: 'ls-b-ra', raw_name: '라', arr_sec: 88200, dep_sec: null, stops: true },
    ]);
    expect(ed!.trips.find((x) => x.train_no === '1203')).toMatchObject({ train_class_id: 'tc-itx-saemaeul', days: 31 });
  });

  it('주 운행 노선 = 열차번호대가 가리키는 운행 노선(정차역 수보다 먼저)', async () => {
    const p = await parseTrainFile('intercity', join(FX, 'intercity.xlsx'));
    const [ed] = buildTrips(
      p,
      net({
        ranges: [
          {
            id: 'tnr-x',
            operator_id: 'op-korail',
            code_prefix: null,
            range_from: 1200,
            range_to: 1209,
            train_class_id: null,
            parity_rule: null,
            service_ids: ['svc-b'],
          },
        ],
      }),
      { format: 'intercity', datasetKey: 'korail_intercity_timetable', operatorId: 'op-korail' },
    );
    expect(ed!.trips.find((x) => x.train_no === '1201')).toMatchObject({
      service_id: 'svc-b',
      via_service_ids: ['svc-a'],
    });
  });

  it('번호대가 조각(시트)에 없는 운행 노선 하나만 가리키면 그 운행 노선이 주 운행 노선, 시트의 운행 노선은 모두 경유(순환, 2026-12-04)', async () => {
    const p = await parseTrainFile('intercity', join(FX, 'intercity.xlsx'));
    const base = net();
    const [ed] = buildTrips(
      p,
      net({
        services: new Map([
          ...base.services,
          ['svc-loop', { id: 'svc-loop', name_ko: '순환', kind: 'intercity', line_ids: ['line-a', 'line-b'] }],
        ]),
        ranges: [
          {
            id: 'tnr-loop',
            operator_id: 'op-korail',
            code_prefix: null,
            range_from: 1200,
            range_to: 1209,
            train_class_id: null,
            parity_rule: null,
            service_ids: ['svc-loop'],
          },
        ],
      }),
      { format: 'intercity', datasetKey: 'korail_intercity_timetable', operatorId: 'op-korail' },
    );
    const t = ed!.trips.find((x) => x.train_no === '1201')!;
    expect(t.service_id).toBe('svc-loop');
    expect([...t.via_service_ids].sort()).toEqual(['svc-a', 'svc-b']);
  });
});

describe('일반열차 시간표 — 코레일 운행정보 API 대조에서 찾은 결함(2026-12-03)', () => {
  const piece = (over: Partial<RawPiece>): RawPiece => ({
    train_no: '1801',
    days_raw: '',
    route_code: '시험선',
    direction: 'down',
    run_type: 'local',
    class_raw: '무궁화',
    notes: [],
    source_ref: 'x',
    stops: [],
    ...over,
  });
  const build = (pieces: RawPiece[]) =>
    buildTrips({ format: 'intercity', pieces, data_as_of: null, meta: {}, warnings: new Map() }, net(), {
      format: 'intercity',
      datasetKey: 'korail_intercity_timetable',
      operatorId: 'op-korail',
    })[0]!;

  it('정거장 줄이 운행 순서와 다르면(가지 선) 시각 순으로 놓는다 — 자정 넘김은 그대로', async () => {
    const { parseIntercityGrids } = await import('../src/train/parse-matrix');
    const rows: unknown[][] = [
      ['시험선 하행', null, null],
      ['시발역', '나', '가'],
      ['열차종별', '무궁화', '무궁화'],
      ['열차번호', 1491, 1493],
      ['가', '07:10:00', '23:50:00'],
      ['나', '07:00:00', '23:58:00'],
      ['다', '07:19:00', '00:10:00'],
      ['비 고', null, null],
      ['종착역', '다', '다'],
    ];
    const p = parseIntercityGrids([{ name: '시험선', rows }]);
    expect(p.pieces.find((x) => x.train_no === '1491')!.stops.map((s) => s.name)).toEqual(['나', '가', '다']);
    expect(p.pieces.find((x) => x.train_no === '1493')!.stops.map((s) => s.name)).toEqual(['가', '나', '다']);
    expect([...p.warnings.keys()]).toContain('정거장 줄 순서와 운행 순서가 달라 시각 순으로 놓은 열차');
  });

  it('경유 노선 시트의 조각에 비고(운행일)가 없으면 같은 열차의 하나뿐인 운행일을 따라 한 열차로 합친다', () => {
    const ed = build([
      piece({
        days_raw: '월화수목금',
        stops: [
          { name: '가', arr: null, dep: 3600 },
          { name: '나', arr: null, dep: 4200 },
          { name: '다', arr: 4800, dep: null },
        ],
      }),
      piece({
        route_code: '연장선',
        stops: [
          { name: '나', arr: null, dep: 4200 },
          { name: '다', arr: 4800, dep: null },
        ],
      }),
    ]);
    expect(ed.trips).toHaveLength(1);
    expect(ed.trips[0]).toMatchObject({ days: 31, service_id: 'svc-a' });
    expect(ed.trips[0]!.stops.map((s) => s.raw_name)).toEqual(['가', '나', '다']);
  });

  it('다른 조각에 모두 들어 있는 조각의 시각이 5분 넘게 어긋나면 그 조각의 정차는 버린다(자료 오류)', () => {
    const ed = build([
      piece({
        stops: [
          { name: '가', arr: null, dep: 55200 },
          { name: '나', arr: null, dep: 55800 },
          { name: '다', arr: 56400, dep: null },
        ],
      }),
      piece({
        route_code: '연장선',
        stops: [
          { name: '가', arr: null, dep: 68400 },
          { name: '나', arr: 55800, dep: null },
        ],
      }),
    ]);
    expect(ed.trips).toHaveLength(1);
    expect(ed.trips[0]!.stops.map((s) => [s.raw_name, s.arr_sec ?? s.dep_sec])).toEqual([
      ['가', 55200],
      ['나', 55800],
      ['다', 56400],
    ]);
    expect(ed.diag.notes.join('\n')).toContain('시각이 어긋나는 부분 조각을 버림');
  });
});

describe('운행정보 표(행 = 열차 × 정거장)', () => {
  it('머리글 행 찾기, 운행 키, 운행유형, 자정 넘김, 1행 = 열차 1편(순번 맞춤)', async () => {
    const p = await parseTrainFile('ops', join(FX, 'ops.xlsx'));
    expect(p.meta).toMatchObject({ header_row: 2, rows: 8 });
    expect(p.data_as_of).toBe('2026-05-31');
    const byNo = new Map(p.pieces.map((x) => [x.train_no, x]));
    expect(byNo.get('K102')).toMatchObject({ run_type: 'express', days_raw: '토요일+공휴일' });
    expect(byNo.get('K103')).toMatchObject({ run_type: 'through', dest_raw: '없는역' });
    expect(byNo.get('K105')!.stops).toEqual([
      { name: '가', arr: null, dep: 28800 },
      { name: '나', arr: 28860, dep: 28920 },
      { name: '다', arr: 29100, dep: null },
    ]);
    const [ed] = buildTrips(p, net(), { format: 'ops', datasetKey: 'korail_metro_ops', operatorId: 'op-korail' });
    const t = new Map(ed!.trips.map((x) => [x.train_no, x]));
    expect(t.get('K101')!.stops.map((s) => [s.raw_name, s.arr_sec, s.dep_sec, s.line_station_id])).toEqual([
      ['가', 86280, 86340, 'ls-a-ga'],
      ['나', 86520, 86550, 'ls-a-na'],
      ['다역', 86700, 86700, 'ls-a-da'],
    ]);
    // 후보 운행 노선 둘(svc-b, svc-a) 중 정차역이 노선에 많은 svc-a
    expect(t.get('K101')!.service_id).toBe('svc-a');
    expect(t.get('K102')!.days).toBe(160);
    expect(t.get('K103')).toMatchObject({ days: 0, special_days: ['festival'] });
    expect(ed!.diag.unresolved.get('없는역')?.count).toBe(1);
  });

  it('줄임 이름은 운행 노선의 철도 노선 위 접두 일치(앞 숫자 제거)로 풀고 따로 센다', () => {
    const r = new OpsRowParser();
    r.push(1, ['열차번호', '노선번호', '요일구분', '운행구간정거장', '정거장도착시각', '정거장출발시각']);
    for (const [i, st] of ['1가락시', '나'].entries())
      r.push(2 + i, ['K1', 'I0001', '평일', st, '06:00:00', '06:00:30']);
    const { pieces } = r.finish(1);
    const [ed] = buildTrips({ format: 'ops', pieces, data_as_of: null, meta: {}, warnings: new Map() }, net(), {
      format: 'ops',
      datasetKey: 'korail_metro_ops',
      operatorId: 'op-korail',
    });
    expect(ed!.trips[0]!.stops[0]!.line_station_id).toBe('ls-a-ga');
    expect(ed!.diag.prefix.get('1가락시')?.count).toBe(1);
  });
});

describe('서울교통공사 시각표 CSV', () => {
  it('cp949 읽기, 시각 순 정렬, 00:00:00 = 없음, 24시 넘는 값, 방향·급행', async () => {
    const p = await parseTrainFile('seoul', join(FX, 'seoul.csv'));
    expect(p.meta).toMatchObject({ rows: 9, trips: 4 });
    const t = p.pieces.find((x) => x.train_no === '2001')!;
    expect(t).toMatchObject({ route_code: '2', days_raw: 'DAY', direction: 'down', origin_raw: '가', dest_raw: '다' });
    expect(t.stops).toEqual([
      { name: '가', arr: null, dep: 86280 },
      { name: '나', arr: 86460, dep: 86490 },
      { name: '다', arr: 86700, dep: null },
    ]);
    expect(p.pieces.find((x) => x.train_no === 'K201')).toMatchObject({ run_type: 'express', direction: 'up' });
  });

  it('UTF-8 도 읽는다', () => {
    expect(decodeText(Buffer.from('호선,열차코드'))).toBe('호선,열차코드');
  });

  it('K 열차 = 코레일(번호대 접두, ST-42), 같은 코드가 이어지지 않는 두 호선이면 다른 열차(요일 원문에 자료 코드)', async () => {
    const p = await parseTrainFile('seoul', join(FX, 'seoul.csv'));
    const [ed] = buildTrips(p, net({ sourceRoutes: new Map(), ranges: RANGES }), {
      format: 'seoul',
      datasetKey: 'seoul_metro_timetable',
      operatorId: 'op-seoul-metro',
    });
    expect(ed!.trips.find((x) => x.train_no === 'K201')!.operator_id).toBe('op-korail');
    expect(ed!.trips.find((x) => x.train_no === 'S2001')!.operator_id).toBe('op-seoul-metro');
    const five = ed!.trips.filter((x) => x.train_no === 'S5001').map((x) => x.days_raw);
    expect(five.sort()).toEqual(['SAT', 'SAT #5']);
    expect(ed!.diag.key_collisions).toHaveLength(1);
  });

  it('이어지는 조각(앞 끝 역 = 다음 첫 역)은 한 운행으로', () => {
    const p = parseSeoulCsvText(
      [
        '호선,역사명,주중주말,방향,급행여부,열차코드,열차도착시간,열차출발시간,출발역,도착역',
        '3,가,DAY,DOWN,0,3001,,06:00:00,가,라',
        '3,다,DAY,DOWN,0,3001,06:10:00,,가,라',
        '9,다,DAY,DOWN,0,3001,,06:11:00,가,라',
        '9,라,DAY,DOWN,0,3001,06:20:00,,가,라',
      ].join('\n'),
    );
    const [ed] = buildTrips(p, net({ sourceRoutes: new Map() }), {
      format: 'seoul',
      datasetKey: 'seoul_metro_timetable',
      operatorId: 'op-seoul-metro',
    });
    expect(ed!.trips).toHaveLength(1);
    expect(ed!.trips[0]!.stops.map((s) => [s.raw_name, s.arr_sec, s.dep_sec])).toEqual([
      ['가', null, 21600],
      ['다', 22200, 22260],
      ['라', 22800, null],
    ]);
  });
});

describe('옛 시간표가 없는 기관의 자체 완전성 기준(ST-43 보완)', () => {
  const net = {
    lineStations: new Map(
      ['a', 'b', 'c'].map((x, i) => [
        `ls-${x}`,
        { id: `ls-${x}`, line_id: 'line-x', station_id: `stn-${x}`, seq: i + 1, status: 'operating', line_role: null },
      ]),
    ),
  } as unknown as Parameters<typeof internalCheck>[1];
  const edition = (starts: number[]) =>
    ({
      trips: starts.map((s) => ({
        days: 31,
        stops: ['a', 'b', 'c'].map((x, i) => ({
          seq: i + 1,
          line_station_id: `ls-${x}`,
          raw_name: x,
          arr_sec: null,
          dep_sec: s + i * 120,
        })),
      })),
    }) as unknown as Parameters<typeof internalCheck>[0];

  it('하루 종일 촘촘하면 통과, 열차 몇 개뿐이면 걸린다', () => {
    const full = Array.from({ length: 100 }, (_, i) => 5 * 3600 + i * 600); // 05:00~21:30, 10분 간격
    expect(internalCheck(edition(full), net, ['line-x'], 0.9)).toMatchObject({ coverage: 1, ok: true });
    const few = [6 * 3600, 12 * 3600, 20 * 3600];
    expect(internalCheck(edition(few), net, ['line-x'], 0.9)).toMatchObject({ coverage: 1, ok: false });
  });
});
