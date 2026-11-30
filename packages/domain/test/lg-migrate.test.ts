/**
 * LG.4 이관(lg-migrate): 분류·미리 보기(되돌림)·적용.
 * 픽스처는 이미 새 모양(노선이 선형을 가짐, 0066)이라 옛 계획 지도 데이터(plan_geometry·plan_station)를 SQL 로 직접 넣어 이관 입력을 만든다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { applyChangeset, ensureServiceUser, fixtureOps, qualityItems, readEntity, runLgMigration } from '../src';

let fx: FreshDb;
let db: pg.Client;
let author: string;
const SRC = 'src-fixture-notice';
const D = '2026-11-30';
const count = async (sql: string) => Number((await db.query(sql)).rows[0].n);
const plan = (id: string, name: string, stage: string, lines: unknown[]) => ({
  op: 'create' as const,
  entity_type: 'plan' as const,
  data: {
    id,
    name_ko: name,
    refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', source_id: SRC }],
    stage_events: [{ stage, date: { value: '2024', precision: 'year' }, source_id: SRC }],
    lines,
    checked_at: D,
    sources: [{ source_id: SRC }],
  },
});

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
  // 시험 1호선 OSM: 공사 중 선로 하나(연장 공사) — 공사 단계 연장 계획(plan-lg-ext)의 구간 노선으로 옮겨져야 한다
  await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
    (9201, '{"railway":"construction","name":"시험 1호선"}', true, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.1, 37.46), ST_MakePoint(127.15, 37.44)), 4326))`);
  await applyChangeset(db, {
    title: '옛 모양 계획',
    origin: 'admin_edit',
    author_id: author,
    ops: [
      { op: 'update', entity_type: 'line', id: 'line-fx-one', data: { osm_map: { way_ids: [9201] } } },
      // 운영 노선의 공사 중 정거장(옛 모양 — 연장 정거장을 본 노선에 둠)
      {
        op: 'create',
        entity_type: 'station',
        data: {
          id: 'stn-lg-new',
          name_ko: '이관신설',
          region_code: '41',
          geom: { lat: 37.44, lng: 127.15 },
          coord_source: 'official',
          checked_at: D,
          sources: [{ source_id: SRC }],
        },
      },
      {
        op: 'create',
        entity_type: 'line_station',
        data: {
          id: 'ls-fx-one--lg-new',
          line_id: 'line-fx-one',
          station_id: 'stn-lg-new',
          seq: 9,
          status: 'under_construction',
        },
      },
      // 공사 단계 연장(운영 노선을 extends), 옛 대체 신선(replaces 만), 개량(선형·역 없음)
      plan('plan-lg-ext', '시험 1호선 2차 연장', 'construction', [{ line_id: 'line-fx-one', role: 'extends' }]),
      plan('plan-lg-replace', '교체 신선', 'basic_plan', [{ line_id: 'line-fx-two', role: 'replaces' }]),
      plan('plan-lg-upg', '시험 2호선 고속화', 'basic_plan', [
        { line_id: 'line-fx-two', role: 'upgrades', note: '시험' },
      ]),
    ],
  });
  // 옛 계획 지도 데이터(계약 밖 — 이관 도구 입력)
  await db.query(
    `INSERT INTO plan_geometry (plan_id, kind, via_station_ids, source_id) VALUES ('plan-lg-ext', 'schematic', ARRAY['stn-fx-c', 'stn-lg-new'], $1)`,
    [SRC],
  );
  await db.query(
    `INSERT INTO plan_geometry (plan_id, kind, geom, source_id)
     VALUES ('plan-lg-replace', 'traced', ST_GeomFromText('MULTILINESTRING((127 37.5, 127.2 37.3))', 4326), $1)`,
    [SRC],
  );
  await db.query(`INSERT INTO plan_station (plan_id, station_id, role) VALUES ('plan-lg-ext', 'stn-lg-new', 'new')`);
});
afterAll(async () => fx?.close());

describe('LG 이관', () => {
  it('미리 보기는 분류·리포트만 만들고 DB 를 바꾸지 않는다', async () => {
    const before = await count(`SELECT count(*) AS n FROM line`);
    const { plan: p, result } = await runLgMigration(db, author);
    expect(result?.data_version ?? null).toBeNull();
    expect(await count(`SELECT count(*) AS n FROM line`)).toBe(before);
    const by = Object.fromEntries(p.rows.map((r) => [r.plan_id, r]));
    expect(by['plan-lg-ext']).toMatchObject({ action: 'segment', line_ids: ['line-lg-ext'] });
    expect(by['plan-lg-ext']!.done.join(' ')).toContain('본 노선 공사 선로 1개를 옮김');
    expect(by['plan-lg-ext']!.done.join(' ')).toContain('합칠 노선에서 옮김 1');
    expect(by['plan-lg-replace']).toMatchObject({ action: 'new', line_ids: ['line-lg-replace'] });
    expect(by['plan-lg-upg']).toMatchObject({ action: 'upgrade_segment', line_ids: ['line-lg-upg'] });
    expect(by['plan-fx-withdrawn']).toMatchObject({ action: 'new' });
    // 이미 새 모양인 계획은 붙일 것이 없다
    expect(by['plan-fx-ext']).toMatchObject({ action: 'attach', line_ids: ['line-fx-ext'] });
    // 미리 보기 리포트에 이관 전(옛 계획 선형)·후(노선 선형의 합) 계획 선형
    expect(by['plan-lg-replace']!.before).toMatch(/^traced/);
    expect(by['plan-lg-replace']!.after).toMatch(/^traced/);
  });

  it('적용: 연장 구간 노선·계획안 노선·개량 구간 노선을 만들고 선형·정거장·연결·OSM 공사 선로를 옮긴다', async () => {
    const { result } = await runLgMigration(db, author, { apply: true });
    expect(result?.changeset_id).toBeTruthy();
    const seg = (await readEntity(db, 'line', 'line-lg-ext')) as Record<string, unknown>;
    expect(seg).toMatchObject({
      parent_line_id: 'line-fx-one',
      status: 'under_construction',
      category: 'metro',
      rail_class: 'urban',
    });
    expect((seg.geometries as unknown[]).length).toBe(1);
    expect((seg.osm_map as { way_ids: number[] }).way_ids).toEqual([9201]);
    const parent = (await readEntity(db, 'line', 'line-fx-one')) as { osm_map: { exclude_way_ids: number[] } };
    expect(parent.osm_map.exclude_way_ids).toEqual([9201]);
    // 본 노선의 공사 중 정거장은 새로 만들지 않고 구간 노선으로 옮긴다(id 그대로)
    expect(await readEntity(db, 'line_station', 'ls-fx-one--lg-new')).toMatchObject({ line_id: 'line-lg-ext' });
    expect(
      await count(`SELECT count(*) AS n FROM line_station WHERE station_id = 'stn-lg-new' AND deleted_at IS NULL`),
    ).toBe(1);
    // 계획 연결: 본 노선 연장 → 구간 노선 연장, 신설 역 = 구간 노선 정거장
    const ext = (await readEntity(db, 'plan', 'plan-lg-ext')) as { lines: { line_id: string; role: string }[] };
    expect(ext.lines.map((l) => [l.line_id, l.role])).toEqual([['line-lg-ext', 'extends']]);
    expect((await db.query(`SELECT station_id, role FROM v_plan_station WHERE plan_id = 'plan-lg-ext'`)).rows).toEqual([
      { station_id: 'stn-lg-new', role: 'new' },
    ]);
    // 대체 신선: 신설 노선(상태 비움 → 계획에서 계산)
    const rep = (await readEntity(db, 'line', 'line-lg-replace')) as Record<string, unknown>;
    expect(rep).toMatchObject({ status: null, category: null, rail_class: null, parent_line_id: null });
    expect((await db.query(`SELECT status FROM v_line_status WHERE line_id = 'line-lg-replace'`)).rows[0]).toEqual({
      status: 'planned',
    });
    // 개량: 개량 구간 노선(합칠 노선 = 개량 대상, 분류는 그 노선 것), 계획은 개량 대상 + 구간 노선 신설
    expect(await readEntity(db, 'line', 'line-lg-upg')).toMatchObject({
      parent_line_id: 'line-fx-two',
      status: null,
      category: 'conventional',
      rail_class: 'conventional',
    });
    const upg = (await readEntity(db, 'plan', 'plan-lg-upg')) as { lines: { line_id: string; role: string }[] };
    expect(upg.lines.map((l) => [l.line_id, l.role])).toEqual([
      ['line-fx-two', 'upgrades'],
      ['line-lg-upg', 'new'],
    ]);
    // 범주·법적 분류를 모르면 비우고 품질 검수 목록(X-line-class-unknown)에 올린다 — 분류를 아는 구간 노선은 안 걸린다
    const unknown = (await qualityItems(db, 'X-line-class-unknown', { limit: 50, offset: 0 })).items;
    expect(unknown.map((i) => [i.entity_id, i.detail])).toEqual([
      ['line-fx-withdrawn', '범주 없음 · 법적 분류 없음 · 계획 시험 철회 사업'],
      ['line-lg-replace', '범주 없음 · 법적 분류 없음 · 계획 교체 신선'],
    ]);
    // 계획 선형이 노선에서 계산된다
    const shapes = (
      await db.query(
        `SELECT plan_id, quality FROM v_plan_shape WHERE plan_id IN ('plan-lg-ext', 'plan-lg-replace') ORDER BY 1`,
      )
    ).rows;
    expect(shapes).toEqual([
      { plan_id: 'plan-lg-ext', quality: 'osm_construction' },
      { plan_id: 'plan-lg-replace', quality: 'traced' },
    ]);
  });

  it('다시 돌리면 할 일이 없다(멱등)', async () => {
    const { plan: p } = await runLgMigration(db, author);
    expect(p.ops).toEqual([]);
  });
});
