/** 출처 두 계층(0051): 출처 계열(상위) ↔ 출처(하위), 품질 V-S16·V-S17 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { applyChangeset, ensureServiceUser, fixtureOps, lookup, qualityItems, readEntity, type Op } from '../src';

let fx: FreshDb;
let db: pg.Client;
let author: string;
const apply = (ops: Op[]) => applyChangeset(db, { title: '시험', origin: 'admin_edit', author_id: author, ops });
const items = async (rule: string) =>
  (await qualityItems(db, rule, { limit: 100, offset: 0 })).items.map((i) => i.entity_id);

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
});
afterAll(async () => fx?.close());

describe('출처 계열', () => {
  it('계열을 만들고 출처가 가리키면 V-S16 에서 빠진다(출처 연결 없이 만들 수 있다)', async () => {
    expect(await items('V-S16')).toContain('src-fixture-notice');
    await apply([
      {
        op: 'create',
        entity_type: 'source_group',
        data: {
          id: 'sg-test-local',
          name_ko: '지방자치단체 발표',
          kind: 'local_government',
          tier: 'official',
          default_license_class: 'kogl_1',
          checked_at: '2026-11-29',
        },
      },
      {
        op: 'update',
        entity_type: 'source',
        id: 'src-fixture-notice',
        data: { group_id: 'sg-test-local', type: 'eia' },
      },
    ]);
    const g = await readEntity(db, 'source_group', 'sg-test-local');
    expect(g).toMatchObject({ name_ko: '지방자치단체 발표', tier: 'official', sources: [] });
    expect(await items('V-S16')).not.toContain('src-fixture-notice');
    // 지방자치단체 계열인데 시·도 없음 → V-S17, 채우면 빠짐
    expect(await items('V-S17')).toEqual(['src-fixture-notice']);
    await apply([{ op: 'update', entity_type: 'source', id: 'src-fixture-notice', data: { region_code: '11' } }]);
    expect(await items('V-S17')).toEqual([]);
    expect((await readEntity(db, 'source', 'src-fixture-notice'))!).toMatchObject({
      group_id: 'sg-test-local',
      type: 'eia',
      region_code: '11',
    });
  });

  it('참조 선택기: 출처 보조 라벨에 계열 이름', async () => {
    const r = await lookup(db, 'source', 'src-fixture-notice');
    expect(r[0]!.sublabel).toContain('지방자치단체 발표');
  });

  it('없는 계열·잘못된 종류는 거부', async () => {
    await expect(
      apply([{ op: 'update', entity_type: 'source', id: 'src-fixture-notice', data: { group_id: 'sg-none' } }]),
    ).rejects.toThrow();
    await expect(
      apply([
        {
          op: 'create',
          entity_type: 'source_group',
          data: { id: 'sg-bad', name_ko: 'x', kind: 'nope', tier: 'official', checked_at: '2026-11-29' },
        },
      ]),
    ).rejects.toThrow();
  });
});
