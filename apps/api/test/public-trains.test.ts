/**
 * 열차 단위 시간표의 공개 읽기 모델(0075~0077, ST-1~ST-36): 운행 노선 상세 운행구간·열차 엔드포인트·역 그룹 시간표(trips ↔ legacy_sets).
 * 픽스처 노선: 시험 1호선 가(a)–나(b)–다(c), 시험 2호선 가(a)–마(e). 데이터 판 둘(옛·현재)과 열차 운행은 SQL 로(기계적 데이터 경로).
 */
import {
  publicNumberSearchSchema,
  publicSearchSchema,
  publicServiceDetailSchema,
  publicStationDetailSchema,
  publicTimetableSchema,
  publicTrainSchema,
} from '@k-raildex/contracts';
import { applyChangeset, ensureServiceUser } from '@k-raildex/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { startApp, type TestApp } from './helpers';

let t: TestApp;
const get = (url: string) => t.app.inject({ method: 'GET', url });

async function ok<S extends z.ZodType>(url: string, schema: S): Promise<z.infer<S>> {
  const r = await get(url);
  expect(r.statusCode, `${url}: ${r.body.slice(0, 300)}`).toBe(200);
  const parsed = schema.safeParse(r.json());
  if (!parsed.success) throw new Error(`${url}: ${JSON.stringify(parsed.error.issues.slice(0, 3))}`);
  return parsed.data;
}

const SRC = 'src-fixture-notice';
const src = [{ source_id: SRC }];
const D = '2026-12-01';

beforeAll(async () => {
  t = await startApp();
  const c = t.fx.client;
  const author = await ensureServiceUser(c, 'system', 'test');
  await applyChangeset(c, {
    title: '열차 시험',
    origin: 'admin_edit',
    author_id: author,
    ops: [
      {
        op: 'create',
        entity_type: 'train_class',
        data: { id: 'tc-fx-rapid', name_ko: '시험 쾌속', tier: 'express', checked_at: D, sources: src },
      },
      {
        op: 'create',
        entity_type: 'rolling_stock_model',
        data: { id: 'rsm-fx-emu', name_ko: '시험 전동차', operator_id: 'op-fx-metro', checked_at: D, sources: src },
      },
      // 1호선 상행 = 다(c) 방면(ST-26)
      { op: 'update', entity_type: 'service', id: 'svc-fx-one', data: { up_line_station_id: 'ls-fx-one--fx-c' } },
      {
        op: 'create',
        entity_type: 'service',
        data: {
          id: 'svc-fx-axis',
          name_ko: '시험 노선축',
          kind: 'intercity',
          status: 'operating',
          lines: ['line-fx-two', 'line-fx-one'],
          checked_at: D,
          sources: src,
        },
      },
      {
        op: 'create',
        entity_type: 'train_number_range',
        data: {
          id: 'tnr-fx-axis',
          operator_id: 'op-fx-metro',
          range_from: 200,
          range_to: 299,
          group: 'intercity',
          route_text: '마~다',
          service_ids: ['svc-fx-axis'],
          checked_at: D,
          sources: src,
        },
      },
      {
        op: 'update',
        entity_type: 'operator',
        id: 'op-fx-metro',
        data: {
          train_notes: [
            {
              train_no: '201',
              kind: 'first_run',
              date: { value: '2020-01-01', precision: 'day' },
              text: '첫 운행',
              source_id: SRC,
            },
          ],
          train_relations: [{ train_no: '9201', related_train_no: '201', kind: 'coupled', source_id: SRC }],
        },
      },
    ],
  });
  await c.query(
    `INSERT INTO timetable_edition (id, operator_id, scope, valid_from, valid_to, valid_basis, data_as_of, title, source_id)
     VALUES ('tte-fx-old', 'op-fx-metro', 'fx_metro', '2010-01-01', '2019-12-31', 'data_as_of', '2010-01-01', '옛 판', $1),
            ('tte-fx-now', 'op-fx-metro', 'fx_metro', '2020-01-01', NULL, 'revision', NULL, '시험 시간표 2020.1.1 개정', $1)`,
    [SRC],
  );
  const trip = async (
    edition: string,
    no: string,
    service: string,
    days: number,
    daysRaw: string,
    stops: [string, number | null, number | null][],
    extra: { run_type?: string; via?: string[]; cls?: string; rsm?: string } = {},
  ) => {
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO train_trip (edition_id, operator_id, train_no, service_id, via_service_ids, train_class_id, rolling_stock_model_id,
                               run_type, days, days_raw)
       VALUES ($1, 'op-fx-metro', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        edition,
        no,
        service,
        extra.via ?? [],
        extra.cls ?? null,
        extra.rsm ?? null,
        extra.run_type ?? 'local',
        days,
        daysRaw,
      ],
    );
    for (const [i, [ls, arr, dep]] of stops.entries())
      await c.query(
        `INSERT INTO train_trip_stop (trip_id, seq, line_station_id, raw_name, arr_sec, dep_sec) VALUES ($1, $2, $3, $3, $4, $5)`,
        [rows[0]!.id, i + 1, ls, arr, dep],
      );
  };
  // 1호선: 101 평일·휴일 두 운행(가 → 다), 103 하행(다 → 가, 토·일·공휴일), 105 급행(나 통과), 107 나 → 다(기점만 다름)
  await trip('tte-fx-now', '101', 'svc-fx-one', 31, '평일', [
    ['ls-fx-one--fx-a', null, 21600],
    ['ls-fx-one--fx-b', 21750, 21780],
    ['ls-fx-one--fx-c', 22200, null],
  ]);
  await trip('tte-fx-now', '101', 'svc-fx-one', 192, '휴일', [
    ['ls-fx-one--fx-a', null, 25200],
    ['ls-fx-one--fx-b', 25350, 25380],
    ['ls-fx-one--fx-c', 25800, null],
  ]);
  await trip('tte-fx-now', '103', 'svc-fx-one', 224, '토요일+휴일', [
    ['ls-fx-one--fx-c', null, 23400],
    ['ls-fx-one--fx-b', 23700, 23730],
    ['ls-fx-one--fx-a', 24000, null],
  ]);
  await trip(
    'tte-fx-now',
    '105',
    'svc-fx-one',
    31,
    '평일',
    [
      ['ls-fx-one--fx-a', null, 22800],
      ['ls-fx-one--fx-c', 23280, null],
    ],
    { run_type: 'express', cls: 'tc-fx-rapid', rsm: 'rsm-fx-emu' },
  );
  await trip('tte-fx-now', '107', 'svc-fx-one', 17, '월금', [
    ['ls-fx-one--fx-b', null, 30000],
    ['ls-fx-one--fx-c', 30300, null],
  ]);
  // 노선축(간선): 201 마 → 가(2호선) → … 아니고, 다 → 가(1호선) → 마(2호선) — 경로 1호선 > 가 > 2호선, 1호선 경유 열차
  await trip(
    'tte-fx-now',
    '201',
    'svc-fx-axis',
    255,
    '매일',
    [
      ['ls-fx-one--fx-c', null, 36000],
      ['ls-fx-one--fx-a', 36600, 36660],
      ['ls-fx-two--fx-e', 37200, null],
    ],
    { via: ['svc-fx-one'], cls: 'tc-fx-rapid' },
  );
  // 옛 판 201(개정 이력)
  await trip('tte-fx-old', '201', 'svc-fx-axis', 31, '평일', [
    ['ls-fx-one--fx-c', null, 3600],
    ['ls-fx-two--fx-e', 4800, null],
  ]);
  await c.query(`SELECT refresh_trip_path()`);
});
afterAll(async () => t?.close());

describe('운행 노선 상세: 판·운행구간·경유 열차', () => {
  it('운행구간을 방향·종점·운행유형으로 묶고 이름을 만든다(도시철도 — 기점은 목록, 열차 목록 없음)', async () => {
    const s = await ok('/v1/public/services/svc-fx-one', publicServiceDetailSchema);
    expect(s.timetable_editions.map((e) => [e.id, e.valid_basis, e.operator.id])).toEqual([
      ['tte-fx-now', 'revision', 'op-fx-metro'],
    ]);
    expect(
      s.routes.map((r) => [
        r.direction,
        r.label,
        r.trip_count,
        r.weekday_trip_count,
        r.holiday_trip_count,
        r.first_time,
      ]),
    ).toEqual([
      // 도시철도는 방향·종점·운행유형으로 묶는다(기점 가·나 → "다행" 한 줄), 평일 횟수 많은 순
      ['up', '다행', 3, 2, 1, '06:00'],
      ['up', '다행 급행', 1, 1, 0, '06:20'],
      ['down', '가행', 1, 0, 1, '06:30'],
    ]);
    expect(s.routes[0]!.origins.map((o) => o.name_ko)).toEqual(['가', '나']);
    const exp = s.routes.find((r) => r.run_type === 'express')!;
    expect(exp.train_classes).toEqual([{ id: 'tc-fx-rapid', name_ko: '시험 쾌속' }]);
    expect(exp.lines.map((l) => l.id)).toEqual(['line-fx-one']);
    expect(s.routes.every((r) => r.trains === null)).toBe(true);
    expect(s.via_trains).toEqual([
      {
        operator: { id: 'op-fx-metro', name_ko: '시험교통공사' },
        train_no: '201',
        service: { id: 'svc-fx-axis', name_ko: '시험 노선축' },
        origin: { id: 'stn-fx-c', name_ko: '다' },
        dest: { id: 'stn-fx-e', name_ko: '마' },
        first_time: '10:00',
      },
    ]);
    expect(s.sources.some((x) => x.source_id === SRC)).toBe(true);
  });

  it('간선 운행 노선은 운행구간마다 열차번호 목록, 경로 노선', async () => {
    const s = await ok('/v1/public/services/svc-fx-axis', publicServiceDetailSchema);
    expect(s.routes).toHaveLength(1);
    expect(s.routes[0]).toMatchObject({
      label: '마행',
      is_major_path: true,
      path_key: 'line-fx-one>line-fx-two',
      trains: [{ operator_id: 'op-fx-metro', train_no: '201', first_time: '10:00' }],
    });
    expect(s.routes[0]!.lines.map((l) => l.id)).toEqual(['line-fx-one', 'line-fx-two']);
    expect(s.via_trains).toEqual([]);
  });
});

describe('열차 엔드포인트', () => {
  it('현재 판 운행(정차·경로·번호대·등급·차량 형식), 개정 이력, 메모·관계', async () => {
    const tr = await ok('/v1/public/trains/fx-metro/201', publicTrainSchema);
    expect(tr.operator).toEqual({ id: 'op-fx-metro', name_ko: '시험교통공사' });
    expect(tr.trips).toHaveLength(1);
    const trip = tr.trips[0]!;
    expect(trip.edition.id).toBe('tte-fx-now');
    expect(trip.days).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'holiday']);
    expect(trip.train_class).toEqual({ id: 'tc-fx-rapid', name_ko: '시험 쾌속' });
    expect(trip.rolling_stock_model).toBeNull();
    expect(trip.service).toEqual({ id: 'svc-fx-axis', name_ko: '시험 노선축' });
    expect(trip.via_services).toEqual([{ id: 'svc-fx-one', name_ko: '시험 1호선 전철' }]);
    expect(trip.stops.map((s) => [s.station_id, s.arr_time, s.dep_time, s.dep_minute])).toEqual([
      ['stn-fx-c', null, '10:00:00', 600],
      ['stn-fx-a', '10:10:00', '10:11:00', 611],
      ['stn-fx-e', '10:20:00', null, null],
    ]);
    expect(trip.path).toMatchObject({
      path_key: 'line-fx-one>line-fx-two',
      changes: [{ from: { id: 'stn-fx-a', name_ko: '가' }, to: { id: 'stn-fx-e', name_ko: '마' } }],
    });
    expect(trip.number_ranges.map((r) => r.id)).toEqual(['tnr-fx-axis']);
    expect(tr.history).toEqual([
      expect.objectContaining({
        edition: expect.objectContaining({ id: 'tte-fx-old', valid_to: '2019-12-31' }),
        days: ['mon', 'tue', 'wed', 'thu', 'fri'],
        first_time: '01:00',
        stop_count: 2,
      }),
    ]);
    expect(tr.notes).toEqual([
      { kind: 'first_run', date: { value: '2020-01-01', precision: 'day' }, text: '첫 운행', source_id: SRC },
    ]);
    // 관계는 반대쪽 번호에서도 보인다
    expect(tr.relations).toMatchObject([{ related_train_no: '9201', kind: 'coupled' }]);
    expect(tr.sources.map((s) => s.source_id)).toEqual([SRC]);
  });

  it('같은 번호가 요일마다 다르면 운행 여럿, 차량 형식', async () => {
    const tr = await ok('/v1/public/trains/fx-metro/101', publicTrainSchema);
    expect(tr.trips.map((x) => [x.days_raw, x.first_time])).toEqual([
      ['평일', '06:00'],
      ['휴일', '07:00'],
    ]);
    expect(tr.trips[1]!.days).toEqual(['sun', 'holiday']);
    const e = await ok('/v1/public/trains/fx-metro/105', publicTrainSchema);
    expect(e.trips[0]!.rolling_stock_model).toEqual({ id: 'rsm-fx-emu', name_ko: '시험 전동차' });
    expect(e.trips[0]!.run_type).toBe('express');
  });

  it('메모·관계만 있는 번호는 200, 아무것도 없으면 404, 잘못된 번호는 400', async () => {
    const r = await ok('/v1/public/trains/fx-metro/9201', publicTrainSchema);
    expect(r.trips).toEqual([]);
    expect(r.relations).toMatchObject([{ related_train_no: '201' }]);
    expect((await get('/v1/public/trains/fx-metro/999')).statusCode).toBe(404);
    expect((await get('/v1/public/trains/nope/101')).statusCode).toBe(404);
    expect((await get('/v1/public/trains/fx-metro/1%2001')).statusCode).toBe(400);
  });

  it('번호 찾기: 운영기관 없이 번호만으로 현재 판 열차를 찾는다(P-1)', async () => {
    const r = await ok('/v1/public/numbers/search?n=201', publicNumberSearchSchema);
    expect(r.trains).toMatchObject([
      {
        operator: { id: 'op-fx-metro' },
        train_no: '201',
        train_class: { id: 'tc-fx-rapid' },
        service: { id: 'svc-fx-axis' },
        origin: { id: 'stn-fx-c' },
        dest: { id: 'stn-fx-e' },
        first_time: '10:00',
      },
    ]);
    // 앞의 0 은 무시, 없는 번호·영문이 아닌 접두는 빈 목록
    expect((await ok('/v1/public/numbers/search?n=0201', publicNumberSearchSchema)).trains).toHaveLength(1);
    expect((await ok('/v1/public/numbers/search?n=999', publicNumberSearchSchema)).trains).toEqual([]);
    expect((await ok('/v1/public/numbers/search?n=K201', publicNumberSearchSchema)).trains).toEqual([]);
  });

  it('통합 검색: 열차 등급 이름과 열차번호(P-8), LIKE 특수문자는 글자 그대로(P-7)', async () => {
    const q = (s: string) => ok(`/v1/public/search?q=${encodeURIComponent(s)}`, publicSearchSchema);
    const cls = await t.fx.client.query<{ name_ko: string }>(
      `SELECT name_ko FROM train_class WHERE id = 'tc-fx-rapid'`,
    );
    const name = cls.rows[0]!.name_ko;
    expect((await q(name)).items.find((i) => i.type === 'train_class')).toMatchObject({
      id: 'tc-fx-rapid',
      url_path: '/train-classes/#tc-fx-rapid',
    });
    const byNo = (await q('201')).items.filter((i) => i.type === 'train');
    expect(byNo).toMatchObject([{ id: 'op-fx-metro:201', name: `${name} 201`, url_path: '/trains/fx-metro/201/' }]);
    expect((await q(`${name} 201`)).items.filter((i) => i.type === 'train')).toHaveLength(1);
    expect((await q('없는등급 201')).items.filter((i) => i.type === 'train')).toEqual([]);
    expect((await q('%')).items).toEqual([]);
    expect((await q('_')).items).toEqual([]);
  });
});

describe('역 그룹 시간표: 현재 판 열차 운행에서 계산(ST-3)', () => {
  it('상세 요약: 열차 자료가 있는 정거장만(1호선)', async () => {
    const a = await ok('/v1/public/stations/stn-fx-a', publicStationDetailSchema);
    expect(a.timetable_sources.map((x) => [x.line_station_id, x.kind, x.editions.map((e) => e.id)])).toEqual([
      ['ls-fx-one--fx-a', 'trips', ['tte-fx-now']],
    ]);
    expect(
      a.timetables.map((x) => [
        x.kind,
        x.line_station_id,
        x.service_id,
        x.direction,
        x.day_type,
        x.count,
        x.first_minute,
      ]),
    ).toEqual([
      ['trips', 'ls-fx-one--fx-a', 'svc-fx-one', 'up', 'weekday', 2, 360],
      ['trips', 'ls-fx-one--fx-a', 'svc-fx-one', 'up', 'holiday', 1, 420],
      ['trips', 'ls-fx-one--fx-a', 'svc-fx-axis', 'unknown', 'weekday', 1, 611],
      ['trips', 'ls-fx-one--fx-a', 'svc-fx-axis', 'unknown', 'saturday', 1, 611],
      ['trips', 'ls-fx-one--fx-a', 'svc-fx-axis', 'unknown', 'holiday', 1, 611],
    ]);
    expect(a.timetables.find((x) => x.kind === 'trips')!.edition_id).toBe('tte-fx-now');
  });

  it('전체 시간표: 열차번호·종착·운행유형·등급, 요일 일부만이면 메모', async () => {
    const tt = await ok('/v1/public/timetable/stn-fx-a', publicTimetableSchema);
    const wk = tt.sets.find((s) => s.set_id === 'trips-ls-fx-one--fx-a-svc-fx-one-up-weekday')!;
    expect(wk.entries).toEqual([
      {
        minute: 360,
        dest_name: '다',
        dest_station_id: 'stn-fx-c',
        train_no: '101',
        note: null,
        operator_id: 'op-fx-metro',
        run_type: 'local',
        train_class: null,
      },
      {
        minute: 380,
        dest_name: '다',
        dest_station_id: 'stn-fx-c',
        train_no: '105',
        note: null,
        operator_id: 'op-fx-metro',
        run_type: 'express',
        train_class: { id: 'tc-fx-rapid', name_ko: '시험 쾌속' },
      },
    ]);
    // 종착(다)에서는 발차가 없고, 107(월·금)은 나에서
    const b = await ok('/v1/public/timetable/stn-fx-b', publicTimetableSchema);
    const bw = b.sets.find((s) => s.service_id === 'svc-fx-one' && s.direction === 'up' && s.day_type === 'weekday')!;
    expect(bw.entries.map((e) => [e.train_no, e.minute, e.note])).toEqual([
      ['101', 363, null],
      ['107', 500, '월·금만'],
    ]);
    expect(tt.sets.every((s) => s.kind === 'trips')).toBe(true);
  });
});
