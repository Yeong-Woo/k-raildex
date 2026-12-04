/**
 * osm-rail 통합 시험(Testcontainers PostGIS): 작은 추출 파일 → osm 스키마 교체·실행 기록·파생(mv_map_line·근사 좌표 역 스냅·
 * v_plan_shape osm_construction — 연장 구간 노선의 공사 선로), 멱등, 실패 시 이전 데이터 유지, Overpass 실시간 경로(가짜 응답).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { applyChangeset, ensureServiceUser, expandPlanRefs, fixtureOps, type Queryable } from '@k-raildex/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildOsmDataset,
  featureKind,
  fetchOsmLive,
  isConstructionTags,
  OSM_QUERIES,
  runImporter,
  runOsmRail,
  type OsmWaysFile,
  type OverpassPost,
} from '../src';

const way = (id: number, props: Record<string, string>, coords: [number, number][]) => ({
  type: 'Feature' as const,
  id,
  properties: { osm_id: id, ...props },
  geometry: { type: 'LineString' as const, coordinates: coords },
});

const WAYS: OsmWaysFile = {
  extracted_at: '2026-10-13T22:43:03.084Z',
  features: [
    way(101, { railway: 'subway', name: '시험 1호선', ref: '1' }, [
      [127.0, 37.5],
      [127.05, 37.48],
      [127.1, 37.45],
    ]),
    // 운영 중인데 construction 태그만 남은 way → 공사 중 아님
    way(103, { railway: 'rail', name: '다른선', construction: 'rail' }, [
      [126.9, 37.4],
      [126.95, 37.41],
    ]),
    // 좌표 1개(중복 제거 뒤) → 건너뜀
    way(104, { railway: 'rail' }, [
      [126.0, 37.0],
      [126.0, 37.0],
    ]),
  ],
};
const CONSTRUCTION: OsmWaysFile = {
  extracted_at: '2026-10-13T22:44:18.570Z',
  osm_base_timestamp: '2026-10-13T22:43:24Z',
  query: 'way["railway"="construction"]; out geom;',
  features: [
    way(102, { railway: 'construction', construction: 'subway', name: '시험 1호선' }, [
      [127.1, 37.45],
      [127.152, 37.425],
    ]),
    // rail-ways 와 겹치는 way 는 먼저 읽은 것을 쓴다
    way(101, { railway: 'construction', name: '겹침' }, [
      [0, 0],
      [1, 1],
    ]),
  ],
};
const ROUTES = {
  extracted_at: '2026-10-13T22:43:03.084Z',
  routes: [
    {
      osm_id: 9001,
      tags: { type: 'route', route: 'subway', name: '시험 1호선' },
      way_ids: [101, 102, 999],
      relation_ids: [],
    },
    { osm_id: 9002, tags: { type: 'route', route: 'tracks', name: '다른선' }, way_ids: [103], relation_ids: [9001] },
  ],
};
const MANIFEST = {
  extracted_at: '2026-10-13T22:43:03.084Z',
  osm_base_timestamp: '2026-10-13T22:41:23Z',
  queries: { ways_capital: 'Q-ways', ways_highspeed: 'Q-hs', routes_capital: 'Q-routes', routes_tracks_kr: 'Q-tracks' },
};

function writeDir(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'osm-'));
  for (const [k, v] of Object.entries(files)) writeFileSync(join(dir, k), JSON.stringify(v));
  return dir;
}

describe('featureKind(0072 정거장 시설)', () => {
  it('승강장·정차 위치·역 묶음·역사 건물, 역 종류가 먼저', () => {
    expect(featureKind({ railway: 'platform' })).toBe('platform');
    expect(featureKind({ public_transport: 'platform', train: 'yes' })).toBe('platform');
    expect(featureKind({ public_transport: 'stop_position', subway: 'yes' })).toBe('stop_position');
    expect(featureKind({ railway: 'stop' })).toBe('stop_position');
    expect(featureKind({ public_transport: 'stop_area', name: '서울역' })).toBe('stop_area');
    expect(featureKind({ building: 'train_station' })).toBe('station_building');
    expect(featureKind({ building: 'train_station', railway: 'station' })).toBe('station');
  });
});

describe('buildOsmDataset', () => {
  it('way·relation·member 정규화', () => {
    const part = <T>(name: string, data: T) => ({ name, data, sha256: name });
    const ds = buildOsmDataset({
      ways: part('rail-ways.geojson', WAYS),
      construction: part('rail-construction-kr.geojson', CONSTRUCTION),
      routes: part('rail-routes.json', ROUTES),
      manifest: MANIFEST,
      origin: 'raw',
    });
    expect(ds.ways.map((w) => [w.id, w.extract, w.is_construction])).toEqual([
      [101, 'ways', false],
      [102, 'construction', true],
      [103, 'ways', false],
    ]);
    expect(ds.ways[0]!.tags).toEqual({ railway: 'subway', name: '시험 1호선', ref: '1' });
    expect(ds.members.filter((m) => m.relation_id === 9001).map((m) => [m.way_id, m.seq])).toEqual([
      [101, 1],
      [102, 2],
      [999, 3],
    ]);
    expect(ds.stats).toMatchObject({
      ways: 3,
      ways_construction: 1,
      ways_from_construction_file: 1,
      ways_skipped: 1,
      relations: 2,
      members_missing_way: 1,
      sub_relation_members_skipped: 1,
    });
    expect(ds.extracts.map((e) => [e.kind, e.overpass_query])).toEqual([
      ['ways', 'Q-ways\n\nQ-hs'],
      ['construction', 'way["railway"="construction"]; out geom;'],
      ['routes', 'Q-routes\n\nQ-tracks'],
    ]);
    expect(ds.extracts[0]!.bbox).toEqual([126.9, 37.4, 127.1, 37.5]);
    expect(isConstructionTags({ railway: 'rail', construction: 'rail' })).toBe(false);
  });
});

describe('osm-rail 수집기(DB)', () => {
  let fx: FreshDb;
  let dir: string;
  const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) =>
    (await fx.client.query(sql, p)).rows as T[];

  beforeAll(async () => {
    fx = await freshDb();
    const author = await ensureServiceUser(fx.client, 'system', 'test');
    await applyChangeset(fx.client, {
      title: '픽스처',
      origin: 'legacy_migration',
      author_id: author,
      ops: [
        ...fixtureOps(),
        { op: 'update', entity_type: 'line', id: 'line-fx-one', data: { osm_map: { relation_ids: [9001] } } },
        // 연장 공사 선로(102)는 연장 구간 노선(line-fx-ext, LG-3)이 지정으로 갖는다(같은 우선순위면 노선 id 순으로 먼저 차지)
        {
          op: 'update',
          entity_type: 'line',
          id: 'line-fx-ext',
          data: { osm_map: { way_ids: [102], include_construction: true } },
        },
        // 같은 relation 을 bbox 로 나눔: way 가운데 꼭짓점이 bbox 안인 way(101)만, 우선순위가 앞서므로 먼저 차지
        {
          op: 'update',
          entity_type: 'line',
          id: 'line-fx-two',
          data: { osm_map: { relation_ids: [9001], bbox: [127.04, 37.47, 127.06, 37.49], priority: -1 } },
        },
      ],
    });
    dir = writeDir({
      'rail-ways.geojson': WAYS,
      'rail-construction-kr.geojson': CONSTRUCTION,
      'rail-routes.json': ROUTES,
      'manifest.json': MANIFEST,
    });
  });
  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    await fx?.close();
  });

  it('dry-run 은 쓰지 않는다', async () => {
    const r = await runImporter(fx.client, 'osm-rail', { fromRaw: dir, dryRun: true });
    expect(r.runId).toBeNull();
    expect(r.stats.ways).toBe(3);
    expect((await q(`SELECT 1 FROM osm.way`)).length).toBe(0);
  });

  it('교체·실행 기록·파생 갱신(선형·근사 좌표 역 스냅·계획 osm_construction)', async () => {
    const r = await runImporter(fx.client, 'osm-rail', { fromRaw: dir });
    expect(r.runId).toBeGreaterThan(0);
    expect(r.stats).toMatchObject({
      inserted_ways: 3,
      inserted_relations: 2,
      inserted_members: 4,
      lines_with_geometry: 2,
      ways_assigned: 2,
      map_line_rows: 2,
      stations_snapped: 1,
      plans_osm_construction: 1,
    });
    const ex = await q<{ kind: string; sha256: string; fetched_at: Date }>(
      `SELECT kind, sha256, fetched_at FROM osm.extract ORDER BY id`,
    );
    expect(ex.map((e) => e.kind)).toEqual(['ways', 'construction', 'routes']);
    expect(ex[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
    const w = await q<{ id: string; is_construction: boolean; n: number; tags: Record<string, string> }>(
      `SELECT id, is_construction, ST_NPoints(geom) AS n, tags FROM osm.way ORDER BY id`,
    );
    expect(w.map((x) => [Number(x.id), x.is_construction, x.n])).toEqual([
      [101, false, 3],
      [102, true, 2],
      [103, false, 2],
    ]);
    const run = await q<{ status: string; task: string; log: string }>(
      `SELECT status, task, log FROM ingest.run WHERE id = $1`,
      [r.runId],
    );
    expect(run[0]).toMatchObject({ status: 'done', task: 'osm-rail' });
    expect(run[0]!.log).toContain('relation 2');
    const snap = await q<{ snapped: boolean }>(`SELECT snapped FROM mv_map_station WHERE station_id = 'stn-fx-d'`);
    expect(snap[0]!.snapped).toBe(true);
    // 자체 테이블의 좌표는 그대로(C-6)
    // 0072: 좌표는 정거장에(픽스처는 라의 첫 정거장 ls-fx-ext--fx-d)
    const own = await q<{ x: number }>(
      `SELECT ST_X(geom::geometry) AS x FROM line_station WHERE id = 'ls-fx-ext--fx-d'`,
    );
    expect(own[0]!.x).toBeCloseTo(127.15, 6);
    const assigned = await q<{ line_id: string; way_id: string }>(
      `SELECT line_id, way_id FROM osm.v_line_way ORDER BY way_id`,
    );
    expect(assigned.map((a) => [a.line_id, Number(a.way_id)])).toEqual([
      ['line-fx-two', 101],
      ['line-fx-ext', 102],
    ]);
    const shape = await q<{ quality: string; odbl: boolean; t: string }>(
      `SELECT quality, odbl, ST_GeometryType(geom) AS t FROM v_plan_shape WHERE plan_id = 'plan-fx-ext'`,
    );
    expect(shape[0]).toEqual({ quality: 'osm_construction', odbl: true, t: 'ST_MultiLineString' });
  });

  it('다시 돌리면 같은 결과(전체 교체)', async () => {
    const r = await runOsmRail(fx.client, { fromRaw: dir });
    expect(r.stats).toMatchObject({ deleted_ways: 3, inserted_ways: 3, deleted_extracts: 3 });
    expect((await q(`SELECT 1 FROM osm.extract`)).length).toBe(3);
    expect((await q(`SELECT 1 FROM osm.relation_member`)).length).toBe(4);
  });

  it('바뀐 점(0061): way 가 없어지면 노선 선형 없어짐·지정 id 끊김, 되돌리면 생김', async () => {
    const author = await ensureServiceUser(fx.client, 'system', 'test');
    const setMap = (osm_map: Record<string, unknown>) =>
      applyChangeset(fx.client, {
        title: 'OSM 대응',
        origin: 'admin_edit',
        author_id: author,
        ops: [{ op: 'update', entity_type: 'line', id: 'line-fx-one', data: { osm_map } }],
      });
    await setMap({ relation_ids: [9001], way_ids: [101] });
    const without101 = writeDir({
      'rail-ways.geojson': { ...WAYS, features: WAYS.features.filter((f) => f.id !== 101) },
      // 공사 중 파일에도 같은 id(겹침) 가 있어 함께 뺀다
      'rail-construction-kr.geojson': { ...CONSTRUCTION, features: CONSTRUCTION.features.filter((f) => f.id !== 101) },
      'rail-routes.json': ROUTES,
      'manifest.json': MANIFEST,
    });
    const changes = async (runId: number | null) =>
      (
        await q<{ kind: string; entity_id: string; detail: Record<string, unknown>; before: boolean; after: boolean }>(
          `SELECT kind, entity_id, detail, geom_before IS NOT NULL AS before, geom_after IS NOT NULL AS after
             FROM osm.run_change WHERE run_id = $1 ORDER BY kind, entity_id`,
          [runId],
        )
      ).map((r) => [r.kind, r.entity_id, r.before, r.after, r.detail.ref ?? null, r.detail.new ?? null]);
    const r1 = await runOsmRail(fx.client, { fromRaw: without101 });
    expect(await changes(r1.runId)).toEqual([
      ['line_lost', 'line-fx-two', true, false, null, null],
      ['ref_missing', 'line-fx-one', true, false, 'w101', true],
    ]);
    expect(r1.stats.changes).toEqual({ line_lost: 1, ref_missing: 1 });
    const r2 = await runOsmRail(fx.client, { fromRaw: dir });
    expect(await changes(r2.runId)).toEqual([['line_gained', 'line-fx-two', false, true, null, null]]);
    await setMap({ relation_ids: [9001] });
    rmSync(without101, { recursive: true, force: true });
  });

  it('공용 구간(share_with)·개별 way(way_ids): 먼저 차지한 노선이 있어도 함께 배정', async () => {
    const author = await ensureServiceUser(fx.client, 'system', 'test');
    await applyChangeset(fx.client, {
      title: '공용 구간',
      origin: 'admin_edit',
      author_id: author,
      ops: [
        {
          op: 'update',
          entity_type: 'line',
          id: 'line-fx-one',
          data: { osm_map: { relation_ids: [9001], share_with: ['line-fx-two'], way_ids: [103] } },
        },
      ],
    });
    const assigned = await q<{ line_id: string; way_id: string }>(
      `SELECT line_id, way_id FROM osm.v_line_way ORDER BY way_id, line_id`,
    );
    expect(assigned.map((a) => [a.line_id, Number(a.way_id)])).toEqual([
      ['line-fx-one', 101],
      ['line-fx-two', 101],
      ['line-fx-ext', 102],
      ['line-fx-one', 103],
    ]);
    // 되돌림(뒤 시험은 원래 배정을 기대)
    await applyChangeset(fx.client, {
      title: '되돌림',
      origin: 'admin_edit',
      author_id: author,
      ops: [{ op: 'update', entity_type: 'line', id: 'line-fx-one', data: { osm_map: { relation_ids: [9001] } } }],
    });
  });

  it('옛 선로(0041): 폐지 노선에만 배정하고 폐지 노선에는 옛 선로만(이름·old_name)', async () => {
    const author = await ensureServiceUser(fx.client, 'system', 'test');
    // 같은 이름의 옛 선로(105)와 old_name 만 있는 옛 선로(106) — osm 스키마는 기계적 쓰기 경로라 시험에서 직접 넣는다
    await fx.client.query(
      `INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
         (105, '{"railway":"abandoned","name":"시험 1호선"}', false, ST_GeomFromText('LINESTRING(127.3 37.3, 127.31 37.31)', 4326)),
         (106, '{"railway":"disused","name":"시험 자전거길","old_name":"시험옛선"}', false, ST_GeomFromText('LINESTRING(127.31 37.31, 127.32 37.32)', 4326))`,
    );
    await applyChangeset(fx.client, {
      title: '옛 노선',
      origin: 'admin_edit',
      author_id: author,
      ops: [
        {
          op: 'create',
          entity_type: 'line',
          data: {
            id: 'line-fx-old',
            name_ko: '시험 1호선 (구)',
            category: 'conventional',
            rail_class: 'conventional',
            status: 'closed',
            checked_at: '2026-11-28',
            sources: [{ source_id: 'src-fixture-notice' }],
            osm_map: { way_names: ['시험 1호선', '시험옛선'] },
          },
        },
        {
          op: 'update',
          entity_type: 'line',
          id: 'line-fx-one',
          data: { osm_map: { relation_ids: [9001], way_names: ['시험 1호선'] } },
        },
      ],
    });
    const assigned = await q<{ line_id: string; way_id: string }>(
      `SELECT line_id, way_id FROM osm.v_line_way ORDER BY way_id, line_id`,
    );
    const pairs = assigned.map((a) => [a.line_id, Number(a.way_id)]);
    expect(pairs.filter(([l]) => l === 'line-fx-old')).toEqual([
      ['line-fx-old', 105],
      ['line-fx-old', 106],
    ]);
    // 운영 노선은 같은 이름이어도 옛 선로를 받지 않는다
    expect(pairs.filter(([, w]) => w === 105 || w === 106).map(([l]) => l)).toEqual(['line-fx-old', 'line-fx-old']);
    // 되돌림
    await applyChangeset(fx.client, {
      title: '되돌림',
      origin: 'admin_edit',
      author_id: author,
      ops: [
        { op: 'delete', entity_type: 'line', id: 'line-fx-old', reason: '시험 정리' },
        { op: 'update', entity_type: 'line', id: 'line-fx-one', data: { osm_map: { relation_ids: [9001] } } },
      ],
    });
    await fx.client.query(`DELETE FROM osm.way WHERE id IN (105, 106)`);
  });

  it('운행 중지 노선(0048): 옛 선로(disused)와 운영 선로를 모두 받는다', async () => {
    const author = await ensureServiceUser(fx.client, 'system', 'test');
    await fx.client.query(
      `INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
         (107, '{"railway":"disused","name":"시험 휴지선"}', false, ST_GeomFromText('LINESTRING(127.4 37.4, 127.41 37.41)', 4326)),
         (108, '{"railway":"rail","name":"시험 휴지선"}', false, ST_GeomFromText('LINESTRING(127.41 37.41, 127.42 37.42)', 4326))`,
    );
    const line = (status: string) => ({
      id: 'line-fx-susp',
      name_ko: '시험 휴지선',
      category: 'conventional',
      rail_class: 'conventional',
      status,
      checked_at: '2026-11-29',
      sources: [{ source_id: 'src-fixture-notice' }],
      osm_map: { way_names: ['시험 휴지선'] },
    });
    await applyChangeset(fx.client, {
      title: '운행 중지 노선',
      origin: 'admin_edit',
      author_id: author,
      ops: [{ op: 'create', entity_type: 'line', data: line('suspended') }],
    });
    const ways = async () =>
      (
        await q<{ way_id: string }>(`SELECT way_id FROM osm.v_line_way WHERE line_id = 'line-fx-susp' ORDER BY way_id`)
      ).map((r) => Number(r.way_id));
    expect(await ways()).toEqual([107, 108]);
    // 영업으로 바꾸면 운영 선로만
    await applyChangeset(fx.client, {
      title: '영업',
      origin: 'admin_edit',
      author_id: author,
      ops: [{ op: 'update', entity_type: 'line', id: 'line-fx-susp', data: { status: 'operating' } }],
    });
    expect(await ways()).toEqual([108]);
    await applyChangeset(fx.client, {
      title: '되돌림',
      origin: 'admin_edit',
      author_id: author,
      ops: [{ op: 'delete', entity_type: 'line', id: 'line-fx-susp', reason: '시험 정리' }],
    });
    await fx.client.query(`DELETE FROM osm.way WHERE id IN (107, 108)`);
  });

  it('계획 선로(0056 → LG-5): 운영 철도 노선·시설에는 배정하지 않고 착공 전 노선 선형(osm_proposed)에만 — 이름 자동·철도 노선 OSM 대응', async () => {
    const author = await ensureServiceUser(fx.client, 'system', 'test');
    await fx.client.query(
      `INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
         (109, '{"railway":"proposed","proposed":"subway","name":"시험 1호선"}', false, ST_GeomFromText('LINESTRING(127.5 37.5, 127.51 37.51)', 4326)),
         (110, '{"proposed:railway":"tram","name":"시험 트램선 (예정)"}', false, ST_GeomFromText('LINESTRING(127.6 37.6, 127.61 37.61)', 4326)),
         (111, '{"railway":"proposed","name":"시험 2호선 대체 계획선"}', false, ST_GeomFromText('LINESTRING(127.7 37.7, 127.71 37.71)', 4326))`,
    );
    const SRC = [{ source_id: 'src-fixture-notice' }];
    await applyChangeset(fx.client, {
      title: '계획 선로',
      origin: 'admin_edit',
      author_id: author,
      ops: expandPlanRefs([
        // 같은 이름(시험 1호선)의 계획 선로가 있어도 운영 노선에는 붙지 않는다
        {
          op: 'update',
          entity_type: 'line',
          id: 'line-fx-one',
          data: { osm_map: { relation_ids: [9001], way_names: ['시험 1호선'] } },
        },
        {
          op: 'create',
          entity_type: 'line',
          data: {
            id: 'line-fx-tram',
            name_ko: '시험 트램선',
            category: 'tram',
            rail_class: 'urban',
            status: null,
            checked_at: '2026-11-29',
            sources: SRC,
          },
        },
        {
          op: 'create',
          entity_type: 'plan',
          data: {
            id: 'plan-fx-tram',
            name_ko: '시험 트램선 사업',
            refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', source_id: 'src-fixture-notice' }],
            stage_events: [
              { stage: 'plan_listed', date: { value: '2025', precision: 'year' }, source_id: 'src-fixture-notice' },
            ],
            lines: [{ line_id: 'line-fx-tram', role: 'new' }],
            checked_at: '2026-11-29',
            sources: SRC,
          },
        },
        // 도면 추출(traced) 선형이 있는 착공 전 노선은 OSM 계획 선형보다 자체 선형이 먼저
        {
          op: 'update',
          entity_type: 'line',
          id: 'line-fx-replace',
          data: { osm_map: { way_names: ['시험 2호선 대체 계획선', '시험 1호선'] } },
        },
      ]),
    });
    const lineWays = await q<{ way_id: string }>(`SELECT way_id FROM osm.v_line_way WHERE way_id IN (109, 110, 111)`);
    expect(lineWays).toEqual([]);
    const proposed = await q<{ line_id: string; way_id: string; source: string }>(
      `SELECT line_id, way_id, source FROM osm.v_line_proposed_way ORDER BY line_id, way_id`,
    );
    expect(proposed.map((r) => [r.line_id, Number(r.way_id), r.source])).toEqual([
      ['line-fx-replace', 109, 'map_name'],
      ['line-fx-replace', 111, 'map_name'],
      ['line-fx-tram', 110, 'auto_name'],
    ]);
    const shapes = await q<{ plan_id: string; quality: string; odbl: boolean }>(
      `SELECT plan_id, quality, odbl FROM v_plan_shape WHERE plan_id IN ('plan-fx-tram', 'plan-fx-replace') ORDER BY plan_id`,
    );
    expect(shapes).toEqual([
      { plan_id: 'plan-fx-replace', quality: 'traced', odbl: false },
      { plan_id: 'plan-fx-tram', quality: 'osm_proposed', odbl: true },
    ]);
    await applyChangeset(fx.client, {
      title: '되돌림',
      origin: 'admin_edit',
      author_id: author,
      ops: [
        // 연결을 먼저 끊어야 노선을 지울 수 있다(V-H12·V-H17)
        { op: 'update', entity_type: 'plan', id: 'plan-fx-tram', data: { lines: [] } },
        { op: 'delete', entity_type: 'line', id: 'line-fx-tram', reason: '시험 정리' },
        { op: 'delete', entity_type: 'plan', id: 'plan-fx-tram', reason: '시험 정리' },
        { op: 'update', entity_type: 'line', id: 'line-fx-replace', data: { osm_map: null } },
        { op: 'update', entity_type: 'line', id: 'line-fx-one', data: { osm_map: { relation_ids: [9001] } } },
      ],
    });
    await fx.client.query(`DELETE FROM osm.way WHERE id IN (109, 110, 111)`);
    expect(await q(`SELECT 1 FROM osm.v_line_proposed_way`)).toEqual([]);
  });

  it('쓰기 도중 실패하면 ROLLBACK — 이전 데이터 유지, 실행 기록 failed', async () => {
    const failing: Queryable = {
      query: ((sql: string, p?: unknown[]) => {
        if (typeof sql === 'string' && sql.includes('INSERT INTO osm.relation_member'))
          return Promise.reject(new Error('boom'));
        return fx.client.query(sql, p);
      }) as Queryable['query'],
    };
    await expect(runOsmRail(failing, { fromRaw: dir })).rejects.toThrow('boom');
    expect((await q(`SELECT 1 FROM osm.way`)).length).toBe(3);
    expect((await q(`SELECT 1 FROM osm.relation_member`)).length).toBe(4);
    const last = await q<{ status: string }>(
      `SELECT status FROM ingest.run WHERE task = 'osm-rail' ORDER BY id DESC LIMIT 1`,
    );
    expect(last[0]!.status).toBe('failed');
  });

  it('추출 파일이 없으면 실패', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'osm-empty-'));
    await expect(runOsmRail(fx.client, { fromRaw: empty })).rejects.toThrow(/OSM 추출 파일 없음/);
    rmSync(empty, { recursive: true, force: true });
  });

  it('실시간(Overpass, 가짜 응답): 429 재시도 뒤 같은 형식으로 적재', async () => {
    const calls: string[] = [];
    let first = true;
    const el = (id: number, tags: Record<string, string>, pts: [number, number][]) => ({
      type: 'way',
      id,
      tags,
      geometry: pts.map(([lon, lat]) => ({ lon, lat })),
    });
    const post: OverpassPost = async (_endpoint, query) => {
      calls.push(query);
      if (first) {
        first = false;
        return { status: 429, text: 'busy' };
      }
      const base = { osm3s: { timestamp_osm_base: '2026-11-20T00:00:00Z' } };
      if (query === OSM_QUERIES.ways_capital)
        return {
          status: 200,
          text: JSON.stringify({
            ...base,
            elements: [
              el(101, { railway: 'subway', name: '시험 1호선' }, [
                [127.0, 37.5],
                [127.1, 37.45],
              ]),
            ],
          }),
        };
      if (query === OSM_QUERIES.ways_tracks_members_kr)
        return {
          status: 200,
          text: JSON.stringify({
            ...base,
            elements: [
              el(103, { railway: 'rail', service: 'yard', name: '시험기지선' }, [
                [127.1, 37.45],
                [127.12, 37.46],
              ]),
            ],
          }),
        };
      if (query === OSM_QUERIES.ways_yards_kr)
        return {
          status: 200,
          text: JSON.stringify({
            ...base,
            elements: [
              el(104, { railway: 'rail', service: 'yard' }, [
                [127.2, 37.3],
                [127.21, 37.31],
              ]),
            ],
          }),
        };
      if (query === OSM_QUERIES.ways_old_kr)
        return {
          status: 200,
          text: JSON.stringify({
            ...base,
            elements: [
              el(105, { railway: 'abandoned', name: '시험 옛선' }, [
                [127.3, 37.3],
                [127.31, 37.31],
              ]),
            ],
          }),
        };
      if (query === OSM_QUERIES.ways_proposed_kr)
        return {
          status: 200,
          text: JSON.stringify({
            ...base,
            elements: [
              el(106, { railway: 'proposed', proposed: 'subway', name: '시험 1호선' }, [
                [127.152, 37.425],
                [127.2, 37.4],
              ]),
            ],
          }),
        };
      if (query === OSM_QUERIES.features_points_kr)
        return {
          status: 200,
          text: JSON.stringify({
            ...base,
            elements: [
              {
                type: 'node',
                id: 201,
                lat: 37.45,
                lon: 127.15,
                tags: { railway: 'station', name: '시험역', extra: 'x' },
              },
              {
                type: 'way',
                id: 202,
                center: { lat: 37.3, lon: 127.2 },
                tags: { landuse: 'railway', name: '시험차량기지' },
              },
              {
                type: 'node',
                id: 203,
                lat: 37.46,
                lon: 127.16,
                tags: { 'construction:railway': 'station', name: '새역' },
              },
            ],
          }),
        };
      if (query === OSM_QUERIES.features_areas_kr)
        return {
          status: 200,
          text: JSON.stringify({
            ...base,
            elements: [
              {
                type: 'way',
                id: 202,
                geometry: [
                  { lon: 127.19, lat: 37.29 },
                  { lon: 127.21, lat: 37.29 },
                  { lon: 127.21, lat: 37.31 },
                  { lon: 127.19, lat: 37.29 },
                ],
              },
            ],
          }),
        };
      if (query === OSM_QUERIES.ways_construction_kr)
        return {
          status: 200,
          text: JSON.stringify({
            ...base,
            elements: [
              el(102, { railway: 'construction', name: '시험 1호선' }, [
                [127.1, 37.45],
                [127.152, 37.425],
              ]),
            ],
          }),
        };
      if (query === OSM_QUERIES.routes_capital)
        return {
          status: 200,
          text: JSON.stringify({
            ...base,
            elements: [
              {
                type: 'relation',
                id: 9001,
                tags: { type: 'route', route: 'subway', name: '시험 1호선', extra: 'x' },
                members: [
                  { type: 'way', ref: 101, role: '' },
                  { type: 'way', ref: 102, role: '' },
                  { type: 'node', ref: 5, role: 'stop' },
                ],
              },
            ],
          }),
        };
      return { status: 200, text: JSON.stringify({ ...base, elements: [] }) };
    };
    // 재시도 대기(기본 15초×n)를 줄여 부른다
    const input = await fetchOsmLive({ post, pauseMs: 0, retry: { attempts: 3, waitMs: 1 } });
    // 0072: 역 묶음(stop_areas_kr) 쿼리가 하나 늘었다
    expect(calls.length).toBe(13);
    const ds = buildOsmDataset(input);
    // 0072: 노선 relation 의 정차 구성원(role stop)은 route_stop 으로, 선로(way)가 아니다
    expect(ds.routeStops).toEqual([expect.objectContaining({ osm_type: 'n', osm_id: 5, role: 'stop', seq: 1 })]);
    expect(ds.ways.map((w) => [w.id, w.is_construction])).toEqual([
      [101, false],
      [102, true],
      [103, false],
      [104, false],
      [105, false],
      [106, false],
    ]);
    expect(ds.ways.find((w) => w.id === 106)!.tags).toMatchObject({ railway: 'proposed', proposed: 'subway' });
    expect(ds.relations[0]!.tags).toEqual({ type: 'route', route: 'subway', name: '시험 1호선' });
    expect(ds.extracts.map((e) => e.overpass_query?.includes('area["ISO3166-1"="KR"]'))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(ds.features.map((f) => [f.type, f.id, f.kind, !!f.area])).toEqual([
      ['n', 201, 'station', false],
      ['n', 203, 'station_construction', false],
      ['w', 202, 'rail_area', true],
    ]);
    expect(ds.features[0]!.tags).toEqual({ railway: 'station', name: '시험역' });
    expect(ds.extracts[0]!.note).toContain('2026-11-20T00:00:00Z');
  });
});
