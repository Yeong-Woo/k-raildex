/**
 * LG.3(0064): v_line_status·osm.v_line_proposed_way·v_line_shape(우선순위·수동 지정·OSM 공사 ∪ 자체)·v_plan_shape·v_plan_station
 * + TS 구현(calc lineStatus·pickLineShape)과의 교차 시험.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import {
  applyChangeset,
  ensureServiceUser,
  fixtureOps,
  lgFixtureOps,
  lineStatus,
  pickLineShape,
  readEntity,
  type Op,
  expandPlanRefs,
} from '../src';

let fx: FreshDb;
let db: pg.Client;
let author: string;
const SRC = 'src-fixture-notice';

const apply = (ops: Op[]) =>
  applyChangeset(db, { title: '시험', origin: 'admin_edit', author_id: author, ops: expandPlanRefs(ops) });
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query(sql, params)).rows as T[];
const refresh = () => db.query('REFRESH MATERIALIZED VIEW mv_line_own_gap');
const shape = async (lineId: string) =>
  (
    await rows<{ quality: string; manual: boolean; km: number }>(
      `SELECT quality, manual, round((ST_Length(geom::geography) / 1000)::numeric, 1)::float8 AS km FROM v_line_shape WHERE line_id = $1`,
      [lineId],
    )
  )[0] ?? null;
const status = async (lineId: string) =>
  (
    await rows<{ status: string; basis: string }>(`SELECT status, basis FROM v_line_status WHERE line_id = $1`, [
      lineId,
    ])
  )[0];

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
  await applyChangeset(db, { title: 'LG 픽스처', origin: 'legacy_migration', author_id: author, ops: lgFixtureOps() });
  // OSM: 계획 선로 "시험 신선"(두 안 모두 이름 자동), 연장 구간 노선의 공사 선로
  await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
    (9101, '{"railway":"proposed","name":"시험 신선"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.0, 37.5), ST_MakePoint(127.02, 37.52)), 4326)),
    (9102, '{"railway":"construction","name":"시험 1호선 연장 구간"}', true, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.1, 37.46), ST_MakePoint(127.12, 37.45)), 4326))`);
  await apply([
    {
      op: 'update',
      entity_type: 'line',
      id: 'line-fx-one-seg',
      data: { osm_map: { way_names: ['시험 1호선 연장 구간'] } },
    },
  ]);
  await refresh();
});
afterAll(async () => fx?.close());

describe('v_line_status', () => {
  it('저장값 그대로 / 착공 전은 계획에서(planned)', async () => {
    expect(await status('line-fx-one')).toEqual({ status: 'operating', basis: 'stored' });
    expect(await status('line-fx-alt-a')).toEqual({ status: 'planned', basis: 'plan' });
    expect(await status('line-fx-alt-b')).toEqual({ status: 'planned', basis: 'plan' });
  });

  it('안 탈락 → abandoned, 계획 폐기 → abandoned', async () => {
    const p = (await readEntity(db, 'plan', 'plan-fx-alt')) as { lines: Record<string, unknown>[] };
    await apply([
      {
        op: 'update',
        entity_type: 'plan',
        id: 'plan-fx-alt',
        data: {
          lines: p.lines.map((l) =>
            l.line_id === 'line-fx-alt-b'
              ? { ...l, dropped: { value: '2026-06', precision: 'month' }, dropped_source_id: SRC }
              : l,
          ),
        },
      },
    ]);
    expect(await status('line-fx-alt-b')).toEqual({ status: 'abandoned', basis: 'plan' });
    expect(await status('line-fx-alt-a')).toEqual({ status: 'planned', basis: 'plan' });
    const seg = (await readEntity(db, 'plan', 'plan-fx-seg')) as { stage_events: Record<string, unknown>[] };
    await apply([
      {
        op: 'update',
        entity_type: 'plan',
        id: 'plan-fx-seg',
        data: {
          stage_events: [
            ...seg.stage_events,
            { stage: 'abandoned', date: { value: '2026-07', precision: 'month' }, source_id: SRC },
          ],
        },
      },
    ]);
    expect(await status('line-fx-one-seg')).toEqual({ status: 'abandoned', basis: 'plan' });
    // 되돌린다(아래 시험이 쓰는 계획 단계)
    await apply([{ op: 'update', entity_type: 'plan', id: 'plan-fx-seg', data: { stage_events: seg.stage_events } }]);
  });

  it('TS lineStatus 와 같다(교차)', async () => {
    const lines = await rows<{ id: string; stored: string | null; status: string }>(
      `SELECT l.id, l.status AS stored, v.status FROM line l JOIN v_line_status v ON v.line_id = l.id`,
    );
    const links = await rows<{ line_id: string; role: string; dropped: boolean; stage: string | null }>(
      `SELECT pl.line_id, pl.role, pl.dropped_precision IS NOT NULL AS dropped, st.stage
         FROM plan_line pl JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
         LEFT JOIN v_plan_stage st ON st.plan_id = p.id`,
    );
    for (const l of lines) {
      const ts = lineStatus(
        l.stored as never,
        links
          .filter((k) => k.line_id === l.id)
          .map((k) => ({
            role: k.role as never,
            dropped: k.dropped ? { value: '2026', precision: 'year' } : null,
            planStage: k.stage as never,
          })),
      );
      expect([l.id, ts]).toEqual([l.id, l.status]);
    }
  });
});

describe('osm.v_line_proposed_way', () => {
  it('착공 전 노선만, 이름 자동은 두 안이 함께 갖고, 제외 way 로 뺀다', async () => {
    const got = await rows(`SELECT line_id, way_id::int, source FROM osm.v_line_proposed_way ORDER BY line_id`);
    expect(got).toEqual([
      { line_id: 'line-fx-alt-a', way_id: 9101, source: 'auto_name' },
      { line_id: 'line-fx-alt-b', way_id: 9101, source: 'auto_name' },
    ]);
    await apply([
      { op: 'update', entity_type: 'line', id: 'line-fx-alt-b', data: { osm_map: { exclude_way_ids: [9101] } } },
    ]);
    expect((await rows(`SELECT line_id FROM osm.v_line_proposed_way`)).map((r) => r.line_id)).toEqual([
      'line-fx-alt-a',
    ]);
  });
});

describe('v_line_shape', () => {
  it('기본 우선순위: OSM 계획 선로 > 개략, 도면 추출, 운영 노선은 OSM(없으면 후보 없음)', async () => {
    expect(await shape('line-fx-alt-a')).toMatchObject({ quality: 'osm_proposed', manual: false });
    expect(await shape('line-fx-alt-b')).toMatchObject({ quality: 'traced', manual: false });
    expect(await shape('line-fx-one')).toBeNull();
  });

  it('수동 지정: 도면 추출이 OSM 공사 선형보다 앞서고, 지정을 풀면 OSM 공사 ∪ 자체(OSM 밖 부분)', async () => {
    expect(await shape('line-fx-one-seg')).toMatchObject({ quality: 'traced', manual: true });
    await apply([
      {
        op: 'update',
        entity_type: 'line',
        id: 'line-fx-one-seg',
        data: { geometry_source: null, geometry_source_note: null },
      },
    ]);
    await refresh();
    const s = (await shape('line-fx-one-seg'))!;
    expect(s).toMatchObject({ quality: 'osm_construction', manual: false });
    // OSM 공사 선로(약 2km) + 자체 도면 추출 중 OSM 300m 밖 부분 → OSM 공사 선로만보다 길다
    const osmOnly = await rows<{ km: number }>(
      `SELECT round((ST_Length(geom::geography) / 1000)::numeric, 1)::float8 AS km FROM osm.v_line_geometry WHERE line_id = 'line-fx-one-seg'`,
    );
    expect(s.km).toBeGreaterThan(osmOnly[0]!.km);
  });

  it('TS pickLineShape 와 같다(교차)', async () => {
    const cands = await rows<{ line_id: string; sources: string[]; manual: string | null }>(
      `SELECT l.id AS line_id, l.geometry_source AS manual,
              array_remove(ARRAY[
                CASE WHEN EXISTS (SELECT 1 FROM osm.v_line_geometry g WHERE g.line_id = l.id AND NOT g.is_construction)
                      AND l.status IN ('operating', 'suspended', 'closed') THEN 'osm' END,
                CASE WHEN EXISTS (SELECT 1 FROM osm.v_line_geometry g WHERE g.line_id = l.id)
                      AND (l.status IS NULL OR l.status = 'under_construction') THEN 'osm_construction' END,
                CASE WHEN EXISTS (SELECT 1 FROM line_geometry g WHERE g.line_id = l.id AND g.kind = 'official' AND g.deleted_at IS NULL) THEN 'official' END,
                CASE WHEN EXISTS (SELECT 1 FROM line_geometry g WHERE g.line_id = l.id AND g.kind = 'traced' AND g.deleted_at IS NULL) THEN 'traced' END,
                CASE WHEN EXISTS (SELECT 1 FROM osm.v_line_proposed_way p WHERE p.line_id = l.id) THEN 'osm_proposed' END,
                CASE WHEN EXISTS (SELECT 1 FROM line_geometry g WHERE g.line_id = l.id AND g.kind = 'schematic' AND g.deleted_at IS NULL) THEN 'schematic' END
              ], NULL) AS sources
         FROM line l WHERE l.deleted_at IS NULL`,
    );
    for (const c of cands) {
      const sql = await shape(c.line_id);
      const ts = pickLineShape(c.sources as never, c.manual as never);
      expect([c.line_id, ts?.source ?? null, ts?.manual ?? null]).toEqual([
        c.line_id,
        sql?.quality ?? null,
        sql?.manual ?? null,
      ]);
    }
  });
});

describe('v_plan_shape · v_plan_station', () => {
  it('계획 선형 = 대표·미탈락 만드는 노선의 선형(B안 제외)', async () => {
    const got = await rows(`SELECT plan_id, quality, odbl FROM v_plan_shape WHERE plan_id = 'plan-fx-alt'`);
    expect(got).toEqual([{ plan_id: 'plan-fx-alt', quality: 'osm_proposed', odbl: true }]);
  });

  it('계획의 역 = 대표 노선의 정거장 역 그룹(신설 / 기존), B안의 역은 빠진다', async () => {
    const got = await rows(
      `SELECT station_id, role FROM v_plan_station WHERE plan_id = 'plan-fx-alt' ORDER BY station_id`,
    );
    expect(got).toEqual([
      { station_id: 'stn-fx-a', role: 'existing' },
      { station_id: 'stn-fx-new', role: 'new' },
    ]);
  });
});

describe('v_public_line(LG.8)', () => {
  it('대표가 아닌 안은 빠지고, 착공 전 연장 구간 노선은 is_segment, 상태는 계산값', async () => {
    const got = await rows<{ line_id: string; status: string; is_segment: boolean }>(
      `SELECT line_id, status, is_segment FROM v_public_line WHERE line_id LIKE 'line-fx-alt-%' OR line_id = 'line-fx-one-seg' ORDER BY 1`,
    );
    expect(got).toEqual([
      { line_id: 'line-fx-alt-a', status: 'planned', is_segment: false },
      { line_id: 'line-fx-one-seg', status: 'planned', is_segment: true },
    ]);
  });
});

describe('v_public_station(LG.8)', () => {
  it('대표가 아닌 안에만 있는 역 그룹은 빠지고, 대표 안·단독 역 그룹은 남는다', async () => {
    await apply([
      {
        op: 'create',
        entity_type: 'station',
        data: {
          id: 'stn-fx-only-b',
          name_ko: '비안역',
          region_code: '11',
          checked_at: '2026-11-30',
          sources: [{ source_id: SRC }],
        },
      },
      {
        op: 'create',
        entity_type: 'line_station',
        data: {
          id: 'ls-fx-alt-b--fx-only-b',
          line_id: 'line-fx-alt-b',
          station_id: 'stn-fx-only-b',
          seq: 2,
          status: 'planned',
        },
      },
    ]);
    const got = (
      await rows<{ station_id: string }>(
        `SELECT station_id FROM v_public_station WHERE station_id IN ('stn-fx-only-b', 'stn-fx-new', 'stn-fx-closed', 'stn-fx-a') ORDER BY 1`,
      )
    ).map((r) => r.station_id);
    expect(got).toEqual(['stn-fx-a', 'stn-fx-closed', 'stn-fx-new']);
  });
});

describe('운영 중 노선을 짓는 개통 전 계획(0067 — GTX-A)', () => {
  it('계획 선형 = 그 노선의 OSM 공사 선로, 시점별 지도에서 같은 공사 선로를 따로 그리지 않는다', async () => {
    await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
      (9103, '{"railway":"construction"}', true, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.0, 37.5), ST_MakePoint(127.0, 37.55)), 4326))`);
    await apply([
      {
        op: 'update',
        entity_type: 'line',
        id: 'line-fx-one',
        data: { osm_map: { way_ids: [9103], include_construction: true } },
      },
      {
        op: 'create',
        entity_type: 'plan',
        data: {
          id: 'plan-fx-op',
          name_ko: '시험 1호선 남은 구간',
          refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', source_id: SRC }],
          stage_events: [{ stage: 'construction', date: { value: '2024', precision: 'year' }, source_id: SRC }],
          lines: [{ line_id: 'line-fx-one', role: 'new' }],
          checked_at: '2026-11-30',
          sources: [{ source_id: SRC }],
        },
      },
    ]);
    const s = await rows<{ quality: string; km: number }>(
      `SELECT quality, round((ST_Length(geom::geography) / 1000)::numeric, 1)::float8 AS km FROM v_plan_shape WHERE plan_id = 'plan-fx-op'`,
    );
    expect(s).toEqual([{ quality: 'osm_construction', km: 5.5 }]); // 공사 선로 하나(0.05°) 만 — 노선 전체가 아니다
    const ids = (
      await rows<{ feature_id: string }>(`SELECT feature_id FROM map_at_lines(NULL, 'concept', true) ORDER BY 1`)
    ).map((r) => r.feature_id);
    // 0085: 공사 선로는 그 노선의 선(line:<노선>:construction) 하나로, 선 모양은 반영된 계획 단계에서
    expect(ids.filter((x) => x === 'line:line-fx-one:construction')).toHaveLength(1);
    expect(ids.some((x) => x.startsWith('plan:'))).toBe(false);
    expect(
      await rows(
        `SELECT plan_id, status FROM map_at_lines(NULL, 'concept', true) WHERE feature_id = 'line:line-fx-one:construction'`,
      ),
    ).toEqual([{ plan_id: 'plan-fx-op', status: 'planned' }]);
  });
});
