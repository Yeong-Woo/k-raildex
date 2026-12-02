/**
 * 관리 API 열차 탭(ST-37)·역 그룹 시간표 탭(ST-38): 목록 필터(문제 있음 포함)·상세·정거장 후보·원문 역명 별칭 제안(draft)·
 * 역 그룹 시간표(새/옛 대조)·품질 규칙 X-trip-*.
 * 픽스처 노선: 시험 1호선 가(a)–나(b)–다(c), 시험 2호선 가(a)–마(e). 판·열차 운행·옛 역별 시간표는 SQL 로(기계적 데이터 경로).
 */
import {
  adminStationTimetableSchema,
  adminStopCandidatesSchema,
  adminTrainDetailSchema,
  adminTrainListSchema,
} from '@k-raildex/contracts';
import { applyChangeset, ensureServiceUser } from '@k-raildex/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { startApp, type TestApp } from './helpers';

let t: TestApp;
const SRC = 'src-fixture-notice';
const D = '2026-12-01';

async function ok<S extends z.ZodType>(url: string, schema: S): Promise<z.infer<S>> {
  const r = await t.app.inject({ method: 'GET', url });
  expect(r.statusCode, `${url}: ${r.body.slice(0, 300)}`).toBe(200);
  const parsed = schema.safeParse(r.json());
  if (!parsed.success) throw new Error(`${url}: ${JSON.stringify(parsed.error.issues.slice(0, 3))}`);
  return parsed.data;
}
const trainNos = (l: { items: { train_no: string }[] }) => l.items.map((i) => i.train_no);

beforeAll(async () => {
  t = await startApp();
  const c = t.fx.client;
  const author = await ensureServiceUser(c, 'system', 'test');
  await applyChangeset(c, {
    title: '열차 탭 시험',
    origin: 'admin_edit',
    author_id: author,
    ops: [
      { op: 'update', entity_type: 'service', id: 'svc-fx-one', data: { up_line_station_id: 'ls-fx-one--fx-c' } },
      {
        op: 'create',
        entity_type: 'train_class',
        data: {
          id: 'tc-fx-rapid',
          name_ko: '시험 쾌속',
          tier: 'express',
          checked_at: D,
          sources: [{ source_id: SRC }],
        },
      },
      {
        op: 'create',
        entity_type: 'train_number_range',
        data: {
          id: 'tnr-fx-one',
          operator_id: 'op-fx-metro',
          range_from: 100,
          range_to: 199,
          group: 'metro',
          service_ids: ['svc-fx-one'],
          checked_at: D,
          sources: [{ source_id: SRC }],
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
    service: string | null,
    days: number,
    daysRaw: string,
    stops: [string | null, string, number | null, number | null][],
    cls: string | null = null,
  ) => {
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO train_trip (edition_id, operator_id, train_no, service_id, train_class_id, run_type, days, days_raw, source_ref)
       VALUES ($1, 'op-fx-metro', $2, $3, $4, 'local', $5, $6, '시트1') RETURNING id`,
      [edition, no, service, cls, days, daysRaw],
    );
    for (const [i, [ls, raw, arr, dep]] of stops.entries())
      await c.query(
        `INSERT INTO train_trip_stop (trip_id, seq, line_station_id, raw_name, arr_sec, dep_sec) VALUES ($1, $2, $3, $4, $5, $6)`,
        [rows[0]!.id, i + 1, ls, raw, arr, dep],
      );
  };
  const abc = (base: number): [string | null, string, number | null, number | null][] => [
    ['ls-fx-one--fx-a', '가', null, base],
    ['ls-fx-one--fx-b', '나', base + 150, base + 180],
    ['ls-fx-one--fx-c', '다', base + 600, null],
  ];
  // 101 평일·휴일 / 102 = 101 평일과 같은 정차·시각(중련 후보) / 103 하행, 가운데 정차 미해석 / 105 운행 노선 미배정 / 9001 번호대 없음
  await trip('tte-fx-now', '101', 'svc-fx-one', 31, '평일', abc(21600), 'tc-fx-rapid');
  await trip('tte-fx-now', '101', 'svc-fx-one', 192, '휴일', abc(25200), 'tc-fx-rapid');
  await trip('tte-fx-now', '102', 'svc-fx-one', 31, '평일', abc(21600));
  await trip('tte-fx-now', '103', 'svc-fx-one', 224, '토요일+휴일', [
    ['ls-fx-one--fx-c', '다', null, 23400],
    [null, '나역앞', 23700, 23730],
    ['ls-fx-one--fx-a', '가', 24000, null],
  ]);
  await trip('tte-fx-now', '105', null, 31, '평일', abc(30000));
  await trip('tte-fx-now', '9001', 'svc-fx-one', 32, '토요일', abc(40000));
  await trip('tte-fx-old', '101', 'svc-fx-one', 31, '평일', abc(3600));
  await c.query(`SELECT refresh_trip_path()`);
  // 옛 역별 시간표(가, 1호선 정거장): 평일은 방향 표기가 'down'(새 자료는 운행 노선 기준 up) — 분이 겹쳐 짝이 된다, 휴일은 방향이 같다
  await c.query(
    `INSERT INTO timetable_set (id, station_id, line_station_id, service_id, route_code, day_type, direction, direction_label, source_id)
     VALUES ('tt-fx-a-wd', 'stn-fx-a', 'ls-fx-one--fx-a', 'svc-fx-one', 'R1', 'weekday', 'down', '다 방면', $1),
            ('tt-fx-a-ho', 'stn-fx-a', 'ls-fx-one--fx-a', 'svc-fx-one', 'R1', 'holiday', 'up', '다 방면', $1),
            ('tt-fx-a-two', 'stn-fx-a', 'ls-fx-two--fx-a', NULL, 'R2', 'weekday', 'down', '마 방면', $1)`,
    [SRC],
  );
  await c.query(
    `INSERT INTO timetable_entry (set_id, minute, dest_name, train_no, ord)
     VALUES ('tt-fx-a-wd', 360, '다', '', 1), ('tt-fx-a-wd', 360, '다', '', 2), ('tt-fx-a-wd', 361, '다', '', 3),
            ('tt-fx-a-ho', 420, '다', '', 1), ('tt-fx-a-two', 310, '마', '', 1)`,
  );
});
afterAll(async () => t?.close());

describe('열차 목록', () => {
  it('기본 = 오늘 유효한 판, 운영기관 + 열차번호로 묶고 열차번호 자연 순서', async () => {
    const l = await ok('/v1/admin/trains', adminTrainListSchema);
    expect(l.edition_ids).toEqual(['tte-fx-now']);
    expect(trainNos(l)).toEqual(['101', '102', '103', '105', '9001']);
    const r101 = l.items[0]!;
    expect(r101.trip_count).toBe(2);
    expect(r101.trips.map((x) => x.days_label)).toEqual(['평일', '일·공휴일']);
    expect(r101.trips[0]).toMatchObject({
      origin: { id: 'stn-fx-a' },
      dest: { id: 'stn-fx-c' },
      first_time: '06:00',
      stop_count: 3,
      train_class: { id: 'tc-fx-rapid' },
      direction: 'up',
    });
    expect(r101.problems.coupling_with).toEqual(['102']);
  });

  it('필터: 판 all · 운행 노선 · 등급 · 열차번호 검색', async () => {
    const all = await ok('/v1/admin/trains?edition=all', adminTrainListSchema);
    expect(all.items.find((i) => i.train_no === '101')!.trip_count).toBe(3);
    expect(trainNos(await ok('/v1/admin/trains?service_id=svc-fx-one', adminTrainListSchema))).not.toContain('105');
    expect(trainNos(await ok('/v1/admin/trains?train_class_id=tc-fx-rapid', adminTrainListSchema))).toEqual(['101']);
    expect(trainNos(await ok('/v1/admin/trains?q=90', adminTrainListSchema))).toEqual(['9001']);
    const r = await t.app.inject({ method: 'GET', url: '/v1/admin/trains?edition=tte-none' });
    expect(r.statusCode).toBe(404);
  });

  it('문제 있음 필터: 미해석 정차·운행 노선 미배정·번호대 없음·중련 후보', async () => {
    const f = async (p: string) => trainNos(await ok(`/v1/admin/trains?problem=${p}`, adminTrainListSchema));
    expect(await f('unresolved_stop')).toEqual(['103']);
    expect(await f('no_service')).toEqual(['105']);
    expect(await f('no_number_range')).toEqual(['9001']);
    expect(await f('coupling')).toEqual(['101', '102']);
    expect(await f('any')).toEqual(['101', '102', '103', '105', '9001']);
  });
});

describe('열차 상세', () => {
  it('판별 운행(최신 판 먼저)·원문·정차·경로·번호대', async () => {
    const d = await ok('/v1/admin/trains/op-fx-metro/101', adminTrainDetailSchema);
    expect(d.editions.map((e) => [e.edition.id, e.edition.state, e.trips.length])).toEqual([
      ['tte-fx-now', 'current', 2],
      ['tte-fx-old', 'past', 1],
    ]);
    const trip = d.editions[0]!.trips[0]!;
    expect(trip.days_raw).toBe('평일');
    expect(trip.source_ref).toBe('시트1');
    expect(trip.stops[1]).toMatchObject({ raw_name: '나', station: { id: 'stn-fx-b' }, arr_time: '06:02:30' });
    expect(trip.path?.lines.map((l) => l.id)).toEqual(['line-fx-one']);
    expect(trip.number_ranges.map((r) => r.id)).toEqual(['tnr-fx-one']);
    expect((await t.app.inject({ method: 'GET', url: '/v1/admin/trains/op-fx-metro/777' })).statusCode).toBe(404);
  });

  it('미해석 정차 → 후보(운행 노선의 철도 노선 위 정거장, 이름 유사순) → 별칭 제안은 draft 로만 남는다', async () => {
    const d = await ok('/v1/admin/trains/op-fx-metro/103', adminTrainDetailSchema);
    const trip = d.editions[0]!.trips[0]!;
    expect(trip.problems.unresolved_stops).toBe(1);
    const stop = trip.stops[1]!;
    expect(stop).toMatchObject({ line_station_id: null, raw_name: '나역앞', pending_aliases: [] });

    const cand = await ok(`/v1/admin/trains/stop-candidates?trip_id=${trip.trip_id}&seq=2`, adminStopCandidatesSchema);
    expect(cand.source_id).toBe(SRC);
    expect(cand.items.map((i) => i.line_station_id).sort()).toEqual([
      'ls-fx-one--fx-a',
      'ls-fx-one--fx-b',
      'ls-fx-one--fx-c',
    ]);
    expect(cand.items[0]!.line_station_id).toBe('ls-fx-one--fx-b');

    const post = (body: Record<string, unknown>) =>
      t.app.inject({ method: 'POST', url: '/v1/admin/trains/stop-alias', payload: body });
    const r = await post({ trip_id: trip.trip_id, seq: 2, line_station_id: 'ls-fx-one--fx-b' });
    expect(r.statusCode, r.body).toBe(201);
    const { changeset_id, status } = r.json() as { changeset_id: string; status: string };
    expect(status).toBe('draft');

    const cs = await t.app.inject({ method: 'GET', url: `/v1/admin/changesets/${changeset_id}` });
    const body = cs.json() as { status: string; origin: string; ops: { payload: { data: { names: unknown[] } } }[] };
    expect(body.status).toBe('draft');
    expect(body.origin).toBe('admin_edit');
    expect(body.ops[0]!.payload.data.names).toContainEqual(
      expect.objectContaining({
        name: '나역앞',
        kind: 'source_raw',
        lang: 'ko',
        source_id: SRC,
        note: 'tte-fx-now 원문 역명',
      }),
    );
    // 반영되지 않았다
    const { rows } = await t.fx.client.query(
      `SELECT 1 FROM entity_name WHERE entity_id = 'ls-fx-one--fx-b' AND name = '나역앞'`,
    );
    expect(rows).toHaveLength(0);
    // 상세에 검수 대기 제안이 보이고, 같은 제안은 다시 내지 않는다
    const d2 = await ok('/v1/admin/trains/op-fx-metro/103', adminTrainDetailSchema);
    expect(d2.editions[0]!.trips[0]!.stops[1]!.pending_aliases).toEqual([
      { changeset_id, line_station_id: 'ls-fx-one--fx-b' },
    ]);
    expect((await post({ trip_id: trip.trip_id, seq: 2, line_station_id: 'ls-fx-one--fx-b' })).statusCode).toBe(409);
    // 이미 해석된 정차는 제안 불가
    expect((await post({ trip_id: trip.trip_id, seq: 1, line_station_id: 'ls-fx-one--fx-b' })).statusCode).toBe(409);
  });
});

describe('역 그룹 시간표', () => {
  it('정거장 × 운행 노선 × 방향 × 요일 구분 발차와 옛 세트 대조', async () => {
    const s = await ok('/v1/admin/stations/stn-fx-a/timetable', adminStationTimetableSchema);
    expect(s.edition_ids).toEqual(['tte-fx-now']);
    expect(s.editions.map((e) => e.id)).toEqual(['tte-fx-now', 'tte-fx-old']);
    const wd = s.groups.find(
      (g) => g.line_station_id === 'ls-fx-one--fx-a' && g.day_type === 'weekday' && g.service?.id === 'svc-fx-one',
    )!;
    expect(wd.direction).toBe('up');
    // 105(운행 노선 미배정)는 운행 노선 없는 묶음으로 따로, 103 은 가가 종착이라 발차 아님
    expect(wd.departures.map((d) => [d.minute, d.train_no])).toEqual([
      [360, '101'],
      [360, '102'],
    ]);
    expect(s.groups.some((g) => g.service === null && g.departures.some((d) => d.train_no === '105'))).toBe(true);

    const cmp = (day: string, ls = 'ls-fx-one--fx-a') =>
      s.compare.filter((x) => x.line_station_id === ls && x.day_type === day);
    // 평일: 옛 'down' ↔ 새 'up' 을 분 겹침으로 짝. 105(운행 노선 미배정 — 방향 미상)는 짝 없이 새 자료에만
    expect(cmp('weekday')).toEqual([
      expect.objectContaining({
        match: 'minutes',
        new_direction: 'up',
        legacy_direction: 'down',
        legacy_set_ids: ['tt-fx-a-wd'],
        new_count: 2,
        legacy_count: 3,
        legacy_only_minutes: [361],
        new_only_minutes: [],
      }),
      expect.objectContaining({ match: 'new_only', new_direction: 'unknown', new_only_minutes: [500] }),
    ]);
    expect(cmp('holiday')).toEqual([
      expect.objectContaining({ match: 'direction', new_count: 1, legacy_count: 1, legacy_only_minutes: [] }),
    ]);
    expect(cmp('weekday', 'ls-fx-two--fx-a')).toEqual([
      expect.objectContaining({ match: 'legacy_only', legacy_set_ids: ['tt-fx-a-two'], new_count: 0 }),
    ]);

    const old = await ok('/v1/admin/stations/stn-fx-a/timetable?edition=tte-fx-old', adminStationTimetableSchema);
    expect(old.groups.flatMap((g) => g.departures.map((d) => [d.minute, d.train_no]))).toEqual([[60, '101']]);
    expect((await t.app.inject({ method: 'GET', url: '/v1/admin/stations/stn-none/timetable' })).statusCode).toBe(404);
  });
});

describe('품질 규칙 X-trip-*', () => {
  it('열차 탭 문제 필터와 같은 대상, action_ref = 열차번호', async () => {
    const items = async (rule: string) => {
      const r = await t.app.inject({ method: 'GET', url: `/v1/admin/quality/${rule}` });
      expect(r.statusCode, r.body).toBe(200);
      return (r.json() as { items: { entity_type: string; entity_id: string; action_ref: string; detail: string }[] })
        .items;
    };
    const un = await items('X-trip-unresolved-stop');
    expect(un).toEqual([
      expect.objectContaining({ entity_type: 'operator', entity_id: 'op-fx-metro', action_ref: '103' }),
    ]);
    expect(un[0]!.detail).toContain('나역앞');
    expect((await items('X-trip-no-service')).map((i) => i.action_ref)).toEqual(['105']);
    expect((await items('X-trip-no-number-range')).map((i) => i.action_ref)).toEqual(['9001']);
    expect((await items('X-trip-coupling-candidate')).map((i) => i.action_ref)).toEqual(['101']);
    const summary = await t.app.inject({ method: 'GET', url: '/v1/admin/quality' });
    const rules = (summary.json() as { rules: { id: string; count: number }[] }).rules;
    expect(rules.find((r) => r.id === 'X-trip-coupling-candidate')?.count).toBe(1);
  });

  it('열차 관계를 기록하면 중련 후보에서 빠진다', async () => {
    const op = await t.app.inject({ method: 'GET', url: '/v1/admin/operator/op-fx-metro' });
    const { version } = op.json() as { version: number };
    const r = await t.app.inject({
      method: 'PATCH',
      url: '/v1/admin/operator/op-fx-metro',
      headers: { 'if-match': String(version) },
      payload: { train_relations: [{ train_no: '101', related_train_no: '102', kind: 'coupled', source_id: SRC }] },
    });
    expect(r.statusCode, r.body).toBe(200);
    const l = await ok('/v1/admin/trains?problem=coupling', adminTrainListSchema);
    expect(l.items).toEqual([]);
  });
});
