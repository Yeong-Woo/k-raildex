/**
 * 통합 시험(Testcontainers PostGIS): train-timetable 수집기 — 판·운행·정차 쓰기, 앞 판 valid_to, 운행 경로(mv_trip_path)·
 * 운행구간(v_service_route), 실행 기록(ingest.run), dry-run 은 아무것도 남기지 않는다.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { applyChangeset, ensureServiceUser, fixtureOps } from '@k-raildex/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runImporter, runTrainTimetable } from '../src';

const FX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'train');
const OPS = join(FX, 'ops.xlsx');
const SRC = 'src-fx-train-ops';
const D = '2026-11-21';

describe('train-timetable 수집기(DB)', () => {
  let fx: FreshDb;
  let out: string;
  const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) =>
    (await fx.client.query(sql, p)).rows as T[];
  const counts = async () =>
    (
      await q<{ e: number; t: number; s: number; r: number }>(
        `SELECT (SELECT count(*) FROM timetable_edition)::int AS e, (SELECT count(*) FROM train_trip)::int AS t,
                (SELECT count(*) FROM train_trip_stop)::int AS s, (SELECT count(*) FROM ingest.run)::int AS r`,
      )
    )[0]!;

  beforeAll(async () => {
    fx = await freshDb();
    out = mkdtempSync(join(tmpdir(), 'train-report-'));
    const author = await ensureServiceUser(fx.client, 'system', 'test');
    await applyChangeset(fx.client, {
      title: '픽스처',
      origin: 'legacy_migration',
      author_id: author,
      ops: [
        ...fixtureOps(),
        {
          op: 'create',
          entity_type: 'source',
          data: {
            id: SRC,
            title: '시험 운행정보',
            publisher: '한국철도공사',
            type: 'dataset_file',
            license: '공공누리 제1유형',
            license_class: 'kogl_1',
            retrieved_at: D,
            checked_at: D,
          },
        },
        {
          op: 'create',
          entity_type: 'operator',
          data: {
            id: 'op-korail',
            name_ko: '한국철도공사',
            kind: 'national_corp',
            status: 'active',
            checked_at: D,
            sources: [{ source_id: SRC }],
          },
        },
        {
          op: 'update',
          entity_type: 'service',
          id: 'svc-fx-one',
          data: { source_routes: [{ dataset_key: 'korail_metro_ops', source_code: 'I0001', label: '시험선' }] },
        },
      ],
    });
  });
  afterAll(async () => {
    await fx?.close();
    if (out) rmSync(out, { recursive: true, force: true });
  });

  it('dry-run: 보고서를 만들고 DB 에는 아무것도 남기지 않는다', async () => {
    const before = await counts();
    const r = await runTrainTimetable(fx.client, {
      format: 'ops',
      file: OPS,
      sourceId: SRC,
      validFrom: '2026-06-01',
      report: out,
    });
    expect(r.runId).toBeNull();
    expect(r.reports).toHaveLength(1);
    expect(r.reports[0]!.summary).toMatchObject({
      edition: 'tte-korail-korail-metro-20260601',
      trips: 4,
      unassigned_trips: 0,
      unresolved_names: 1,
    });
    // 운행구간·경로는 트랜잭션 안에서 계산됐다
    expect(r.reports[0]!.summary.service_routes).toBeGreaterThan(0);
    const md = readFileSync(join(out, 'tte-korail-korail-metro-20260601.md'), 'utf8');
    expect(md).toContain('dry-run');
    expect(md).toContain('없는역');
    expect(md).toMatch(/가 → 다/);
    expect(await counts()).toEqual(before);
    expect((await q(`SELECT 1 FROM mv_trip_path`)).length).toBe(0);
  });

  it('출처가 없으면 거부', async () => {
    await expect(runTrainTimetable(fx.client, { format: 'ops', file: OPS, sourceId: 'src-none' })).rejects.toThrow(
      /출처가 없음/,
    );
  });

  it('--apply: 판·운행·정차·실행 기록, 운행 경로와 운행구간', async () => {
    const r = await runImporter(fx.client, 'train-timetable', {
      format: 'ops',
      file: OPS,
      sourceId: SRC,
      validFrom: '2026-06-01',
      apply: true,
    });
    expect(r.runId).toBeGreaterThan(0);
    const ed = await q<Record<string, unknown>>(
      `SELECT id, operator_id, scope, to_char(valid_from, 'YYYY-MM-DD') AS valid_from, valid_basis, valid_to,
              to_char(data_as_of, 'YYYY-MM-DD') AS data_as_of, source_id, import_run_id::int AS run FROM timetable_edition`,
    );
    expect(ed).toEqual([
      {
        id: 'tte-korail-korail-metro-20260601',
        operator_id: 'op-korail',
        scope: 'korail_metro',
        valid_from: '2026-06-01',
        valid_basis: 'data_as_of',
        valid_to: null,
        data_as_of: '2026-05-31',
        source_id: SRC,
        run: r.runId,
      },
    ]);
    const trips = await q<{
      train_no: string;
      service_id: string;
      days: number;
      run_type: string;
      special_days: string[];
    }>(`SELECT train_no, service_id, days, run_type, special_days FROM train_trip ORDER BY train_no`);
    expect(trips).toEqual([
      { train_no: 'K101', service_id: 'svc-fx-one', days: 31, run_type: 'local', special_days: [] },
      { train_no: 'K102', service_id: 'svc-fx-one', days: 160, run_type: 'express', special_days: [] },
      { train_no: 'K103', service_id: 'svc-fx-one', days: 0, run_type: 'through', special_days: ['festival'] },
      { train_no: 'K105', service_id: 'svc-fx-one', days: 31, run_type: 'local', special_days: [] },
    ]);
    const stops = await q<{
      seq: number;
      line_station_id: string | null;
      raw_name: string;
      arr_sec: number;
      dep_sec: number;
    }>(
      `SELECT s.seq, s.line_station_id, s.raw_name, s.arr_sec, s.dep_sec FROM train_trip_stop s
         JOIN train_trip t ON t.id = s.trip_id WHERE t.train_no = 'K101' ORDER BY s.seq`,
    );
    expect(stops).toEqual([
      { seq: 1, line_station_id: 'ls-fx-one--fx-a', raw_name: '가', arr_sec: 86280, dep_sec: 86340 },
      { seq: 2, line_station_id: 'ls-fx-one--fx-b', raw_name: '나', arr_sec: 86520, dep_sec: 86550 },
      { seq: 3, line_station_id: 'ls-fx-one--fx-c', raw_name: '다역', arr_sec: 86700, dep_sec: 86700 },
    ]);
    const k103 = await q<{ line_station_id: string | null; raw_name: string }>(
      `SELECT s.line_station_id, s.raw_name FROM train_trip_stop s JOIN train_trip t ON t.id = s.trip_id
        WHERE t.train_no = 'K103' ORDER BY s.seq`,
    );
    expect(k103).toEqual([
      { line_station_id: 'ls-fx-one--fx-a', raw_name: '가' },
      { line_station_id: null, raw_name: '없는역' },
    ]);
    const run = await q(`SELECT task, status FROM ingest.run WHERE id = $1`, [r.runId]);
    expect(run).toEqual([{ task: 'train-timetable', status: 'done' }]);
    const path = await q<{ path_key: string; path_unknown: boolean }>(
      `SELECT p.path_key, p.path_unknown FROM mv_trip_path p JOIN train_trip t ON t.id = p.trip_id WHERE t.train_no = 'K101'`,
    );
    expect(path).toEqual([{ path_key: 'line-fx-one', path_unknown: false }]);
    const routes = await q<{
      origin_station_id: string;
      dest_station_id: string;
      run_type: string;
      trip_count: number;
    }>(
      `SELECT origin_station_id, dest_station_id, run_type, trip_count FROM v_service_route
        WHERE service_id = 'svc-fx-one' ORDER BY run_type`,
    );
    expect(routes).toEqual([
      { origin_station_id: 'stn-fx-a', dest_station_id: 'stn-fx-c', run_type: 'express', trip_count: 1 },
      { origin_station_id: 'stn-fx-a', dest_station_id: 'stn-fx-c', run_type: 'local', trip_count: 2 },
    ]);
  });

  it('새 판: 앞 판 valid_to = 새 판 시작 전날, 같은 판 다시 쓰기는 멱등', async () => {
    const opts = { format: 'ops' as const, file: OPS, sourceId: SRC, validFrom: '2026-07-01', apply: true };
    const r1 = await runTrainTimetable(fx.client, opts);
    expect(r1.stats.write).toEqual([{ deleted_editions: 0, closed_previous: 1, trips: 4, stops: 10 }]);
    const eds = await q<{ id: string; valid_to: string | null }>(
      `SELECT id, to_char(valid_to, 'YYYY-MM-DD') AS valid_to FROM timetable_edition ORDER BY valid_from`,
    );
    expect(eds).toEqual([
      { id: 'tte-korail-korail-metro-20260601', valid_to: '2026-06-30' },
      { id: 'tte-korail-korail-metro-20260701', valid_to: null },
    ]);
    const r2 = await runTrainTimetable(fx.client, opts);
    expect(r2.stats.write).toEqual([{ deleted_editions: 1, closed_previous: 0, trips: 4, stops: 10 }]);
    expect((await q(`SELECT 1 FROM train_trip`)).length).toBe(8);
    // 운행구간은 오늘 유효한 판(7월 판)만
    const routes = await q<{ trip_count: number }>(
      `SELECT sum(trip_count)::int AS trip_count FROM v_service_route WHERE service_id = 'svc-fx-one'`,
    );
    expect(routes[0]!.trip_count).toBe(3);
    // 앞 판을 다시 쓰면 뒤 판이 있으니 valid_to 가 채워진 채로 들어간다
    await runTrainTimetable(fx.client, { ...opts, validFrom: '2026-06-01' });
    const again = await q<{ valid_to: string }>(
      `SELECT to_char(valid_to, 'YYYY-MM-DD') AS valid_to FROM timetable_edition WHERE id = 'tte-korail-korail-metro-20260601'`,
    );
    expect(again[0]!.valid_to).toBe('2026-06-30');
    expect(existsSync(OPS)).toBe(true);
  });
});
