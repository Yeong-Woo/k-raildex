/** [OSM 객체] 둘러보기(2026-11-30): 역·시설(osm.feature)·노선(osm.relation) 목록·필터·세부·지도 GeoJSON */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { applyChangeset, DomainError, ensureServiceUser, fixtureOps, osmObject, osmObjects } from '../src';

let fx: FreshDb;
let db: pg.Client;

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  const author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
  // 가(127.0, 37.5) 옆 "가역"(대응됨), 먼 "엉뚱역"(대응 없음), 공사 중 역, 철도 부지(시설 분류)
  await db.query(`INSERT INTO osm.feature (osm_type, osm_id, kind, tags, geom, area) VALUES
    ('n', 1, 'station', '{"railway":"station","name":"가역","name:en":"Ga","ref":"K1"}', ST_SetSRID(ST_MakePoint(127.0005, 37.5), 4326), NULL),
    ('n', 2, 'station', '{"railway":"station","name":"엉뚱역"}', ST_SetSRID(ST_MakePoint(128.5, 36.0), 4326), NULL),
    ('n', 3, 'station_construction', '{"construction:railway":"station","name":"공사역"}', ST_SetSRID(ST_MakePoint(128.6, 36.1), 4326), NULL),
    ('w', 4, 'rail_area', '{"landuse":"railway","name":"시험기지 부지"}', ST_SetSRID(ST_MakePoint(127.3, 37.3), 4326),
       ST_Multi(ST_MakeEnvelope(127.29, 37.29, 127.31, 37.31, 4326)))`);
  await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
    (901, '{"railway":"rail","name":"시험선"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.0, 37.5), ST_MakePoint(127.05, 37.48)), 4326)),
    (902, '{"railway":"construction","name":"시험선"}', true, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.05, 37.48), ST_MakePoint(127.1, 37.46)), 4326)),
    (903, '{"railway":"rail","name":"딴선"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(128.0, 36.0), ST_MakePoint(128.1, 36.0)), 4326))`);
  await db.query(`INSERT INTO osm.relation (id, tags) VALUES
    (9901, '{"type":"route","route":"train","name":"시험선","ref":"101"}'),
    (9902, '{"type":"route","route":"subway","name":"딴선"}')`);
  await db.query(`INSERT INTO osm.relation_member (relation_id, way_id, role, seq) VALUES
    (9901, 901, NULL, 1), (9901, 902, NULL, 2), (9902, 903, NULL, 1)`);
  await applyChangeset(db, {
    title: '노선 OSM 대응',
    origin: 'admin_edit',
    author_id: author,
    ops: [{ op: 'update', entity_type: 'line', id: 'line-fx-one', data: { osm_map: { relation_ids: [9901] } } }],
  });
  await db.query('SELECT refresh_derived()');
});
afterAll(async () => fx?.close());

describe('osmObjects', () => {
  it('역: 역 종류만, 대응·종류 필터, 이름·ref·id 검색', async () => {
    const all = await osmObjects(db, { category: 'station' });
    expect(all.items.map((i) => i.ref).sort()).toEqual(['n1', 'n2', 'n3']);
    expect(all.kinds).toEqual({ station: 2, station_construction: 1 });
    const ga = all.items.find((i) => i.ref === 'n1')!;
    expect(ga).toMatchObject({ name: '가역', name_en: 'Ga', ref_tag: 'K1', point: [127.0005, 37.5] });
    expect(ga.matches).toEqual([expect.objectContaining({ type: 'station', id: 'stn-fx-a', source: 'auto_name' })]);
    const refs = async (q: Parameters<typeof osmObjects>[1]) => (await osmObjects(db, q)).items.map((i) => i.ref);
    expect(await refs({ category: 'station', match: 'matched' })).toEqual(['n1']);
    expect((await refs({ category: 'station', match: 'unmatched' })).sort()).toEqual(['n2', 'n3']);
    expect(await refs({ category: 'station', kind: 'station_construction' })).toEqual(['n3']);
    expect(await refs({ category: 'station', q: '엉뚱' })).toEqual(['n2']);
    expect(await refs({ category: 'station', q: 'K1' })).toEqual(['n1']);
    expect(await refs({ category: 'station', q: 'n3' })).toEqual(['n3']);
    const page = await osmObjects(db, { category: 'station', limit: 1, offset: 1 });
    expect(page).toMatchObject({ total: 3, limit: 1, offset: 1 });
    expect(page.items).toHaveLength(1);
  });

  it('시설: 역 종류가 아닌 객체', async () => {
    const r = await osmObjects(db, { category: 'facility' });
    expect(r.items.map((i) => i.ref)).toEqual(['w4']);
    expect(r.items[0]).toMatchObject({ kind: 'rail_area', has_area: true });
  });

  it('노선: relation, 지정·선로 공유 대응과 구성 선로 수', async () => {
    const r = await osmObjects(db, { category: 'line' });
    expect(r.kinds).toEqual({ train: 1, subway: 1 });
    const test = r.items.find((i) => i.ref === 'r9901')!;
    expect(test).toMatchObject({ kind: 'train', ref_tag: '101', ways: 2, ways_construction: 1 });
    expect(test.length_km).toBeGreaterThan(5);
    expect(test.matches).toEqual([expect.objectContaining({ type: 'line', id: 'line-fx-one', source: 'relation' })]);
    expect((await osmObjects(db, { category: 'line', match: 'unmatched' })).items.map((i) => i.ref)).toEqual(['r9902']);
  });

  it('잘못된 질의는 거부', async () => {
    await expect(osmObjects(db, { category: 'bad' as 'line' })).rejects.toBeInstanceOf(DomainError);
    await expect(osmObjects(db, { category: 'line', limit: 1000 })).rejects.toBeInstanceOf(DomainError);
  });
});

describe('osmObject', () => {
  it('역: 태그·대응 + 지도(OSM 점 + 대응 역 그룹의 자체 좌표)', async () => {
    const d = await osmObject(db, 'station', 'n1');
    expect(d.tags).toMatchObject({ name: '가역', railway: 'station' });
    const roles = d.geojson.features.map((f) => f.properties?.role);
    expect(roles).toContain('osm_point');
    expect(d.geojson.features.find((f) => f.properties?.role === 'entity')?.properties).toMatchObject({
      entity_type: 'station',
      id: 'stn-fx-a',
    });
  });

  it('시설: 영역이 있으면 영역도', async () => {
    const d = await osmObject(db, 'facility', 'w4');
    expect(d.geojson.features.map((f) => f.properties?.role)).toEqual(['osm_area', 'osm_point']);
  });

  it('노선: 구성 선로(순서·공사 중·배정 노선)와 선로 GeoJSON', async () => {
    const d = await osmObject(db, 'line', 'r9901');
    expect(d.members).toEqual([
      expect.objectContaining({ way_id: 901, is_construction: false, line_ids: ['line-fx-one'] }),
      expect.objectContaining({ way_id: 902, is_construction: true }),
    ]);
    expect(d.geojson.features.map((f) => f.properties?.role)).toEqual(['osm_way', 'osm_way_construction']);
  });

  it('없는 객체·잘못된 ref', async () => {
    await expect(osmObject(db, 'station', 'n999')).rejects.toMatchObject({ code: 'not_found' });
    await expect(osmObject(db, 'line', 'n1')).rejects.toMatchObject({ code: 'not_found' });
    await expect(osmObject(db, 'station', 'x1')).rejects.toBeInstanceOf(DomainError);
  });
});
