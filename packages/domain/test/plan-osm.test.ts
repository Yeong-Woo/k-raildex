/** 계획 OSM 계획 선로 → 노선 OSM 대응 이관(2026-11-30): 미리 보기·적용 op·품질 규칙 X-plan-osm-transfer */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import {
  applyChangeset,
  ensureServiceUser,
  fixtureOps,
  planOsmTransferOps,
  planOsmTransferPreview,
  qualityItems,
} from '../src';

let fx: FreshDb;
let db: pg.Client;
let author: string;
const SRC = 'src-fixture-notice';
const D = '2026-11-30';

const apply = (ops: Parameters<typeof applyChangeset>[1]['ops']) =>
  applyChangeset(db, { title: '시험', origin: 'admin_edit', author_id: author, ops });
const flagged = async () =>
  (await qualityItems(db, 'X-plan-osm-transfer', { limit: 50, offset: 0 })).items.map((i) => [
    i.entity_id,
    i.action_ref,
  ]);

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
  await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
    (801, '{"railway":"proposed","proposed":"tram","name":"시험 트램"}', false, ST_GeomFromText('LINESTRING(127.5 37.5, 127.51 37.51)', 4326)),
    (802, '{"railway":"proposed","name":"시험 트램"}', false, ST_GeomFromText('LINESTRING(127.51 37.51, 127.52 37.52)', 4326))`);
  await apply([
    {
      op: 'create',
      entity_type: 'line',
      data: {
        id: 'line-fx-tram',
        name_ko: '시험 트램',
        category: 'tram',
        rail_class: 'urban',
        status: 'planned',
        checked_at: D,
        sources: [{ source_id: SRC }],
      },
    },
    {
      op: 'create',
      entity_type: 'plan',
      data: {
        id: 'plan-fx-tram2',
        name_ko: '시험 트램 사업',
        refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', source_id: SRC }],
        stage_events: [{ stage: 'basic_plan', date: { value: '2025', precision: 'year' }, source_id: SRC }],
        lines: [{ line_id: 'line-fx-tram', role: 'new' }],
        osm_map: { way_names: ['시험 트램'], way_ids: [802] },
        checked_at: D,
        sources: [{ source_id: SRC }],
      },
    },
  ]);
});
afterAll(async () => fx?.close());

describe('계획 OSM 계획 선로 이관', () => {
  it('노선이 계획 상태이고 OSM 이 계획 선로뿐이면 검수 목록에 없고, 계획 선형은 osm_proposed', async () => {
    expect(await flagged()).toEqual([]);
    const sh = await db.query(`SELECT quality FROM v_plan_shape WHERE plan_id = 'plan-fx-tram2'`);
    expect(sh.rows[0]).toEqual({ quality: 'osm_proposed' });
  });

  it('OSM 이 공사 중으로 고치면 검수 목록에 나온다(action_ref = 노선)', async () => {
    await db.query(`UPDATE osm.way SET tags = '{"railway":"construction","construction":"tram","name":"시험 트램"}',
                                       is_construction = true WHERE id = 801`);
    expect(await flagged()).toEqual([['plan-fx-tram2', 'line-fx-tram']]);
    const pv = await planOsmTransferPreview(db, 'plan-fx-tram2');
    expect(pv.line_id).toBe('line-fx-tram');
    expect(pv.candidates[0]!.reasons).toEqual(['OSM 이 공사 중·완공 선로로 그림']);
    expect(pv.names).toEqual([{ name: '시험 트램', proposed: 1, track: 1 }]);
    expect(pv.line_osm_map_before).toBeNull();
    expect(pv.line_osm_map_after).toMatchObject({
      way_names: ['시험 트램'],
      way_ids: [802],
      include_construction: true,
    });
  });

  it('적용: 노선 OSM 대응에 더하고 계획 쪽을 비운다 → 노선에는 공사 중 선로만, 계획 선형은 osm_construction', async () => {
    await apply(planOsmTransferOps(await planOsmTransferPreview(db, 'plan-fx-tram2', 'line-fx-tram')));
    expect((await db.query(`SELECT 1 FROM plan_osm_map WHERE plan_id = 'plan-fx-tram2'`)).rows).toEqual([]);
    const m = await db.query(
      `SELECT way_names, way_ids::int[] AS way_ids FROM line_osm_map WHERE line_id = 'line-fx-tram'`,
    );
    expect(m.rows[0]).toEqual({ way_names: ['시험 트램'], way_ids: [802] });
    // 계획 선로(802)는 노선에 배정되지 않는다(0056)
    const ways = await db.query(
      `SELECT way_id::int FROM osm.v_line_way WHERE line_id = 'line-fx-tram' ORDER BY way_id`,
    );
    expect(ways.rows).toEqual([{ way_id: 801 }]);
    const sh = await db.query(`SELECT quality FROM v_plan_shape WHERE plan_id = 'plan-fx-tram2'`);
    expect(sh.rows[0]).toEqual({ quality: 'osm_construction' });
    expect(await flagged()).toEqual([]);
  });

  it('옮길 것이 없거나 계획의 노선이 아니면 거절', async () => {
    await expect(planOsmTransferPreview(db, 'plan-fx-tram2', 'line-fx-two')).rejects.toThrow(/신설·연장 노선이 아님/);
    expect(() => planOsmTransferOps(Object.assign({}, { plan_osm_map: null, plan_id: 'x' }) as never)).toThrow(
      /옮길 OSM 계획 선로가 없음/,
    );
  });

  it('0057: 운영 중 노선의 연장 계획은 공사 단계일 때만 그 노선의 OSM 공사 선형을 쓴다', async () => {
    await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
      (811, '{"railway":"construction","name":"다른 사업 공사선"}', true, ST_GeomFromText('LINESTRING(127.3 37.0, 127.4 36.9)', 4326))`);
    const geom = {
      type: 'MultiLineString',
      coordinates: [
        [
          [127.0, 37.5],
          [127.02, 37.52],
        ],
      ],
    };
    await apply([
      { op: 'update', entity_type: 'line', id: 'line-fx-two', data: { osm_map: { way_ids: [811] } } },
      {
        op: 'create',
        entity_type: 'plan',
        data: {
          id: 'plan-fx-two-ext',
          name_ko: '시험 2호선 연장',
          refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', source_id: SRC }],
          stage_events: [{ stage: 'basic_plan', date: { value: '2025', precision: 'year' }, source_id: SRC }],
          lines: [{ line_id: 'line-fx-two', role: 'extends' }],
          geometries: [{ kind: 'traced', geom, source_id: SRC }],
          checked_at: D,
          sources: [{ source_id: SRC }],
        },
      },
    ]);
    await db.query('SELECT refresh_derived()');
    const q = async () =>
      (await db.query(`SELECT quality FROM v_plan_shape WHERE plan_id = 'plan-fx-two-ext'`)).rows[0]?.quality;
    // 기본계획 단계: 운영 중 노선(시험 2호선)의 다른 공사 선로를 가져오지 않고 자체 선형
    expect(await q()).toBe('traced');
    await apply([
      {
        op: 'update',
        entity_type: 'plan',
        id: 'plan-fx-two-ext',
        data: {
          stage_events: [
            { stage: 'basic_plan', date: { value: '2025', precision: 'year' }, source_id: SRC },
            { stage: 'construction', date: { value: '2026', precision: 'year' }, source_id: SRC },
          ],
        },
      },
    ]);
    // 공사 단계가 되면 그 노선의 OSM 공사 선형
    expect(await q()).toBe('osm_construction');
  });
});
