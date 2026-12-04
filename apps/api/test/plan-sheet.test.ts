/** 엑셀식 표(0011): GET /v1/admin/plan-sheet/items·plans, POST export(xlsx·csv) — docs/design/plan-program-page.md 5b절 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

let t: TestApp;
const req = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  t.app.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}) });
let program: string;

beforeAll(async () => {
  t = await startApp();
  program = (
    await t.fx.client.query(
      `SELECT i.program_id FROM plan_item i WHERE i.deleted_at IS NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`,
    )
  ).rows[0].program_id;
});
afterAll(async () => t?.close());

describe('plan-sheet', () => {
  it('반영 항목 표·계획 사업 표', async () => {
    const r = await req('GET', `/v1/admin/plan-sheet/items?program=${program}`);
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.programs[0].id).toBe(program);
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items[0]).toHaveProperty('direction_no');
    const p = await req('GET', `/v1/admin/plan-sheet/plans?program=${program}`);
    expect(p.statusCode).toBe(200);
    expect(p.json().plans.every((x: { refs: unknown[] }) => x.refs.length > 0)).toBe(true);
    expect((await req('GET', '/v1/admin/plan-sheet/items')).statusCode).toBe(400);
    expect((await req('GET', '/v1/admin/plan-sheet/items?program=pp-nope')).statusCode).toBe(404);
  });

  it('내려받기: xlsx·csv', async () => {
    const payload = {
      format: 'csv',
      filename: '시험-반영항목',
      columns: [
        { key: 'a', label: '번호', kind: 'number' },
        { key: 'b', label: '사업명' },
      ],
      rows: [{ a: 1, b: '가~나 복선전철' }],
    };
    const c = await req('POST', '/v1/admin/plan-sheet/export', payload);
    expect(c.statusCode).toBe(200);
    expect(c.headers['content-type']).toContain('text/csv');
    expect(String(c.headers['content-disposition'])).toContain(encodeURIComponent('시험-반영항목.csv'));
    expect(c.body.startsWith('﻿번호,사업명')).toBe(true);
    const x = await req('POST', '/v1/admin/plan-sheet/export', { ...payload, format: 'xlsx' });
    expect(x.statusCode).toBe(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    expect(x.rawPayload.subarray(0, 2).toString()).toBe('PK');
    expect((await req('POST', '/v1/admin/plan-sheet/export', { ...payload, columns: [] })).statusCode).toBe(400);
  });
});
