/** OSM 역·시설 객체 대응(0058): 역 그룹 자동(이름·반경)·지정·제외, 시설 자동(영역 안·이름), 계획 OSM 대응 확장(relation·bbox·공사 중·제외·자동 끄기) */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { applyChangeset, ensureServiceUser, fixtureOps, expandPlanRefs } from '../src';

let fx: FreshDb;
let db: pg.Client;
let author: string;
const SRC = 'src-fixture-notice';
const D = '2026-11-30';

const apply = (ops: Parameters<typeof applyChangeset>[1]['ops']) =>
  applyChangeset(db, { title: '시험', origin: 'admin_edit', author_id: author, ops: expandPlanRefs(ops) });
const rows = async (sql: string) => (await db.query(sql)).rows;
/** 정거장 대응(0072)·역 그룹 대응(0059)은 물리화 — 데이터 변경 뒤 차례로 갱신 */
const refresh = async () => {
  await db.query('REFRESH MATERIALIZED VIEW osm.mv_line_station_feature');
  await db.query('REFRESH MATERIALIZED VIEW osm.mv_station_feature');
};

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
  // 가(127.0, 37.5) 옆 "가역" 노드 50m, 먼 "가역" 노드 5km, 나(127.05, 37.48) 옆 다른 이름 노드
  await db.query(`INSERT INTO osm.feature (osm_type, osm_id, kind, tags, geom, area) VALUES
    ('n', 1, 'station', '{"railway":"station","name":"가역"}', ST_SetSRID(ST_MakePoint(127.0005, 37.5), 4326), NULL),
    ('n', 2, 'station', '{"railway":"station","name":"가"}', ST_SetSRID(ST_MakePoint(127.06, 37.5), 4326), NULL),
    ('n', 3, 'station', '{"railway":"station","name":"엉뚱역"}', ST_SetSRID(ST_MakePoint(127.0501, 37.48), 4326), NULL),
    ('w', 4, 'rail_area', '{"landuse":"railway","name":"시험기지 부지"}', ST_SetSRID(ST_MakePoint(127.3, 37.3), 4326),
       ST_Multi(ST_MakeEnvelope(127.29, 37.29, 127.31, 37.31, 4326))),
    ('w', 5, 'rail_area', '{"landuse":"railway","name":"시험차량기지"}', ST_SetSRID(ST_MakePoint(127.305, 37.3), 4326), NULL)`);
  await apply([
    {
      op: 'create',
      entity_type: 'facility',
      data: {
        id: 'fac-fx-depot',
        name_ko: '시험차량기지',
        kind: 'depot',
        geom: { lat: 37.3, lng: 127.3 },
        coord_source: 'manual',
        checked_at: D,
        sources: [{ source_id: SRC }],
      },
    },
  ]);
  await refresh();
});
afterAll(async () => fx?.close());

describe('정거장 ↔ OSM 역(osm.v_line_station_feature, 0072) · 역 그룹 모음(osm.v_station_feature)', () => {
  it('자동: 이름("역" 떼고 비교)이 같고 반경 500m 안만 — 역 그룹은 정거장 대응을 모은다', async () => {
    // 가는 시험 1호선·2호선 정거장이 같은 좌표(2호선이 1호선 정거장을 빌림)
    expect(
      await rows(
        `SELECT line_station_id, ref, source, distance_m FROM osm.v_line_station_feature ORDER BY line_station_id, ref`,
      ),
    ).toEqual([
      { line_station_id: 'ls-fx-one--fx-a', ref: 'n1', source: 'auto_name', distance_m: 44 },
      { line_station_id: 'ls-fx-two--fx-a', ref: 'n1', source: 'auto_name', distance_m: 44 },
    ]);
    expect(
      await rows(`SELECT station_id, ref, source, distance_m FROM osm.v_station_feature ORDER BY station_id, ref`),
    ).toEqual([{ station_id: 'stn-fx-a', ref: 'n1', source: 'auto_name', distance_m: 44 }]);
  });

  it('지정·제외·반경·이름 추가(정거장마다)', async () => {
    const map = (id: string, osm_map: Record<string, unknown>) => ({
      op: 'update' as const,
      entity_type: 'line_station' as const,
      id,
      data: { osm_map },
    });
    await apply([
      map('ls-fx-one--fx-a', { exclude_refs: ['n1'], radius_m: 6000 }),
      map('ls-fx-two--fx-a', { exclude_refs: ['n1'], radius_m: 6000 }),
      map('ls-fx-one--fx-b', { feature_refs: ['n3'] }),
    ]);
    await refresh();
    expect(await rows(`SELECT station_id, ref, source FROM osm.v_station_feature ORDER BY station_id, ref`)).toEqual([
      { station_id: 'stn-fx-a', ref: 'n2', source: 'auto_name' },
      { station_id: 'stn-fx-b', ref: 'n3', source: 'map_ref' },
    ]);
    // 한 정거장만 자동을 끄면 다른 정거장 대응은 남는다
    await apply([map('ls-fx-one--fx-a', { auto: false })]);
    await refresh();
    expect(
      await rows(
        `SELECT line_station_id, ref FROM osm.v_line_station_feature WHERE station_id = 'stn-fx-a' ORDER BY 1`,
      ),
    ).toEqual([{ line_station_id: 'ls-fx-two--fx-a', ref: 'n2' }]);
    await apply([map('ls-fx-two--fx-a', { auto: false })]);
    await refresh();
    expect(await rows(`SELECT ref FROM osm.v_station_feature WHERE station_id = 'stn-fx-a'`)).toEqual([]);
  });

  it('노선 relation 정차 구성원·철도 노선 선로 위 정차 위치(이름 없는 것도 150m 안)·역 묶음(0072)', async () => {
    // 나(127.05, 37.48): 시험 1호선 OSM 선로 + relation 정차 구성원 n11, 선로 옆 이름 없는 정차 위치 n12, 역 묶음 r13
    await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
      (951, '{"railway":"subway","name":"시험 1호선"}', false, ST_GeomFromText('LINESTRING(127.049 37.4795, 127.051 37.4805)', 4326))`);
    await db.query(
      `INSERT INTO osm.relation (id, tags) VALUES (9951, '{"type":"route","route":"subway","name":"시험 1호선"}')`,
    );
    await db.query(`INSERT INTO osm.relation_member (relation_id, way_id, seq) VALUES (9951, 951, 1)`);
    await db.query(`INSERT INTO osm.feature (osm_type, osm_id, kind, tags, geom) VALUES
      ('n', 11, 'stop_position', '{"public_transport":"stop_position","name":"나"}', ST_SetSRID(ST_MakePoint(127.0502, 37.4801), 4326)),
      ('n', 12, 'stop_position', '{"public_transport":"stop_position"}', ST_SetSRID(ST_MakePoint(127.0498, 37.4799), 4326)),
      ('r', 13, 'stop_area', '{"public_transport":"stop_area","name":"나역"}', ST_SetSRID(ST_MakePoint(127.0503, 37.4802), 4326))`);
    await db.query(
      `INSERT INTO osm.route_stop (relation_id, seq, osm_type, osm_id, role) VALUES (9951, 1, 'n', 11, 'stop')`,
    );
    await apply([
      {
        op: 'update',
        entity_type: 'line',
        id: 'line-fx-one',
        data: {
          osm_map: {
            relation_ids: [9951],
            way_names: [],
            bbox: null,
            priority: 0,
            include_construction: false,
            share_with: [],
            way_ids: [],
            connect_terminals: false,
            exclude_way_ids: [],
            auto: true,
            note: null,
          },
        },
      },
    ]);
    await refresh();
    expect(
      await rows(
        `SELECT ref, source FROM osm.v_line_station_feature WHERE line_station_id = 'ls-fx-one--fx-b' ORDER BY ref`,
      ),
    ).toEqual([
      { ref: 'n11', source: 'route_stop' },
      { ref: 'n12', source: 'line_stop' },
      { ref: 'n3', source: 'map_ref' },
      { ref: 'r13', source: 'stop_area' },
    ]);
  });
});

describe('시설 ↔ OSM 시설 객체(osm.v_facility_feature)', () => {
  it('영역 안 + 이름·반경', async () => {
    expect(
      await rows(`SELECT ref, source FROM osm.v_facility_feature WHERE facility_id = 'fac-fx-depot' ORDER BY ref`),
    ).toEqual([
      { ref: 'w4', source: 'auto_area' },
      { ref: 'w5', source: 'auto_name' },
    ]);
    await apply([
      { op: 'update', entity_type: 'facility', id: 'fac-fx-depot', data: { osm_map: { exclude_refs: ['w5'] } } },
    ]);
    expect(await rows(`SELECT ref FROM osm.v_facility_feature WHERE facility_id = 'fac-fx-depot'`)).toEqual([
      { ref: 'w4' },
    ]);
  });
});

describe('착공 전 노선 OSM 대응(0058 → LG-5 노선 단위)', () => {
  it('relation·공사 중 포함·bbox·제외·자동 끄기', async () => {
    await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
      (901, '{"railway":"proposed","name":"확장 시험선"}', false, ST_GeomFromText('LINESTRING(128.0 36.0, 128.01 36.01)', 4326)),
      (902, '{"railway":"construction","name":"확장 시험선"}', true, ST_GeomFromText('LINESTRING(128.01 36.01, 128.02 36.02)', 4326)),
      (903, '{"railway":"proposed","name":"확장 시험선"}', false, ST_GeomFromText('LINESTRING(129.0 35.0, 129.01 35.01)', 4326)),
      (904, '{"railway":"proposed","name":"릴레이션선"}', false, ST_GeomFromText('LINESTRING(128.1 36.1, 128.11 36.11)', 4326))`);
    await db.query(`INSERT INTO osm.relation (id, tags) VALUES (9901, '{"type":"route","name":"릴레이션선"}')`);
    await db.query(`INSERT INTO osm.relation_member (relation_id, way_id, seq) VALUES (9901, 904, 1)`);
    await apply([
      {
        op: 'create',
        entity_type: 'line',
        data: {
          id: 'line-fx-expand',
          name_ko: '확장 시험선',
          category: 'metro',
          rail_class: 'urban',
          status: null,
          checked_at: D,
          sources: [{ source_id: SRC }],
        },
      },
      {
        op: 'create',
        entity_type: 'plan',
        data: {
          id: 'plan-fx-expand',
          name_ko: '확장 시험선 사업',
          refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', source_id: SRC }],
          stage_events: [{ stage: 'basic_plan', date: { value: '2025', precision: 'year' }, source_id: SRC }],
          lines: [{ line_id: 'line-fx-expand', role: 'new' }],
          checked_at: D,
          sources: [{ source_id: SRC }],
        },
      },
    ]);
    const ways = async () =>
      (
        await rows(
          `SELECT way_id::int, source FROM osm.v_line_proposed_way WHERE line_id = 'line-fx-expand' ORDER BY way_id`,
        )
      ).map((r) => [r.way_id, r.source]);
    // 이름 자동(노선 이름 = 선로 이름): 계획 선로만(901·903)
    expect(await ways()).toEqual([
      [901, 'auto_name'],
      [903, 'auto_name'],
    ]);
    await apply([
      {
        op: 'update',
        entity_type: 'line',
        id: 'line-fx-expand',
        data: {
          osm_map: {
            way_names: ['확장 시험선'],
            relation_ids: [9901],
            include_construction: true,
            bbox: [127.9, 35.9, 128.2, 36.2],
            exclude_way_ids: [904],
            auto: false,
          },
        },
      },
    ]);
    // bbox 로 903 빠짐, 제외로 904 빠짐. 공사 중 902 는 노선 OSM 선형(osm.v_line_way)으로
    expect(await ways()).toEqual([[901, 'map_name']]);
    expect(
      (await rows(`SELECT way_id::int FROM osm.v_line_way WHERE line_id = 'line-fx-expand'`)).map((r) => r.way_id),
    ).toEqual([902]);
    // 착공 전 노선의 OSM 선형(공사 중 포함) → 철도 노선·계획 선형 품질 osm_construction
    expect(await rows(`SELECT quality FROM v_line_shape WHERE line_id = 'line-fx-expand'`)).toEqual([
      { quality: 'osm_construction' },
    ]);
    expect(await rows(`SELECT quality FROM v_plan_shape WHERE plan_id = 'plan-fx-expand'`)).toEqual([
      { quality: 'osm_construction' },
    ]);
  });
});
