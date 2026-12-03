/** 자료 대조(GET /v1/admin/compare, POST pick·keep) — docs/design/data-compare-review.md */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

let t: TestApp;
const req = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  t.app.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}) });
const q = (sql: string, p: unknown[] = []) => t.fx.client.query(sql, p);

const LS = 'ls-fx-one--fx-a';
let src: string;

/** 데이터셋 둘이 같은 정거장의 도로명 주소를 서로 다르게 낸다(도감 값과도 다름) */
async function seedExt(a: string, b: string) {
  await q(`DELETE FROM ext.match`);
  await q(`DELETE FROM ext.station_record`);
  await q(`DELETE FROM ext.raw_record`);
  await q(`DELETE FROM ext.load`);
  await q(`DELETE FROM ext.dataset`);
  for (const [id, pr] of [
    ['ds-a', 10],
    ['ds-b', 20],
  ] as const)
    await q(
      `INSERT INTO ext.dataset (id, provider, kind, name_ko, source_id, priority, transform_version) VALUES ($1, 'kric', 'station', $1, $2, $3, 1)`,
      [id, src, pr],
    );
  const load = (
    await q(`INSERT INTO ext.load (dataset_id, transform_version, params) VALUES ('ds-a', 1, '{}') RETURNING id`)
  ).rows[0].id;
  for (const [ds, addr] of [
    ['ds-a', a],
    ['ds-b', b],
  ] as const) {
    await q(
      `INSERT INTO ext.raw_record (dataset_id, record_key, payload, sha256, first_load_id, last_load_id, changed_load_id)
       VALUES ($1, 'k1', '{}', 'x', $2, $2, $2)`,
      [ds, load],
    );
    await q(
      `INSERT INTO ext.station_record (dataset_id, record_key, name_ko, address_road) VALUES ($1, 'k1', '가역', $2)`,
      [ds, addr],
    );
    await q(
      `INSERT INTO ext.match (dataset_id, record_key, entity_type, entity_id, method) VALUES ($1, 'k1', 'line_station', $2, 'code')`,
      [ds, LS],
    );
  }
}

beforeAll(async () => {
  t = await startApp();
  src = (await q(`SELECT id FROM source WHERE deleted_at IS NULL ORDER BY id LIMIT 1`)).rows[0].id;
  await q(`UPDATE line_station SET address_road = '서울특별시 가구 가로 1' WHERE id = $1`, [LS]);
  await seedExt('서울특별시 가구 가로 2', '서울특별시 가구 가로 3');
});
afterAll(async () => t?.close());

const list = async () => (await req('GET', '/v1/admin/compare?kind=address')).json();

describe('자료 대조', () => {
  it('엇갈린 칸이 후보(자료 우선순위 순)와 함께 목록에 오른다', async () => {
    const r = await list();
    expect(r.counts.address).toBe(1);
    const it0 = r.items[0];
    expect(it0).toMatchObject({
      kind: 'address',
      target_type: 'line_station',
      target_id: LS,
      field: 'address_road',
      ours: '서울특별시 가구 가로 1',
    });
    expect(it0.candidates.map((c: { dataset_id: string; value: string }) => [c.dataset_id, c.value])).toEqual([
      ['ds-a', '서울특별시 가구 가로 2'],
      ['ds-b', '서울특별시 가구 가로 3'],
    ]);
  });

  it('도감 유지는 목록에서 빼고, 자료 값이 바뀌면 다시 올린다 · 지문이 다르면 409', async () => {
    const it0 = (await list()).items[0];
    const bad = await req('POST', '/v1/admin/compare/keep', { items: [{ ...pick(it0), candidates_sha: 'old' }] });
    expect(bad.statusCode).toBe(409);
    const ok = await req('POST', '/v1/admin/compare/keep', {
      items: [{ ...pick(it0), candidates_sha: it0.candidates_sha }],
    });
    expect(ok.json()).toEqual({ kept: 1 });
    expect((await list()).total).toBe(0);
    await q(`UPDATE ext.station_record SET address_road = '서울특별시 가구 가로 4' WHERE dataset_id = 'ds-b'`);
    expect((await list()).total).toBe(1);
  });

  it('고르면 변경 묶음 하나로 값과 그 칸의 출처를 바꾸고 판정을 지운다', async () => {
    const it0 = (await list()).items[0];
    const r = await req('POST', '/v1/admin/compare/pick', {
      picks: [{ ...pick(it0), value: it0.candidates[0].value, source_id: src, locator: 'k1' }],
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().changeset_id).toBeTruthy();
    const got = (await req('GET', `/v1/admin/line_station/${LS}`)).json();
    const ls = got.data ?? got;
    expect(ls.address_road).toBe('서울특별시 가구 가로 2');
    expect(ls.sources.filter((s: { field: string }) => s.field === 'address_road')).toEqual([
      { source_id: src, field: 'address_road', locator: 'k1', note: '자료 대조에서 고름' },
    ]);
    // 도감 값이 한 자료와 같아져도 다른 자료가 다르면 남는다
    expect((await list()).items[0].ours).toBe('서울특별시 가구 가로 2');
  });

  it('칸과 개체 종류가 맞지 않으면 422', async () => {
    const r = await req('POST', '/v1/admin/compare/pick', {
      picks: [
        { kind: 'name', target_type: 'line_station', target_id: LS, field: 'name_ja', value: 'x', source_id: src },
      ],
    });
    expect(r.statusCode).toBe(422);
  });
});

function pick(it0: { kind: string; target_type: string; target_id: string; field: string }) {
  return { kind: it0.kind, target_type: it0.target_type, target_id: it0.target_id, field: it0.field };
}
