/** [OSM 객체] 둘러보기(2026-11-30): 역·시설(osm.feature)·철도 노선(osm.relation) 목록·필터·세부·지도 GeoJSON */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import {
  applyChangeset,
  DomainError,
  ensureServiceUser,
  fixtureOps,
  osmLinkCandidates,
  osmObject,
  osmObjects,
  lineOwnGeometry,
} from '../src';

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
    (903, '{"railway":"rail","name":"딴선"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(128.0, 36.0), ST_MakePoint(128.1, 36.0)), 4326)),
    (904, '{"railway":"abandoned","name":"옛선"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(129.0, 35.0), ST_MakePoint(129.1, 35.0)), 4326)),
    (905, '{"railway":"construction","name":"새선"}', true, ST_SetSRID(ST_MakeLine(ST_MakePoint(129.0, 35.5), ST_MakePoint(129.1, 35.5)), 4326)),
    (906, '{"railway":"proposed","name":"꿈선"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(129.0, 36.5), ST_MakePoint(129.1, 36.5)), 4326)),
    (907, '{"railway":"proposed","proposed:railway":"subway","name":"시험신선"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.2, 37.2), ST_MakePoint(127.25, 37.2)), 4326)),
    (908, '{"railway":"proposed","proposed:railway":"subway","name":"시험신선"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.25, 37.2), ST_MakePoint(127.3, 37.2)), 4326)),
    (909, '{"railway":"proposed"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.4, 37.2), ST_MakePoint(127.45, 37.2)), 4326))`);
  await db.query(`INSERT INTO osm.relation (id, tags) VALUES
    (9901, '{"type":"route","route":"train","name":"시험선","ref":"101"}'),
    (9902, '{"type":"route","route":"subway","name":"딴선"}'),
    (9903, '{"type":"route","route":"tracks","name":"옛선"}'),
    (9904, '{"type":"route","route":"tracks","name":"새선"}'),
    (9905, '{"type":"route","route":"tracks","name":"꿈선"}')`);
  await db.query(`INSERT INTO osm.relation_member (relation_id, way_id, role, seq) VALUES
    (9901, 901, NULL, 1), (9901, 902, NULL, 2), (9902, 903, NULL, 1),
    (9903, 904, NULL, 1), (9904, 905, NULL, 1), (9905, 906, NULL, 1)`);
  await applyChangeset(db, {
    title: '노선 OSM 대응',
    origin: 'admin_edit',
    author_id: author,
    ops: [
      { op: 'update', entity_type: 'line', id: 'line-fx-one', data: { osm_map: { relation_ids: [9901] } } },
      // LG-5: 계획 선로·relation 은 착공 전 노선(공사 중 연장 구간·계획 상태 대체 신선)의 OSM 대응에
      { op: 'update', entity_type: 'line', id: 'line-fx-ext', data: { osm_map: { way_names: ['시험신선'] } } },
      { op: 'update', entity_type: 'line', id: 'line-fx-replace', data: { osm_map: { relation_ids: [9902] } } },
    ],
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
    // 0072: 정거장 대응 — 가의 시험 1호선·2호선 정거장(같은 좌표)
    expect(ga.matches.map((m) => [m.type, m.id, m.source]).sort()).toEqual([
      ['line_station', 'ls-fx-one--fx-a', 'auto_name'],
      ['line_station', 'ls-fx-two--fx-a', 'auto_name'],
    ]);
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
    expect(r.kinds).toEqual({ tracks: 3, train: 1, subway: 1 });
    const test = r.items.find((i) => i.ref === 'r9901')!;
    expect(test).toMatchObject({ kind: 'train', ref_tag: '101', ways: 2, ways_construction: 1, state: 'operating' });
    expect(test.length_km).toBeGreaterThan(5);
    expect(test.matches).toEqual([expect.objectContaining({ type: 'line', id: 'line-fx-one', source: 'relation' })]);
    expect((await osmObjects(db, { category: 'line', match: 'unmatched' })).items.map((i) => i.ref).sort()).toEqual([
      'r9903',
      'r9904',
      'r9905',
    ]);
  });

  it('노선 상태: 운영 중·공사 중(일부 포함)·계획·폐선', async () => {
    const refs = async (state: 'operating' | 'construction' | 'proposed' | 'disused') =>
      (await osmObjects(db, { category: 'line', state })).items.map((i) => i.ref).sort();
    expect(await refs('operating')).toEqual(['r9901', 'r9902']);
    expect(await refs('construction')).toEqual(['r9901', 'r9904']);
    expect(await refs('proposed')).toEqual(['r9905']);
    expect(await refs('disused')).toEqual(['r9903']);
    const r = await osmObjects(db, { category: 'line' });
    expect(r.states).toEqual({ operating: 2, construction: 2, proposed: 1, disused: 1 });
    expect(Object.fromEntries(r.items.map((i) => [i.ref, i.state]))).toMatchObject({
      r9903: 'disused',
      r9904: 'construction',
      r9905: 'proposed',
    });
    await expect(osmObjects(db, { category: 'line', state: 'bad' as 'operating' })).rejects.toBeInstanceOf(DomainError);
    const d = await osmObject(db, 'line', 'r9905');
    expect(d.members?.[0]?.state).toBe('proposed');
    expect(d.geojson.features[0]?.properties?.role).toBe('osm_way_proposed');
  });

  it('노선 relation 의 착공 전 노선 연결(노선 OSM 대응에 relation 지정, LG-5)', async () => {
    const r = await osmObjects(db, { category: 'line', q: '딴선' });
    expect(r.items[0]!.matches).toEqual([
      expect.objectContaining({ type: 'line', id: 'line-fx-replace', source: 'relation' }),
    ]);
  });

  it('계획 선로: 이름별 묶음, 연결된 착공 전 노선(선로 이름 지정), 이름 없는 선로는 하나씩', async () => {
    const r = await osmObjects(db, { category: 'proposed' });
    expect(r.kinds).toEqual({ rail: 2, subway: 1 });
    const g = r.items.find((i) => i.name === '시험신선')!;
    expect(g).toMatchObject({ ref: 'w907', osm_type: 'w', kind: 'subway', ways: 2, state: 'proposed' });
    expect(g.matches).toEqual([
      expect.objectContaining({ type: 'line', id: 'line-fx-ext', source: 'map_name', ways: 2 }),
    ]);
    expect(r.items.find((i) => i.ref === 'w909')).toMatchObject({ name: null, ways: 1, matches: [] });
    expect((await osmObjects(db, { category: 'proposed', match: 'matched' })).items.map((i) => i.ref)).toEqual([
      'w907',
    ]);
    expect((await osmObjects(db, { category: 'proposed', q: '908' })).items.map((i) => i.ref)).toEqual(['w907']);
    // 묶음의 어느 선로 id 로도 세부를 연다
    const d = await osmObject(db, 'proposed', 'w908');
    expect(d.item.ref).toBe('w907');
    expect(d.members?.map((m) => [m.way_id, m.plan_ids])).toEqual([
      [907, ['plan-fx-ext']],
      [908, ['plan-fx-ext']],
    ]);
    expect(d.geojson.features.map((f) => f.properties?.role)).toEqual(['osm_way_proposed', 'osm_way_proposed']);
    await expect(osmObject(db, 'proposed', 'w901')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('잘못된 질의는 거부', async () => {
    await expect(osmObjects(db, { category: 'bad' as 'line' })).rejects.toBeInstanceOf(DomainError);
    await expect(osmObjects(db, { category: 'line', limit: 1000 })).rejects.toBeInstanceOf(DomainError);
  });
});

describe('osmObject', () => {
  it('역: 태그·대응 + 지도(OSM 점 + 대응 정거장의 자체 좌표)', async () => {
    const d = await osmObject(db, 'station', 'n1');
    expect(d.tags).toMatchObject({ name: '가역', railway: 'station' });
    const roles = d.geojson.features.map((f) => f.properties?.role);
    expect(roles).toContain('osm_point');
    const own = d.geojson.features.filter((f) => f.properties?.role === 'entity').map((f) => f.properties);
    expect(own.map((p) => [p?.entity_type, p?.id]).sort()).toEqual([
      ['line_station', 'ls-fx-one--fx-a'],
      ['line_station', 'ls-fx-two--fx-a'],
    ]);
  });

  it('시설: 영역이 있으면 영역도', async () => {
    const d = await osmObject(db, 'facility', 'w4');
    expect(d.geojson.features.map((f) => f.properties?.role)).toEqual(['osm_area', 'osm_point']);
  });

  it('노선: 구성 선로(순서·공사 중·배정 노선)와 선로 GeoJSON', async () => {
    const d = await osmObject(db, 'line', 'r9901');
    expect(d.members).toEqual([
      expect.objectContaining({ way_id: 901, is_construction: false, line_ids: ['line-fx-one'] }),
      expect.objectContaining({ way_id: 902, is_construction: true, state: 'construction' }),
    ]);
    expect(d.geojson.features.map((f) => f.properties?.role)).toEqual(['osm_way', 'osm_way_construction']);
  });

  it('없는 객체·잘못된 ref', async () => {
    await expect(osmObject(db, 'station', 'n999')).rejects.toMatchObject({ code: 'not_found' });
    await expect(osmObject(db, 'line', 'n1')).rejects.toMatchObject({ code: 'not_found' });
    await expect(osmObject(db, 'station', 'x1')).rejects.toBeInstanceOf(DomainError);
  });
});

describe('osmLinkCandidates', () => {
  it('역: 둘레 5km 정거장(0072), 이름 같은 것 먼저, 이미 연결된 것 표시', async () => {
    const r = await osmLinkCandidates(db, 'station', 'n1');
    expect(r.items[0]).toMatchObject({ type: 'line_station', name_match: true, linked: true });
    expect(['ls-fx-one--fx-a', 'ls-fx-two--fx-a']).toContain(r.items[0]!.id);
    expect(r.items[0]!.name_ko).toBe('가역');
    expect(r.items[0]!.distance_m).toBeLessThan(100);
    // 둘레에 역 그룹이 없으면 추천 없음, 이름 검색은 거리와 무관
    expect((await osmLinkCandidates(db, 'station', 'n2')).items).toEqual([]);
    const q = await osmLinkCandidates(db, 'station', 'n2', { q: '가' });
    expect(q.items.map((i) => i.id)).toContain('ls-fx-one--fx-a');
  });

  it('노선 relation: 노선 후보(이름 유사도), 연결 종류 제한(계획 사업은 없음, LG-5)', async () => {
    const lines = await osmLinkCandidates(db, 'line', 'r9901');
    expect(lines.items.find((i) => i.id === 'line-fx-one')).toMatchObject({ type: 'line', linked: true });
    const pre = await osmLinkCandidates(db, 'line', 'r9902', { q: '대체' });
    expect(pre.items.find((i) => i.id === 'line-fx-replace')).toMatchObject({ type: 'line', linked: true });
    await expect(osmLinkCandidates(db, 'line', 'r9901', { type: 'line_station' })).rejects.toBeInstanceOf(DomainError);
    await expect(osmLinkCandidates(db, 'line', 'r9902', { type: 'plan' })).rejects.toBeInstanceOf(DomainError);
  });

  it('계획 선로: 노선 후보(착공 전 노선 먼저)', async () => {
    const r = await osmLinkCandidates(db, 'proposed', 'w907');
    expect(r.items.every((i) => i.type === 'line')).toBe(true);
    expect(r.items.find((i) => i.id === 'line-fx-ext')).toMatchObject({ linked: true });
    expect(['planned', 'under_construction']).toContain(r.items[0]!.status);
  });
});

describe('lineOwnGeometry osm_ways(미래 노선 편집 참고 표시)', () => {
  it('표시 선형 우선순위와 무관하게 연결된 OSM 계획 선로를 낸다', async () => {
    const g = (await lineOwnGeometry(db, 'line-fx-ext')) as unknown as {
      osm_ways: { properties: Record<string, unknown> }[];
      shape: { properties: Record<string, unknown> } | null;
      attribution?: string;
    };
    expect(g.osm_ways.map((f) => [f.properties.way_id, f.properties.source])).toEqual([
      [907, 'map_name'],
      [908, 'map_name'],
    ]);
    expect(g.attribution).toBeDefined();
  });
});

describe('선로 묶음(relation 없이 way 몇 개로 된 노선, 2026-11-30)', () => {
  it('이름별 묶음·relation 밖 선로 수·상태, 노선 way_ids 지정으로 연결되고 id 로도 찾는다', async () => {
    await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
      (931, '{"railway":"construction","construction":"rail","name":"외톨이선"}', true, ST_SetSRID(ST_MakeLine(ST_MakePoint(128.2, 36.2), ST_MakePoint(128.25, 36.2)), 4326)),
      (932, '{"railway":"construction","construction":"rail","name":"외톨이선"}', true, ST_SetSRID(ST_MakeLine(ST_MakePoint(128.25, 36.2), ST_MakePoint(128.3, 36.2)), 4326))`);
    const r = await osmObjects(db, { category: 'way', q: '외톨이' });
    expect(r.items).toEqual([
      expect.objectContaining({
        ref: 'w931',
        name: '외톨이선',
        kind: 'rail',
        ways: 2,
        ways_free: 2,
        state: 'construction',
        matches: [],
      }),
    ]);
    // relation 에 든 선로 묶음(시험선)은 relation 밖 0
    expect(
      (await osmObjects(db, { category: 'way', q: '시험선' })).items.find((i) => i.name === '시험선'),
    ).toMatchObject({
      ways_free: 0,
    });
    expect((await osmObjects(db, { category: 'way', q: '932' })).items.map((i) => i.ref)).toEqual(['w931']);
    expect((await osmObjects(db, { category: 'way', state: 'construction', q: '외톨이' })).total).toBe(1);
    // 노선 OSM 대응 way_ids 로 잇는다(공사 중 포함)
    const author = await ensureServiceUser(db, 'system', 'test');
    await applyChangeset(db, {
      title: '선로 묶음 연결',
      origin: 'admin_edit',
      author_id: author,
      ops: [
        {
          op: 'update',
          entity_type: 'line',
          id: 'line-fx-two',
          data: { osm_map: { way_ids: [931, 932], include_construction: true } },
        },
      ],
    });
    const d = await osmObject(db, 'way', 'w932');
    expect(d.item.matches).toEqual([
      expect.objectContaining({ type: 'line', id: 'line-fx-two', source: 'map_way', ways: 2 }),
    ]);
    expect(d.members?.map((m) => m.way_id)).toEqual([931, 932]);
    const c = await osmLinkCandidates(db, 'way', 'w931', { q: '2호선' });
    expect(c.items.find((i) => i.id === 'line-fx-two')).toMatchObject({ type: 'line', linked: true });
  });
});

describe('연결 후보 검색은 띄어쓰기를 무시한다(2026-11-30)', () => {
  it('역 그룹·철도 노선 이름을 띄어 써도·붙여 써도 찾는다', async () => {
    const st = await osmLinkCandidates(db, 'station', 'n2', { q: '가 역' });
    expect(st.items.map((i) => i.id)).toContain('ls-fx-one--fx-a');
    const ln = await osmLinkCandidates(db, 'line', 'r9901', { q: '시험1 호선' });
    expect(ln.items.map((i) => i.id)).toContain('line-fx-one');
  });
});

describe('역·시설 한 분류(feature, 2026-11-30)', () => {
  it('역·시설 객체를 모두 보고, 역 그룹·시설 어느 쪽으로도 후보를 찾는다', async () => {
    const all = await osmObjects(db, { category: 'feature' });
    const st = await osmObjects(db, { category: 'station' });
    const fa = await osmObjects(db, { category: 'facility' });
    expect(all.total).toBe(st.total + fa.total);
    const def = await osmLinkCandidates(db, 'feature', 'n2', { q: '가' });
    expect(def.items[0]?.type).toBe('line_station');
    const asFacility = await osmLinkCandidates(db, 'feature', 'n2', { type: 'facility' });
    expect(asFacility.items.every((i) => i.type === 'facility')).toBe(true);
    await expect(osmLinkCandidates(db, 'feature', 'n2', { type: 'line' })).rejects.toThrow();
  });
});
