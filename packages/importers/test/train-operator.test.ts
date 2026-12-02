/**
 * 운영기관 시간표 해석(parse-operator: 인천 1호선·대구·부산 API 원문) · 코레일 운행정보의 통과 정거장 · 자체 완전성 기준의 자정 넘김.
 * 통과 정거장 시험은 2026-12-02 사고(통과 표시를 넣으면서 정거장 이름이 한 칸씩 어긋남)의 재발 방지용이다.
 */
import { describe, expect, it } from 'vitest';
import type { RawPiece } from '../src/train/model';
import { internalCheck } from '../src/train/completeness';
import {
  buildTrips,
  OpsRowParser,
  parseBusanRows,
  parseDaeguText,
  parseIncheon1Text,
  diagramTime,
  parseDiagramGrid,
  sheetKeyOf,
  type RawPiece,
  type TLineStation,
  type TrainNetwork,
} from '../src';

/** 노선 A: 가·나·다·라(운행 노선 svc-a) */
function net(): TrainNetwork {
  const names = ['가', '나', '다', '라'];
  const ls = names.map((n, i): [string, TLineStation] => [
    `ls-${i}`,
    { id: `ls-${i}`, line_id: 'line-a', station_id: `stn-${i}`, seq: i + 1, status: 'operating', line_role: null },
  ]);
  const nameIndex = new Map<string, Set<string>>();
  names.forEach((n, i) => nameIndex.set(n, new Set([`ls-${i}`])));
  return {
    operators: new Map([['op-x', 'X']]),
    sources: new Set(['src-x']),
    lineStations: new Map(ls),
    stationNames: new Map(names.map((n, i) => [`stn-${i}`, n])),
    lineNames: new Map(),
    services: new Map([['svc-a', { id: 'svc-a', name_ko: 'A', kind: 'metro', line_ids: ['line-a'] }]]),
    sourceRoutes: new Map([
      ['korail_metro_ops|I0001', ['svc-a']],
      ['kric_std_ops|S2801', ['svc-a']],
    ]),
    nameIndex,
    classByName: new Map(),
    stockByName: new Map(),
    ranges: [],
    lineCodeLines: new Map(),
    lineOperators: new Map(),
    serviceOperators: new Map(),
  } as unknown as TrainNetwork;
}

describe('코레일 운행정보: 통과 정거장(중간 정거장의 도착 = 출발)', () => {
  const rows: [string, string, string][] = [
    ['가', '', '06:00:00'],
    ['나', '06:03:00', '06:03:00'], // 통과
    ['다', '06:06:00', '06:06:30'], // 정차
    ['라', '06:10:00', ''],
  ];
  const parse = (pass: boolean) => {
    const r = new OpsRowParser();
    r.passByEqualTimes = pass;
    r.push(1, ['열차번호', '노선번호', '요일구분', '운행구간정거장', '정거장도착시각', '정거장출발시각']);
    rows.forEach(([st, a, d], i) => r.push(2 + i, ['K1', 'I0001', '평일', st, a, d]));
    return r.finish(1);
  };

  it('통과로 표시하되 정거장 이름·순서·시각은 그대로(이름이 밀리지 않는다)', () => {
    const { pieces } = parse(true);
    expect(pieces[0]!.stops.map((s) => [s.name, s.pass === true])).toEqual([
      ['가', false],
      ['나', true],
      ['다', false],
      ['라', false],
    ]);
    const [ed] = buildTrips({ format: 'ops', pieces, data_as_of: null, meta: {}, warnings: new Map() }, net(), {
      format: 'ops',
      datasetKey: 'korail_metro_ops',
      operatorId: 'op-x',
    });
    expect(ed!.trips[0]!.stops.map((s) => [s.raw_name, s.line_station_id, s.stops, s.arr_sec, s.dep_sec])).toEqual([
      ['가', 'ls-0', true, null, 21600],
      ['나', 'ls-1', false, 21780, 21780],
      ['다', 'ls-2', true, 21960, 21990],
      ['라', 'ls-3', true, 22200, null],
    ]);
    expect(ed!.trips[0]!.service_id).toBe('svc-a');
  });

  it('표준데이터(통과 규칙을 쓰지 않음)는 같은 자료도 모두 정차', () => {
    const { pieces } = parse(false);
    expect(pieces[0]!.stops.every((s) => !s.pass)).toBe(true);
  });
});

describe('인천교통공사 1호선(행 = 열차, 열 = 정거장)', () => {
  const text = [
    '시발역,종착역,열차번호,가,나,다,라',
    '나,라,1002,,05:30:00,05:32:00,05:35:30',
    '가,라,1004,23:50:00,23:53:00,23:57:00,00:02:00',
  ].join('\n');
  it('파일 이름의 요일·방향, 빈 칸 건너뜀, 첫 역 도착·끝 역 출발 없음, 자정 넘김', () => {
    const pieces: RawPiece[] = [];
    const w = new Map<string, string[]>();
    parseIncheon1Text(text, '인천교통공사_1호선 휴일상선 열차운행 시각표_20250412.csv', pieces, w);
    expect(pieces).toHaveLength(2);
    expect(pieces[0]).toMatchObject({
      train_no: '1002',
      direction: 'up',
      route_code: 'S2801',
      days: { days: 224 },
      origin_raw: '나',
      dest_raw: '라',
    });
    expect(pieces[0]!.stops).toEqual([
      { name: '나', arr: null, dep: 19800 },
      { name: '다', arr: 19920, dep: 19920 },
      { name: '라', arr: 20130, dep: null },
    ]);
    // 23:50 출발 → 00:02 도착은 다음 날(86400 + 120)
    expect(pieces[1]!.stops.at(-1)).toEqual({ name: '라', arr: 86520, dep: null });
    const [ed] = buildTrips({ format: 'ops', pieces, data_as_of: null, meta: {}, warnings: new Map() }, net(), {
      format: 'ops',
      datasetKey: 'kric_std_ops',
      operatorId: 'op-x',
    });
    expect(ed!.trips.map((t) => [t.train_no, t.days, t.direction, t.service_id])).toEqual([
      ['1002', 224, 'up', 'svc-a'],
      ['1004', 224, 'up', 'svc-a'],
    ]);
  });
  it('평일 하선', () => {
    const pieces: RawPiece[] = [];
    parseIncheon1Text(text, '인천교통공사_1호선 평일하선 열차운행시각표_20250412.csv', pieces, new Map());
    expect(pieces[0]).toMatchObject({ direction: 'down', days: { days: 31 }, days_raw: '평일' });
  });
});

describe('대구교통공사(행 = 요일·정거장·도착|출발, 열 = 열차번호)', () => {
  const text = [
    '요일별,역명,구분,1002,1004',
    '평일(상),다,도착,06:10:00,',
    '평일(상),나1,출발,06:05:30,06:25:30',
    '평일(상),나1,도착,06:05:00,06:25:00',
    '평일(상),가,출발,06:00:00,06:20:00',
    '휴일(상),가,출발,07:00:00,',
    '휴일(상),나1,도착,07:05:00,',
  ].join('\n');
  it('요일 구역마다 열차를 나누고, 정거장 행을 시각 순으로, 환승역 이름의 호선 숫자를 뗀다', () => {
    const pieces: RawPiece[] = [];
    parseDaeguText(text, '대구교통공사_1호선 열차시각표(상선)_20261022.csv', pieces, new Map());
    const key = (p: RawPiece) => `${p.days_raw} ${p.train_no}`;
    expect(pieces.map(key).sort()).toEqual(['평일 1002', '평일 1004', '휴일 1002']);
    const wd = pieces.find((p) => key(p) === '평일 1002')!;
    expect(wd).toMatchObject({
      route_code: 'S2701',
      direction: 'up',
      days: { days: 31 },
      origin_raw: '가',
      dest_raw: '다',
    });
    expect(wd.stops).toEqual([
      { name: '가', arr: null, dep: 21600 },
      { name: '나', arr: 21900, dep: 21930 },
      { name: '다', arr: 22200, dep: null },
    ]);
    expect(pieces.find((p) => key(p) === '휴일 1002')!.days).toEqual({ days: 192, special_days: [] });
    // 1004 는 "다"에 시각이 없다 — 나까지만
    expect(pieces.find((p) => key(p) === '평일 1004')!.stops.map((s) => s.name)).toEqual(['가', '나']);
  });
});

describe('부산교통공사 API 원문(행 = 역 × 열차)', () => {
  it('호선·요일·열차번호로 묶고 역 이름의 "(1)" 을 뗀다. 방향은 자료에 없음(번호 짝·홀로)', () => {
    const row = (trainno: string, sname: string, arrtime: string, dayType = '1') => ({
      scode: sname,
      sname,
      line: '1',
      trainno,
      arrtime,
      dayType,
      updown: '0',
      endcode: '95',
    });
    const pieces: RawPiece[] = [];
    const w = new Map<string, string[]>();
    parseBusanRows(
      [
        row('1001', '다', '05:10:00'),
        row('1001', '가', '05:00:00'),
        row('1001', '나(1)', '05:05:00'),
        row('1001', '가', '06:00:00', '3'),
        row('1001', '나(1)', '06:05:00', '3'),
        row('9', '가', 'xx'),
      ],
      pieces,
      w,
    );
    expect(pieces.map((p) => [p.train_no, p.days_raw, p.route_code, p.direction])).toEqual([
      ['1001', '평일', 'S2601', null],
      ['1001', '휴일', 'S2601', null],
    ]);
    expect(pieces[0]!.stops).toEqual([
      { name: '가', arr: null, dep: 18000 },
      { name: '나', arr: 18300, dep: 18300 },
      { name: '다', arr: 18600, dep: null },
    ]);
    expect(w.get('해석할 수 없는 행')).toHaveLength(1);
    const [ed] = buildTrips(
      { format: 'ops', pieces, data_as_of: null, meta: {}, warnings: new Map() },
      {
        ...net(),
        sourceRoutes: new Map([['kric_std_ops|S2601', ['svc-a']]]),
      } as TrainNetwork,
      { format: 'ops', datasetKey: 'kric_std_ops', operatorId: 'op-x' },
    );
    // 홀수 = 하행(자료에 방향이 없을 때의 짝·홀 규칙)
    expect(ed!.trips.map((t) => [t.days, t.direction])).toEqual([
      [31, 'down'],
      [192, 'down'],
    ]);
  });
});

describe('자체 완전성 기준: 자정을 넘긴 막차', () => {
  const lsNet = {
    lineStations: new Map([
      ['ls-a', { id: 'ls-a', line_id: 'line-x', station_id: 'stn-a', seq: 1, status: 'operating', line_role: null }],
    ]),
  } as unknown as Parameters<typeof internalCheck>[1];
  const edition = (deps: number[]) =>
    ({
      trips: deps.map((s) => ({
        days: 31,
        stops: [{ seq: 1, line_station_id: 'ls-a', raw_name: 'a', arr_sec: null, dep_sec: s }],
      })),
    }) as unknown as Parameters<typeof internalCheck>[0];

  it('00:10 막차와 05:00 첫차 사이(290분)는 밤 휴지 — 간격으로 세지 않는다', () => {
    // 05:00~23:50 10분 간격 + 자정 넘긴 00:10(600초로 실린 것)
    const deps = [600, ...Array.from({ length: 114 }, (_, i) => 5 * 3600 + i * 600)];
    const r = internalCheck(edition(deps), lsNet, ['line-x'], 0.9);
    expect(r.max_gap_min).toBeLessThanOrEqual(20);
    expect(r.span_hours).toBeGreaterThan(19);
    expect(r.ok).toBe(true);
  });
  it('낮에 2시간 비면 걸린다', () => {
    const deps = Array.from({ length: 100 }, (_, i) => 5 * 3600 + i * 600).filter(
      (s) => s < 12 * 3600 || s > 14 * 3600,
    );
    expect(internalCheck(edition(deps), lsNet, ['line-x'], 0.9).ok).toBe(false);
  });
});

describe('코레일 광역전철 노선별 시간표(정거장마다 도착·출발 두 줄)', () => {
  it('시트 이름 → 노선·요일·방향', () => {
    expect(sheetKeyOf('경부장항_평일_상', '1호선', null)).toEqual({
      route: '경부장항',
      holiday: false,
      direction: 'up',
    });
    expect(sheetKeyOf('경인급행 하행(휴일)', '경인선_급행', null)).toEqual({
      route: '경인급행',
      holiday: true,
      direction: 'down',
    });
    expect(sheetKeyOf('평일(상)', '안산과천', null)).toEqual({ route: '안산과천', holiday: false, direction: 'up' });
    expect(sheetKeyOf('ITX청춘 하행', '경의중앙선_경춘', true)).toEqual({
      route: 'ITX청춘',
      holiday: true,
      direction: 'down',
    });
    expect(sheetKeyOf('서울급행', '1호선', false)).toEqual({ route: '서울급행', holiday: false, direction: 'up' });
    expect(sheetKeyOf('경춘선 상행', '경의중앙선_경춘', null)).toBeNull(); // 요일을 알 수 없음
  });
  it('시각: 1900·1904 날짜 체계, 자정 넘김, 글자', () => {
    expect(diagramTime(new Date(Date.UTC(1899, 11, 30, 5, 30, 30)))).toBe(19830);
    expect(diagramTime(new Date(Date.UTC(1904, 0, 1, 5, 30, 0)))).toBe(19800);
    expect(diagramTime(new Date(Date.UTC(1899, 11, 31, 0, 10, 0)))).toBe(87000);
    expect(diagramTime('06:00:00')).toBe(21600);
    expect(diagramTime('        ')).toBeNull();
  });
  it('도착 없이 출발만 = 통과, 다른 열차가 서는 정거장을 지나가면 급행, 운전 정거장만 지나가면 일반', () => {
    const t = (h: number, m: number, s = 0) => new Date(Date.UTC(1899, 11, 30, h, m, s));
    const grid = {
      name: '시험_평일_상',
      rows: [
        ['조정안'],
        ['시발역', '가', '가', '나'],
        ['종착역', '라', '라', '라'],
        ['열차번호', 'K2', 'K4', 'S6'],
        ['가', '', '', ''],
        [null, t(6, 0), t(7, 0), null],
        ['나', t(6, 3), '', ''], // K4 는 나를 통과(급행)
        [null, t(6, 3, 30), t(7, 2), t(8, 0)],
        ['신호장', '', '', ''], // 아무도 서지 않는 운전 정거장
        [null, t(6, 5), t(7, 4), t(8, 2)],
        ['라', t(6, 10), t(7, 8), t(8, 7)],
        [null, null, null, null],
      ],
    } as unknown as Parameters<typeof parseDiagramGrid>[0];
    const pieces: RawPiece[] = [];
    parseDiagramGrid(grid, { route: '시험', holiday: false, direction: 'up' }, 'f [s]', pieces, new Map());
    expect(pieces.map((p) => [p.train_no, p.run_type, p.origin_raw, p.dest_raw])).toEqual([
      ['K2', 'local', '가', '라'],
      ['K4', 'express', '가', '라'],
      ['S6', 'local', '나', '라'],
    ]);
    expect(pieces[1]!.stops).toEqual([
      { name: '가', arr: null, dep: 25200 },
      { name: '나', arr: 25320, dep: 25320, pass: true },
      { name: '신호장', arr: 25440, dep: 25440, pass: true },
      { name: '라', arr: 25680, dep: null },
    ]);
    // S6: 첫 정거장(나)은 출발만 있어도 정차
    expect(pieces[2]!.stops[0]).toEqual({ name: '나', arr: null, dep: 28800 });
    expect(pieces[0]).toMatchObject({ days: { days: 31 }, direction: 'up', route_code: '시험' });
  });
});

describe('코레일 관광열차 시각표(parse-korail-tour)', () => {
  it('제목의 요일: 범위(월요일을 넘겨 도는 것 포함)와 요일로 옮길 수 없는 조건', async () => {
    const { tourDays, tourTitle } = await import('../src/train/parse-korail-tour');
    expect(tourDays('목~일')).toBe(8 + 16 + 32 + 64);
    expect(tourDays('목~월')).toBe(8 + 16 + 32 + 64 + 1);
    expect(tourDays('2·7일 장날')).toBeNull();
    expect(tourTitle('남도해양열차(경전선)(금~일)')).toMatchObject({
      name: '남도해양열차(경전선)',
      days: 16 + 32 + 64,
    });
    expect(tourTitle('정선아리랑열차(2·7일 장날, 토~일)')).toMatchObject({
      name: '정선아리랑열차',
      days: 32 + 64,
      extra: ['2·7일 장날'],
    });
    expect(tourTitle('강릉')).toBeNull();
  });

  it('열차별 표: 같은 세 칸 아래에 이어지는 표는 위 제목을 따르고, 합친 칸의 되풀이는 한 번만 읽는다', async () => {
    const { parseTourGrid } = await import('../src/train/parse-korail-tour');
    const t = (h: number, m: number) => new Date(Date.UTC(1899, 11, 30, h, m));
    const rows: unknown[][] = [
      ['백두대간협곡열차(목~월)', '백두대간협곡열차(목~월)', '백두대간협곡열차(목~월)'],
      ['#2511(영주→철암)', '#2511(영주→철암)', '#2511(영주→철암)'],
      ['역명', '도착', '출발'],
      ['영주', null, '08:30'],
      ['분천', t(9, 38), t(9, 59)],
      ['철암', t(11, 5), null],
      ['#2512(철암→분천)', '#2512(철암→분천)', '#2512(철암→분천)'],
      ['역명', '도착', '출발'],
      ['철암', null, t(11, 35)],
      ['분천', t(12, 39), null],
    ];
    const pieces: RawPiece[] = [];
    const warnings = new Map<string, string[]>();
    parseTourGrid({ name: '열차시각', rows }, 'f [열차시각]', pieces, warnings);
    expect(
      pieces.map((p) => [p.train_no, p.route_code, p.days?.days, p.stops.length, p.origin_raw, p.dest_raw]),
    ).toEqual([
      ['2511', '백두대간협곡열차', 121, 3, '영주', '철암'],
      ['2512', '백두대간협곡열차', 121, 2, '철암', '분천'],
    ]);
    expect(pieces[0]!.stops[1]).toEqual({ name: '분천', arr: 9 * 3600 + 38 * 60, dep: 9 * 3600 + 59 * 60 });
    expect(warnings.size).toBe(0);
  });
});
