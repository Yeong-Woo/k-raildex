/** 운행 노선 재설계(0075, ST-1~ST-27): 차량 형식·운행 노선 대응표·운행구간 이름·열차 메모(적용기) + 열차 운행 뷰(기계적 데이터) */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { applyChangeset, ensureServiceUser, fixtureOps, readEntity, type Op } from '../src';

let fx: FreshDb;
let db: pg.Client;
let author: string;
const apply = (ops: Op[]) => applyChangeset(db, { title: '시험', origin: 'admin_edit', author_id: author, ops });
const src = [{ source_id: 'src-fixture-notice' }];

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
});
afterAll(async () => fx?.close());

describe('사실(도메인 적용기)', () => {
  it('차량 형식을 만들고 운행 노선에 상행 방면·대응표·운행구간 이름, 운영기관에 열차 메모·관계를 둔다', async () => {
    await apply([
      {
        op: 'create',
        entity_type: 'rolling_stock_model',
        data: {
          id: 'rsm-fx-emu',
          name_ko: '시험 전동차',
          operator_id: 'op-fx-metro',
          checked_at: '2026-12-01',
          sources: src,
        },
      },
      {
        op: 'update',
        entity_type: 'service',
        id: 'svc-fx-one',
        data: {
          up_line_station_id: 'ls-fx-one--fx-c',
          source_routes: [{ dataset_key: 'fx_ops', source_code: 'L1', label: '시험선' }],
          route_labels: [
            {
              direction: 'up',
              origin_station_id: 'stn-fx-a',
              dest_station_id: 'stn-fx-c',
              run_type: 'express',
              name_ko: '씨행 급행',
            },
          ],
        },
      },
      {
        op: 'update',
        entity_type: 'operator',
        id: 'op-fx-metro',
        data: {
          train_notes: [
            {
              train_no: '101',
              kind: 'first_run',
              date: { value: '2026-11-01', precision: 'day' },
              text: '첫 운행',
              source_id: 'src-fixture-notice',
            },
          ],
          train_relations: [
            { train_no: '101', related_train_no: '9101', kind: 'coupled', source_id: 'src-fixture-notice' },
          ],
        },
      },
    ]);
    expect(await readEntity(db, 'rolling_stock_model', 'rsm-fx-emu')).toMatchObject({
      name_ko: '시험 전동차',
      status: 'active',
    });
    const svc = await readEntity(db, 'service', 'svc-fx-one');
    expect(svc).toMatchObject({
      up_line_station_id: 'ls-fx-one--fx-c',
      source_routes: [{ dataset_key: 'fx_ops', source_code: 'L1', label: '시험선' }],
      route_labels: [{ direction: 'up', run_type: 'express', path_key: '', name_ko: '씨행 급행' }],
    });
    const op = await readEntity(db, 'operator', 'op-fx-metro');
    expect(op).toMatchObject({
      train_notes: [{ train_no: '101', kind: 'first_run', text: '첫 운행' }],
      train_relations: [{ train_no: '101', related_train_no: '9101', kind: 'coupled' }],
    });
  });

  it('같은 자료 키를 여러 운행 노선에 둘 수 있다(정차 정거장으로 고름, ST-15)', async () => {
    await apply([
      {
        op: 'create',
        entity_type: 'service',
        data: {
          id: 'svc-fx-dup',
          name_ko: '겹침',
          kind: 'metro',
          status: 'operating',
          source_routes: [{ dataset_key: 'fx_ops', source_code: 'L1' }],
          checked_at: '2026-12-01',
          sources: src,
        },
      },
    ]);
    const { rows } = await db.query(
      `SELECT service_id FROM service_source_route WHERE dataset_key = 'fx_ops' AND source_code = 'L1' ORDER BY 1`,
    );
    expect(rows.map((r) => r.service_id)).toEqual(['svc-fx-dup', 'svc-fx-one']);
  });
});

describe('기계적 데이터: 판·열차 운행 뷰', () => {
  beforeAll(async () => {
    await db.query(
      `INSERT INTO timetable_edition (id, operator_id, scope, valid_from, valid_basis, title, source_id)
       VALUES ('tte-fx-old', 'op-fx-metro', 'fx_metro', '2020-01-01', 'data_as_of', '옛 판', 'src-fixture-notice'),
              ('tte-fx-now', 'op-fx-metro', 'fx_metro', '2026-01-01', 'revision', '현재 판', 'src-fixture-notice')`,
    );
    await db.query(`UPDATE timetable_edition SET valid_to = '2025-12-31' WHERE id = 'tte-fx-old'`);
    const trip = async (edition: string, no: string, days: number, stops: [string, number][]) => {
      const { rows } = await db.query<{ id: number }>(
        `INSERT INTO train_trip (edition_id, operator_id, train_no, service_id, run_type, days, days_raw)
         VALUES ($1, 'op-fx-metro', $2, 'svc-fx-one', 'express', $3, '시험') RETURNING id`,
        [edition, no, days],
      );
      for (const [i, [ls, sec]] of stops.entries())
        await db.query(
          `INSERT INTO train_trip_stop (trip_id, seq, line_station_id, raw_name, arr_sec, dep_sec) VALUES ($1, $2, $3, $3, $4, $4)`,
          [rows[0]!.id, i + 1, ls, sec],
        );
      return rows[0]!.id;
    };
    // 101·9101: 같은 정차·시각(중련 후보), 평일만. 103: 반대 방향, 매일(공휴일 포함 255)
    await trip('tte-fx-now', '101', 31, [
      ['ls-fx-one--fx-a', 21600],
      ['ls-fx-one--fx-c', 22200],
    ]);
    await trip('tte-fx-now', '9101', 31, [
      ['ls-fx-one--fx-a', 21600],
      ['ls-fx-one--fx-c', 22200],
    ]);
    await trip('tte-fx-now', '103', 255, [
      ['ls-fx-one--fx-c', 25200],
      ['ls-fx-one--fx-a', 25800],
    ]);
    await trip('tte-fx-old', '101', 31, [
      ['ls-fx-one--fx-a', 3600],
      ['ls-fx-one--fx-c', 4200],
    ]);
    // 노선을 바꾸는 열차: 시험선 씨 → 둘째 선 이 — 경로 = line-fx-one > (씨~이 사이) > line-fx-two
    await trip('tte-fx-now', '105', 31, [
      ['ls-fx-one--fx-c', 30000],
      ['ls-fx-two--fx-e', 30600],
    ]);
    await db.query(`SELECT refresh_trip_path()`);
  });

  it('운행 노선 방향은 상행 방면 정거장으로 정하고 운행구간은 현재 판만 묶어 이름을 붙인다', async () => {
    const { rows } = await db.query(
      `SELECT direction, origin_station_id, dest_station_id, run_type, trip_count, label_ko
         FROM v_service_route WHERE service_id = 'svc-fx-one' AND dest_station_id <> 'stn-fx-e' ORDER BY direction`,
    );
    expect(rows).toEqual([
      {
        direction: 'down',
        origin_station_id: 'stn-fx-c',
        dest_station_id: 'stn-fx-a',
        run_type: 'express',
        trip_count: 1,
        label_ko: null,
      },
      {
        direction: 'up',
        origin_station_id: 'stn-fx-a',
        dest_station_id: 'stn-fx-c',
        run_type: 'express',
        trip_count: 2,
        label_ko: '씨행 급행',
      },
    ]);
  });

  it('요일 구분별 열차: 평일·토요일·일요일/공휴일(공휴일 날짜는 계산하지 않음)', async () => {
    const nos = async (t: string) =>
      (
        await db.query<{ train_no: string }>(
          `SELECT t.train_no FROM train_trip t WHERE t.id IN (SELECT trips_for_day_type($1)) ORDER BY t.train_no`,
          [t],
        )
      ).rows.map((r) => r.train_no);
    expect(await nos('weekday')).toEqual(['101', '103', '105', '9101']);
    expect(await nos('saturday')).toEqual(['103']);
    expect(await nos('holiday')).toEqual(['103']);
    const { rows } = await db.query(
      `SELECT trip_count, weekday_trip_count, saturday_trip_count, holiday_trip_count FROM v_service_route
        WHERE service_id = 'svc-fx-one' AND direction = 'down' AND dest_station_id = 'stn-fx-a'`,
    );
    expect(rows).toEqual([{ trip_count: 1, weekday_trip_count: 1, saturday_trip_count: 1, holiday_trip_count: 1 }]);
  });

  it('운행 경로 = 정차역 노선 순서, 바뀌는 자리는 앞뒤 정차역(0078 — 분기점에 역이 없어도 됨)', async () => {
    const { rows } = await db.query(
      `SELECT t.train_no, p.path_key, p.change_from_station_ids, p.change_to_station_ids FROM mv_trip_path p JOIN train_trip t ON t.id = p.trip_id
        WHERE t.edition_id = 'tte-fx-now' ORDER BY t.train_no`,
    );
    expect(rows).toEqual([
      { train_no: '101', path_key: 'line-fx-one', change_from_station_ids: [], change_to_station_ids: [] },
      { train_no: '103', path_key: 'line-fx-one', change_from_station_ids: [], change_to_station_ids: [] },
      {
        train_no: '105',
        path_key: 'line-fx-one>line-fx-two',
        change_from_station_ids: ['stn-fx-c'],
        change_to_station_ids: ['stn-fx-e'],
      },
      { train_no: '9101', path_key: 'line-fx-one', change_from_station_ids: [], change_to_station_ids: [] },
    ]);
  });

  it('중련 후보는 같은 판·같은 정차 시각의 열차 쌍', async () => {
    const { rows } = await db.query(`SELECT train_no, other_train_no FROM v_trip_coupling_candidate`);
    expect(rows).toEqual([{ train_no: '101', other_train_no: '9101' }]);
  });

  it('시간표 표의 정차 시각은 초 단위, 출발이 도착보다 앞설 수 없다', async () => {
    const { rows } = await db.query<{ id: number }>(`SELECT id FROM train_trip WHERE train_no = '103'`);
    await expect(
      db.query(
        `INSERT INTO train_trip_stop (trip_id, seq, raw_name, arr_sec, dep_sec) VALUES ($1, 9, '시험', 100, 50)`,
        [rows[0]!.id],
      ),
    ).rejects.toThrow();
  });
});

describe('운행 노선 병합(merge_service, ST-28·ST-30)', () => {
  it('철도 노선·출처·열차 운행을 옮기고 정차 패턴은 버리며 리다이렉트 없이 지운다', async () => {
    await apply([
      {
        op: 'create',
        entity_type: 'service',
        data: {
          id: 'svc-fx-axis',
          name_ko: '시험 노선축',
          kind: 'intercity',
          status: 'operating',
          lines: ['line-fx-two'],
          checked_at: '2026-12-01',
          sources: src,
        },
      },
    ]);
    await apply([{ op: 'merge_service', entity_type: 'service', id: 'svc-fx-one', into_id: 'svc-fx-axis' }]);
    const b = await readEntity(db, 'service', 'svc-fx-axis');
    expect(b).toMatchObject({
      lines: ['line-fx-two', 'line-fx-one'],
      stop_patterns: [],
      source_routes: [{ dataset_key: 'fx_ops', source_code: 'L1' }],
      route_labels: [{ name_ko: '씨행 급행' }],
    });
    const { rows } = await db.query(`SELECT DISTINCT service_id FROM train_trip`);
    expect(rows).toEqual([{ service_id: 'svc-fx-axis' }]);
    const gone = await db.query(`SELECT deleted_at IS NOT NULL AS deleted FROM service WHERE id = 'svc-fx-one'`);
    expect(gone.rows[0]).toEqual({ deleted: true });
    expect((await db.query(`SELECT count(*)::int AS n FROM id_redirect WHERE old_id = 'svc-fx-one'`)).rows[0]).toEqual({
      n: 0,
    });
    expect(
      (await db.query(`SELECT count(*)::int AS n FROM stop_pattern WHERE service_id = 'svc-fx-one'`)).rows[0],
    ).toEqual({ n: 0 });
  });
});

describe('같은 열차가 여러 판에 있으면 최신 자료만(0080, ST-24)', () => {
  it('기준일이 늦은 판의 운행이 남고 앞선 판의 같은 열차는 공개 운행에서 빠진다', async () => {
    await db.query(
      `INSERT INTO timetable_edition (id, operator_id, scope, valid_from, valid_basis, data_as_of, title, source_id)
       VALUES ('tte-fx-other', 'op-fx-metro', 'fx_other', '2026-06-01', 'data_as_of', '2026-06-01', '다른 기관 자료', 'src-fixture-notice')`,
    );
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO train_trip (edition_id, operator_id, train_no, run_type, days, days_raw)
       VALUES ('tte-fx-other', 'op-fx-metro', '103', 'local', 31, '평일'), ('tte-fx-other', 'op-fx-metro', '777', 'local', 31, '평일')
       RETURNING id`,
    );
    for (const r of rows)
      await db.query(
        `INSERT INTO train_trip_stop (trip_id, seq, line_station_id, raw_name, dep_sec) VALUES ($1, 1, 'ls-fx-one--fx-a', '가', 100)`,
        [r.id],
      );
    await db.query(`SELECT refresh_trip_path()`);
    // 103: tte-fx-now(기준일 없음 → 2026-01-01) < tte-fx-other(2026-06-01) → 앞선 판의 103 이 밀려난다
    const cur = await db.query<{ train_no: string; edition_id: string }>(
      `SELECT t.train_no, t.edition_id FROM v_trip_current c JOIN train_trip t ON t.id = c.trip_id
        WHERE t.train_no IN ('103', '777') ORDER BY 1, 2`,
    );
    expect(cur.rows).toEqual([
      { train_no: '103', edition_id: 'tte-fx-other' },
      { train_no: '777', edition_id: 'tte-fx-other' },
    ]);
  });
});

describe('발행 기관이 다른 판의 같은 열차는 정차 기록이 온전한 쪽(0083, ST-46 재보완)', () => {
  it('늦은 판이라도 정차 기록이 적으면 밀려나고, 다른 기관의 판은 운행 노선 단위로 밀어내지 않는다', async () => {
    // 발행 기관 둘: 픽스처의 운영기관 + 새로 만든 두 번째 기관
    const first = (
      await db.query<{ id: string; kind: string }>(
        `SELECT id, kind FROM operator WHERE deleted_at IS NULL ORDER BY id LIMIT 1`,
      )
    ).rows[0]!;
    const pubA = first.id;
    const pubB = 'op-fx-second';
    await apply([
      {
        op: 'create',
        entity_type: 'operator',
        data: {
          id: pubB,
          name_ko: '둘째 기관',
          kind: first.kind,
          status: 'active',
          checked_at: '2026-12-02',
          sources: src,
        },
      },
    ]);
    await db.query(
      `INSERT INTO timetable_edition (id, operator_id, scope, valid_from, valid_basis, data_as_of, title, source_id) VALUES
         ('tte-fx-full', $1, 'fx_full', '2026-03-01', 'data_as_of', '2026-03-01', '전 구간 자료', 'src-fixture-notice'),
         ('tte-fx-part', $2, 'fx_part', '2026-07-01', 'data_as_of', '2026-07-01', '일부 구간 자료(더 늦음)', 'src-fixture-notice')`,
      [pubA, pubB],
    );
    const svc = (await db.query<{ id: string }>(`SELECT id FROM service WHERE deleted_at IS NULL ORDER BY id LIMIT 1`))
      .rows[0]!.id;
    const add = async (edition: string, no: string, stops: number) => {
      const { rows } = await db.query<{ id: number }>(
        `INSERT INTO train_trip (edition_id, operator_id, train_no, service_id, run_type, days, days_raw)
         VALUES ($1, $2, $3, $4, 'local', 31, '평일') RETURNING id`,
        [edition, pubA, no, svc],
      );
      for (let i = 1; i <= stops; i++)
        await db.query(`INSERT INTO train_trip_stop (trip_id, seq, raw_name, dep_sec) VALUES ($1, $2, $3, $4)`, [
          rows[0]!.id,
          i,
          `역${i}`,
          i * 100,
        ]);
    };
    await add('tte-fx-full', '900', 3); // 전 구간
    await add('tte-fx-part', '900', 1); // 같은 열차, 일부만(늦은 판)
    await add('tte-fx-full', '901', 2); // 늦은 판에 없는 열차 — 같은 운행 노선이지만 발행 기관이 달라 남는다
    await add('tte-fx-full', '902', 2);
    await add('tte-fx-part', '902', 2); // 정차 기록 수가 같으면 늦은 판
    await db.query(`SELECT refresh_trip_path()`);
    const cur = await db.query<{ train_no: string; edition_id: string }>(
      `SELECT t.train_no, t.edition_id FROM v_trip_current c JOIN train_trip t ON t.id = c.trip_id
        WHERE t.train_no IN ('900', '901', '902') ORDER BY 1, 2`,
    );
    expect(cur.rows).toEqual([
      { train_no: '900', edition_id: 'tte-fx-full' },
      { train_no: '901', edition_id: 'tte-fx-full' },
      { train_no: '902', edition_id: 'tte-fx-part' },
    ]);
  });
});
