/** 기존 노선 구간(0052): 개량·선로 공용 계획 노선의 시작·끝 정거장 → 노선 OSM 선형을 잘라 계획 선형·미래 지도로, V-H20.
 *  OSM 공사 선형 ∪ 자체 선형(0055) */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import {
  applyChangeset,
  ensureServiceUser,
  fixtureOps,
  lineSection,
  mapAtLines,
  planGeometry,
  expandPlanRefs,
} from '../src';

let fx: FreshDb;
let db: pg.Client;
let author: string;
const SRC = 'src-fixture-notice';
const D = '2026-11-29';
type Shape = { properties: Record<string, unknown> } | null;

const share = (data: Record<string, unknown>) =>
  applyChangeset(db, {
    title: '공용 구간',
    origin: 'admin_edit',
    author_id: author,
    ops: [{ op: 'update', entity_type: 'plan', id: 'plan-fx-share', data }],
  });

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
  // 시험 1호선(가 127.0,37.5 → 나 127.05,37.48 → 다 127.1,37.45) 복선: 상·하행 way 가 따로(약 10m 떨어짐)
  await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
    (701, '{"railway":"rail"}', false, ST_GeomFromText('LINESTRING(127.0 37.5, 127.05 37.48, 127.1 37.45)', 4326)),
    (702, '{"railway":"rail"}', false, ST_GeomFromText('LINESTRING(127.0 37.5001, 127.05 37.4801, 127.1 37.4501)', 4326))`);
  await applyChangeset(db, {
    title: 'OSM 배정 + 공용 계획',
    origin: 'admin_edit',
    author_id: author,
    ops: expandPlanRefs([
      { op: 'update', entity_type: 'line', id: 'line-fx-one', data: { osm_map: { way_ids: [701, 702] } } },
      {
        op: 'create',
        entity_type: 'plan',
        data: {
          id: 'plan-fx-share',
          name_ko: '시험 광역철도',
          refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', section: '가~나', source_id: SRC }],
          stage_events: [{ stage: 'construction', date: { value: '2025', precision: 'year' }, source_id: SRC }],
          lines: [{ line_id: 'line-fx-one', role: 'shares' }],
          checked_at: D,
          sources: [{ source_id: SRC }],
        },
      },
    ]),
  });
  await db.query('SELECT refresh_derived()');
});
afterAll(async () => fx?.close());

describe('기존 노선 구간(0052)', () => {
  it('미리 보기: 두 정거장 사이 OSM 선형을 자른다(기준 정거장 3, 틈 0)', async () => {
    const r = await lineSection(db, {
      line_id: 'line-fx-one',
      from_line_station_id: 'ls-fx-one--fx-c',
      to_line_station_id: 'ls-fx-one--fx-a',
    });
    expect(r).toMatchObject({ anchors: 3, gaps: 0 });
    // 가~다 직선 약 10.4km, 선형은 나를 거쳐 조금 더 길다
    expect(r.length_km).toBeGreaterThan(10);
    expect(r.length_km).toBeLessThan(11.5);
    expect(r.attribution).toContain('ODbL');
    await expect(
      lineSection(db, {
        line_id: 'line-fx-one',
        from_line_station_id: 'ls-fx-one--fx-a',
        to_line_station_id: 'ls-fx-two--fx-e',
      }),
    ).rejects.toMatchObject({ code: 'validation' });
  });

  it('구간을 적으면 계획 선형이 osm_existing(ODbL), 미래 지도에 계획 선으로 나온다', async () => {
    const before = await planGeometry(db, 'plan-fx-share');
    expect(before.shape).toBeNull();
    await share({
      lines: [
        {
          line_id: 'line-fx-one',
          role: 'shares',
          from_line_station_id: 'ls-fx-one--fx-a',
          to_line_station_id: 'ls-fx-one--fx-b',
        },
      ],
    });
    const g = await planGeometry(db, 'plan-fx-share');
    expect((g.shape as Shape)?.properties).toMatchObject({ quality: 'osm_existing', odbl: true });
    expect(g.sections).toHaveLength(1);
    expect((g.sections as { properties: Record<string, unknown> }[])[0]!.properties).toMatchObject({
      kind: 'section',
      line_id: 'line-fx-one',
      role: 'shares',
      anchors: 2,
      gaps: 0,
    });
    const m = await mapAtLines(db, { year: null, stage_min: 'concept', include_undated: true });
    // 0085(ML-6): 기존 노선을 함께 쓰는 계획은 선을 따로 그리지 않는다 — 기존 노선 그대로, 그 노선의 plan_ids·plans 에 계획이 실린다
    expect(m.features.some((x) => String(x.id).startsWith('plan:'))).toBe(false);
    const one = m.features.find((x) => x.id === 'line:line-fx-one');
    expect(one?.properties.plan_ids).toContain('plan-fx-share');
    expect(
      (one?.properties.plans as { plan_id: string; role: string }[]).find((x) => x.plan_id === 'plan-fx-share'),
    ).toMatchObject({
      role: 'shares',
    });
  });

  it('신설 노선이 있는 계획은 그 노선의 개략 선형을 버리지 않고 구간과 합친다(0054 — CTX, LG: 선형은 노선에)', async () => {
    const shareLine = {
      line_id: 'line-fx-one',
      role: 'shares',
      from_line_station_id: 'ls-fx-one--fx-a',
      to_line_station_id: 'ls-fx-one--fx-b',
    };
    await applyChangeset(db, {
      title: '신설 노선 + 구간',
      origin: 'admin_edit',
      author_id: author,
      ops: [
        {
          op: 'create',
          entity_type: 'line',
          data: {
            id: 'line-fx-ctx',
            name_ko: '시험 광역 신선',
            category: 'conventional',
            rail_class: 'conventional',
            status: 'under_construction',
            geometries: [{ kind: 'schematic', via_station_ids: ['stn-fx-a', 'stn-fx-b'], source_id: SRC }],
            checked_at: D,
            sources: [{ source_id: SRC }],
          },
        },
        {
          op: 'update',
          entity_type: 'plan',
          id: 'plan-fx-share',
          data: { lines: [shareLine, { line_id: 'line-fx-ctx', role: 'new' }] },
        },
      ],
    });
    const g = await planGeometry(db, 'plan-fx-share');
    const shape = g.shape as { properties: Record<string, unknown>; geometry: { coordinates: unknown[] } };
    expect(shape.properties).toMatchObject({ quality: 'schematic', odbl: true });
    // 개략 선형(가~나 경유역) + 구간(상·하행 중 하나) = 조각 둘 이상
    expect(shape.geometry.coordinates.length).toBeGreaterThanOrEqual(2);
    expect((g as unknown as { lines: { line_id: string }[] }).lines.map((l) => l.line_id)).toEqual(['line-fx-ctx']);
    await applyChangeset(db, {
      title: '되돌림',
      origin: 'admin_edit',
      author_id: author,
      ops: [
        { op: 'update', entity_type: 'plan', id: 'plan-fx-share', data: { lines: [shareLine] } },
        { op: 'delete', entity_type: 'line', id: 'line-fx-ctx', reason: '시험' },
      ],
    });
  });

  it('V-H20: 다른 노선의 정거장·시작만 적은 공용 구간은 거부', async () => {
    const bad = (from: string | null, to: string | null) =>
      share({
        lines: [{ line_id: 'line-fx-one', role: 'shares', from_line_station_id: from, to_line_station_id: to }],
      });
    await expect(bad('ls-fx-two--fx-a', 'ls-fx-one--fx-b')).rejects.toMatchObject({
      details: { violations: [expect.objectContaining({ rule: 'V-H20' })] },
    });
    await expect(bad('ls-fx-one--fx-a', null)).rejects.toMatchObject({
      details: { violations: [expect.objectContaining({ rule: 'V-H20' })] },
    });
    await expect(bad('ls-fx-one--fx-a', 'ls-fx-one--fx-a')).rejects.toMatchObject({
      details: { violations: [expect.objectContaining({ rule: 'V-H20' })] },
    });
  });
});

describe('OSM 공사 선형 ∪ 자체 선형(0055 — 결정 B, LG 노선 단위)', () => {
  it('OSM 공사 선형이 일부만 있으면 자체 traced 선형의 나머지를 더한다(계획 선형·미래 지도)', async () => {
    // 신설 노선: OSM 공사 way 는 127.2~127.21(약 0.9km)뿐, 자체 traced 는 127.2~127.3(약 8.8km)
    await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
      (703, '{"railway":"construction"}', true, ST_GeomFromText('LINESTRING(127.2 37.5, 127.21 37.5)', 4326))`);
    await applyChangeset(db, {
      title: '신설 노선 + 자체 선형',
      origin: 'admin_edit',
      author_id: author,
      ops: expandPlanRefs([
        {
          op: 'create',
          entity_type: 'line',
          data: {
            id: 'line-fx-union',
            name_ko: '시험 급행선',
            category: 'conventional',
            rail_class: 'conventional',
            status: 'under_construction',
            checked_at: D,
            sources: [{ source_id: SRC }],
            osm_map: { way_ids: [703] },
            geometries: [
              {
                kind: 'traced',
                geom: {
                  type: 'MultiLineString',
                  coordinates: [
                    [
                      [127.2, 37.5],
                      [127.25, 37.5],
                      [127.3, 37.5],
                    ],
                  ],
                },
                source_id: SRC,
              },
            ],
          },
        },
        {
          op: 'create',
          entity_type: 'plan',
          data: {
            id: 'plan-fx-union',
            name_ko: '시험 급행철도',
            refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', section: '급행', source_id: SRC }],
            stage_events: [{ stage: 'construction', date: { value: '2025', precision: 'year' }, source_id: SRC }],
            lines: [{ line_id: 'line-fx-union', role: 'new' }],
            checked_at: D,
            sources: [{ source_id: SRC }],
          },
        },
      ]),
    });
    await db.query('SELECT refresh_derived()');
    const g = await planGeometry(db, 'plan-fx-union');
    const shape = g.shape as { properties: Record<string, unknown>; geometry: { coordinates: number[][][] } };
    expect(shape.properties).toMatchObject({ quality: 'osm_construction', odbl: true });
    // OSM 조각 + 자체 선형 중 OSM 300m 밖(127.2135~127.3) 조각
    expect(shape.geometry.coordinates).toHaveLength(2);
    const maxLng = Math.max(...shape.geometry.coordinates.flat().map((c) => c[0]!));
    expect(maxLng).toBeCloseTo(127.3, 3);
    const m = await mapAtLines(db, { year: null, stage_min: 'concept', include_undated: true });
    // LG: 자체 선형의 OSM 밖 부분은 노선 선형(v_line_shape)에 들어 있어 계획 선 하나로 그린다(따로 ':own' 없음)
    const f = m.features.find((x) => x.id === 'line:line-fx-union');
    expect(f?.properties).toMatchObject({ quality: 'osm_construction', line_id: 'line-fx-union' });
    expect((f?.geometry as { coordinates: unknown[] }).coordinates).toHaveLength(2);
    expect(m.features.some((x) => x.id === 'plan:plan-fx-union:own')).toBe(false);
  });
});
