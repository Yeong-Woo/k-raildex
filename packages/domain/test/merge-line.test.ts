/** LG.7 노선 흡수(merge_line): 연장 구간 노선 → 본 노선 — 정거장·같은 역 그룹 합치기·참조·OSM 대응·리다이렉트·미리 보기 = 적용 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import {
  applyChangeset,
  DomainError,
  ensureServiceUser,
  fixtureOps,
  mergeLinePreview,
  readEntity,
  revertChangeset,
  type Op,
} from '../src';

let fx: FreshDb;
let db: pg.Client;
let author: string;
const apply = (ops: Op[], dryRun = false) =>
  applyChangeset(db, { title: '시험', origin: 'admin_edit', author_id: author, ops }, { dryRun });
const MERGE: Op = { op: 'merge_line', entity_type: 'line', id: 'line-fx-ext', into_id: 'line-fx-one', reason: '개통' };

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
  // 연장 구간 노선: 접속역 다(본 노선에도 있음) → 라. 본 노선 공사 선로(9301)는 구간 노선이 갖고 본 노선은 제외
  await db.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
    (9301, '{"railway":"construction"}', true, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.1, 37.45), ST_MakePoint(127.15, 37.42)), 4326))`);
  await apply([
    { op: 'update', entity_type: 'line_station', id: 'ls-fx-ext--fx-d', data: { seq: 2 } },
    {
      op: 'create',
      entity_type: 'line_station',
      data: {
        id: 'ls-fx-ext--fx-c',
        line_id: 'line-fx-ext',
        station_id: 'stn-fx-c',
        seq: 1,
        status: 'operating',
        station_code: '903',
      },
    },
    {
      op: 'update',
      entity_type: 'line',
      id: 'line-fx-ext',
      data: { osm_map: { way_ids: [9301], include_construction: true } },
    },
    { op: 'update', entity_type: 'line', id: 'line-fx-one', data: { osm_map: { exclude_way_ids: [9301] } } },
  ]);
});
afterAll(async () => fx?.close());

describe('merge_line', () => {
  it('미리 보기: 같은 역 그룹(다)은 합치고, 라는 본 노선 규칙의 새 id 로 다 뒤에 붙인다', async () => {
    const p = await mergeLinePreview(db, 'line-fx-ext', 'line-fx-one');
    expect(p.after).toEqual({ id: 'ls-fx-one--fx-c', name: '다' });
    expect(p.twins).toEqual([
      { id: 'ls-fx-ext--fx-c', into_id: 'ls-fx-one--fx-c', station_id: 'stn-fx-c', name: '다' },
    ]);
    expect(p.moving).toEqual([
      expect.objectContaining({ id: 'ls-fx-ext--fx-d', new_id: 'ls-fx-one--fx-d', station_id: 'stn-fx-d' }),
    ]);
    expect(p.references.map((r) => r.table).sort()).toEqual(['line_geometry', 'line_osm_map', 'plan_line']);
    // dry run 도 같은 결과(저장 없음)
    await apply([MERGE], true);
    expect(await readEntity(db, 'line', 'line-fx-ext')).not.toBeNull();
  });

  it('적용: 정거장·계획 연결·선형·OSM 대응을 본 노선으로, 옛 id 는 리다이렉트, 구간 노선은 삭제', async () => {
    const r = await apply([MERGE]);
    expect(await readEntity(db, 'line', 'line-fx-ext')).toBeNull();
    const stops = await db.query(
      `SELECT id, station_id, seq, status, station_code FROM line_station WHERE line_id = 'line-fx-one' AND deleted_at IS NULL ORDER BY seq`,
    );
    expect(stops.rows.map((s) => [s.id, s.seq, s.status])).toEqual([
      ['ls-fx-one--fx-a', 1, 'operating'],
      ['ls-fx-one--fx-b', 2, 'operating'],
      ['ls-fx-one--fx-c', 3, 'operating'],
      ['ls-fx-one--fx-d', 4, 'under_construction'],
    ]);
    // 같은 역 그룹 정거장: 본 노선 값이 이긴다(빈칸만 채움)
    expect(stops.rows[2].station_code).toBe('103');
    expect(stops.rows[3].station_code).toBe('104');
    const redirects = await db.query(
      `SELECT old_id, new_id FROM id_redirect WHERE old_id IN ('line-fx-ext', 'ls-fx-ext--fx-c', 'ls-fx-ext--fx-d') ORDER BY 1`,
    );
    expect(redirects.rows).toEqual([
      { old_id: 'line-fx-ext', new_id: 'line-fx-one' },
      { old_id: 'ls-fx-ext--fx-c', new_id: 'ls-fx-one--fx-c' },
      { old_id: 'ls-fx-ext--fx-d', new_id: 'ls-fx-one--fx-d' },
    ]);
    const plan = (await readEntity(db, 'plan', 'plan-fx-ext')) as { lines: { line_id: string; role: string }[] };
    expect(plan.lines.map((l) => [l.line_id, l.role])).toEqual([['line-fx-one', 'extends']]);
    const one = (await readEntity(db, 'line', 'line-fx-one')) as Record<string, unknown>;
    expect((one.geometries as { kind: string }[]).map((g) => g.kind)).toEqual(['schematic']);
    expect(one.osm_map).toMatchObject({ way_ids: [9301], exclude_way_ids: [], include_construction: true });
    expect(one.names as { name: string; kind: string }[]).toContainEqual(
      expect.objectContaining({ name: '시험 1호선 연장', kind: 'former' }),
    );
    // 공사 선로가 본 노선으로 돌아온다
    expect(
      (await db.query(`SELECT line_id FROM osm.v_line_way WHERE way_id = 9301`)).rows.map((x) => x.line_id),
    ).toEqual(['line-fx-one']);
    // 되돌리기는 불가(역 병합과 같음)
    await expect(revertChangeset(db, r.changeset_id, author)).rejects.toBeInstanceOf(DomainError);
  });
});
