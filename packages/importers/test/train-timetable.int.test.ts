/**
 * 통합 시험(Testcontainers PostGIS): train-timetable 수집기 — 판·운행·정차 쓰기, 앞 판 valid_to, 운행 경로(mv_trip_path)·
 * 운행구간(v_service_route), 실행 기록(ingest.run), dry-run 은 아무것도 남기지 않는다.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { applyChangeset, approveDraft, ensureServiceUser, fixtureOps } from '@k-raildex/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  loadTrainNetwork,
  OpsRowParser,
  runImporter,
  runTrainTimetable,
  stdCompleteness,
  type BuiltEdition,
  type ParsedFile,
} from '../src';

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
        // 별칭 제안 시험용 이름: "나루터"(접두 일치 "1나루")·"다다시장"(포함 "다시장")
        { op: 'update', entity_type: 'station', id: 'stn-fx-b', data: { names: [{ name: '나루터', kind: 'alias' }] } },
        {
          op: 'update',
          entity_type: 'station',
          id: 'stn-fx-c',
          data: { names: [{ name: '다다시장', kind: 'alias' }] },
        },
        {
          op: 'update',
          entity_type: 'service',
          id: 'svc-fx-one',
          data: {
            source_routes: [
              { dataset_key: 'korail_metro_ops', source_code: 'I0001', label: '시험선' },
              { dataset_key: 'kric_std_ops', source_code: 'I0001', label: '시험선' },
            ],
          },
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
    const path = await q<{ path_key: string }>(
      `SELECT p.path_key FROM mv_trip_path p JOIN train_trip t ON t.id = p.trip_id WHERE t.train_no = 'K101'`,
    );
    expect(path).toEqual([{ path_key: 'line-fx-one' }]);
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

  it('다른 판과 겹치는 열차(같은 운영기관·번호·요일): 정차 시각 비교(ST-24)', async () => {
    const r = await runTrainTimetable(fx.client, { format: 'ops', file: OPS, sourceId: SRC, validFrom: '2026-08-01' });
    // 6월·7월 판에 같은 열차 4개씩 — 같은 파일이니 시각은 모두 같다
    expect(r.reports[0]!.summary).toMatchObject({ overlap_pairs: 8, overlap_differ: 0 });
    expect(r.reports[0]!.markdown).toContain('## 8. 다른 판과 겹치는 열차');
  });

  /** 열차 둘: "1나루"(접두 일치 → 나) · "다시장"(못 풂 → 다다시장 별칭의 다) · "없는곳"(후보 없음) */
  const aliasParsed = (): ParsedFile => {
    const r = new OpsRowParser();
    r.push(1, ['열차번호', '노선번호', '요일구분', '운행구간정거장', '정거장도착시각', '정거장출발시각']);
    let row = 2;
    for (const no of ['K201', 'K202'])
      for (const [i, st] of ['가', '1나루', '다시장', '없는곳'].entries())
        r.push(row++, [no, 'I0001', '평일', st, `07:0${i}:00`, `07:0${i}:30`]);
    const { pieces } = r.finish(1);
    return { format: 'ops', pieces, data_as_of: '2026-05-31', meta: {}, warnings: new Map() };
  };
  const drafts = () =>
    q<{ id: string; status: string; origin: string; n: number }>(
      `SELECT c.id, c.status, c.origin, (SELECT count(*) FROM change_op o WHERE o.changeset_id = c.id)::int AS n
         FROM changeset c WHERE c.meta->>'proposal' = 'train_source_raw_alias' ORDER BY c.submitted_at, c.id`,
    );

  it('--propose-aliases: 확실한 것만 draft(반영 안 됨), 수기 확인 목록, 중복 제안 건너뜀, 승인 뒤 정확 일치', async () => {
    const base = { format: 'ops' as const, file: OPS, sourceId: SRC, validFrom: '2026-09-01', proposeAliases: true };
    const r1 = await runTrainTimetable(fx.client, { ...base, parsed: aliasParsed() });
    const a = r1.stats.aliases as { changeset_id: string; ops: number; names: number; manual: string[] };
    expect(a.ops).toBe(2);
    expect(a.names).toBe(2);
    expect(a.manual).toEqual(['없는곳']);
    const [d] = await drafts();
    expect(d).toMatchObject({ id: a.changeset_id, status: 'draft', origin: 'importer', n: 2 });
    const cs = (
      await q<{ title: string; rationale: string; meta: Record<string, unknown> }>(
        `SELECT title, rationale, meta FROM changeset WHERE id = $1`,
        [a.changeset_id],
      )
    )[0]!;
    expect(cs.title).toContain('tte-korail-korail-metro-20260901');
    expect(cs.rationale).toContain('tte-korail-korail-metro-20260901');
    const aliases = cs.meta.aliases as { line_station_id: string; name: string; kind: string }[];
    expect(aliases.map((x) => [x.line_station_id, x.name, x.kind]).sort()).toEqual([
      ['ls-fx-one--fx-b', '1나루', 'prefix'],
      ['ls-fx-one--fx-c', '다시장', 'unresolved'],
    ]);
    // draft 는 반영이 아니다 — 정거장에 아직 이름 없음, 판도 dry-run 이라 남지 않음
    expect(await q(`SELECT 1 FROM entity_name WHERE kind = 'source_raw'`)).toEqual([]);
    expect(await q(`SELECT 1 FROM timetable_edition WHERE id = 'tte-korail-korail-metro-20260901'`)).toEqual([]);

    // 다시 돌리면 처리 전 draft 가 같은 제안을 가졌으므로 새 draft 없음
    const r2 = await runTrainTimetable(fx.client, { ...base, parsed: aliasParsed() });
    expect(r2.stats.aliases).toMatchObject({ changeset_id: null, ops: 0, skipped: 2 });
    expect(await drafts()).toHaveLength(1);

    // 승인하면 정거장 원문 이름 별칭 — 다음 수집부터 정확 일치(미해석·접두 일치에서 빠짐)
    const author = await ensureServiceUser(fx.client, 'system', 'test');
    await approveDraft(fx.client, a.changeset_id, author);
    const names = await q<{ entity_id: string; name: string; source_id: string; note: string }>(
      `SELECT entity_id, name, source_id, note FROM entity_name WHERE kind = 'source_raw' ORDER BY entity_id`,
    );
    expect(names.map((n) => [n.entity_id, n.name, n.source_id])).toEqual([
      ['ls-fx-one--fx-b', '1나루', SRC],
      ['ls-fx-one--fx-c', '다시장', SRC],
    ]);
    expect(names[0]!.note).toMatch(/^korail_metro_ops 원문 역명 — 수집기 제안\(근거: 접두 일치/);
    const r3 = await runTrainTimetable(fx.client, { ...base, parsed: aliasParsed() });
    expect(r3.reports[0]!.summary).toMatchObject({ unresolved_names: 1 });
    expect(r3.reports[0]!.markdown).not.toContain('접두 일치로 해석한 줄임 이름');
    expect(r3.stats.aliases).toMatchObject({ changeset_id: null, ops: 0, skipped: 0, manual: ['없는곳'] });
  });

  it('표준데이터 완전성(ST-43): 옛 역별 시간표 대비 기준 미만이면 그 기관 판은 건너뜀(--apply 도)', async () => {
    await q(
      `INSERT INTO timetable_set (id, station_id, line_station_id, route_code, day_type, direction, source_id)
       VALUES ('tt-fx-std-a', 'stn-fx-a', 'ls-fx-one--fx-a', 'I0001', 'weekday', 'down', $1)`,
      [SRC],
    );
    await q(
      `INSERT INTO timetable_entry (set_id, minute, ord) SELECT 'tt-fx-std-a', g, g - 299 FROM generate_series(300, 309) g`,
    );
    const base = { format: 'ops' as const, file: OPS, sourceId: SRC, scope: 'kric_std_ops', validFrom: '2026-06-01' };
    // 평일 열차 2(K101·K105) / 옛 발차 10 → 20%
    const r1 = await runTrainTimetable(fx.client, { ...base, apply: true });
    expect(r1.stats.skipped_editions).toEqual([
      { id: 'tte-fx-metro-kric-std-ops-20260601', reason: expect.stringMatching(/일부만 있음 — 완전성 20\.0%/) },
    ]);
    expect(r1.reports[0]!.markdown).toContain('건너뜀');
    expect(await q(`SELECT 1 FROM timetable_edition WHERE scope = 'kric_std_ops'`)).toEqual([]);
    // 기준을 낮추면 쓴다(dry-run)
    const r2 = await runTrainTimetable(fx.client, { ...base, minCompleteness: 0.2 });
    expect(r2.stats.skipped_editions).toEqual([]);
    expect(r2.reports[0]!.summary).toMatchObject({ trips: 4, completeness: 0.2 });
    // 코레일 부분은 비율과 관계없이 건너뜀
    const net = await loadTrainNetwork(fx.client);
    const korail = await stdCompleteness(
      fx.client,
      { operator_id: 'op-korail', trips: [], data_as_of: null, diag: {} as BuiltEdition['diag'] },
      net,
      0,
    );
    expect(korail.skip).toMatch(/코레일 부분/);
    await q(`DELETE FROM timetable_set WHERE id = 'tt-fx-std-a'`);
  });
});
