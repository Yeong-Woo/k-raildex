/**
 * 0009 PL: 반영 항목·계보 뷰(v_plan_item_edge·v_plan_item_lineage·v_plan_lineage·v_plan_end)와 검증(V-PL01~03, V-H04b).
 * 사례 1(docs/design/plan-lineage-cases.md): 1차 평택~원주 → 2차 평택~부발 + 여주~원주(분할), 3차 이월, 회차 건너뜀, 통합.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import {
  adminPlanLineage,
  applyChangeset,
  listEntities,
  DomainError,
  ensureServiceUser,
  fixtureOps,
  type Op,
} from '../src';

let fx: FreshDb;
let db: pg.Client;
let author: string;
const SRC = 'src-fixture-notice';
const D = '2026-12-04';

const apply = (ops: Op[]) => applyChangeset(db, { title: '시험', origin: 'admin_edit', author_id: author, ops });
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query(sql, params)).rows as T[];

const program = (round: number): Op => ({
  op: 'create',
  entity_type: 'plan_program',
  data: {
    id: `pp-lx-${round}`,
    kind: 'national_rail',
    name_ko: `시험 철도망 ${round}차`,
    short: `${round}차`,
    round,
    status: round === 3 ? 'current' : 'superseded',
    ord: 10 + round,
    checked_at: D,
  },
});
const plan = (id: string, name: string): Op => ({
  op: 'create',
  entity_type: 'plan',
  data: { id, name_ko: name, scope: 'line', checked_at: D },
});
const item = (id: string, round: number, cls: string, section: string, plans: string[], preds: string[] = []): Op => ({
  op: 'create',
  entity_type: 'plan_item',
  data: {
    id,
    program_id: `pp-lx-${round}`,
    class: cls,
    section,
    source_id: SRC,
    checked_at: D,
    plans: plans.map((plan_id) => ({ plan_id })),
    predecessors: preds.map((from_item_id) => ({ from_item_id })),
  },
});

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
  await apply([
    program(1),
    program(2),
    program(3),
    plan('plan-lx-pw', '평택~원주'),
    plan('plan-lx-pb', '평택~부발'),
    plan('plan-lx-yw', '여주~원주'),
    plan('plan-lx-a', '가~나'),
    plan('plan-lx-b', '나~다'),
    plan('plan-lx-ac', '가~다'),
    plan('plan-lx-skip', '건너뜀'),
    item('pi-lx-1-pw', 1, 'review', '평택-원주', ['plan-lx-pw']),
    item('pi-lx-2-pb', 2, 'review', '평택～부발', ['plan-lx-pb'], ['pi-lx-1-pw']),
    item('pi-lx-2-yw', 2, 'new', '여주～원주', ['plan-lx-yw'], ['pi-lx-1-pw']),
    item('pi-lx-3-pb', 3, 'new', '평택～부발(민자)', ['plan-lx-pb']),
    item('pi-lx-3-yw', 3, 'continued', '여주～원주', ['plan-lx-yw']),
    item('pi-lx-1-a', 1, 'new', '가~나', ['plan-lx-a']),
    item('pi-lx-1-b', 1, 'new', '나~다', ['plan-lx-b']),
    item('pi-lx-2-ac', 2, 'continued', '가~다', ['plan-lx-ac'], ['pi-lx-1-a', 'pi-lx-1-b']),
    item('pi-lx-1-skip', 1, 'review', '건너뜀', ['plan-lx-skip']),
    item('pi-lx-3-skip', 3, 'review', '건너뜀', ['plan-lx-skip']),
  ]);
});
afterAll(async () => fx?.close());

describe('계보 뷰', () => {
  it('항목별 계보 구분: 분리·이월·통합·재등장·처음', async () => {
    const r = await rows<{ item_id: string; lineage: string }>(
      `SELECT item_id, lineage FROM v_plan_item_lineage WHERE item_id LIKE 'pi-lx-%' ORDER BY item_id`,
    );
    expect(Object.fromEntries(r.map((x) => [x.item_id, x.lineage]))).toEqual({
      'pi-lx-1-a': 'first',
      'pi-lx-1-b': 'first',
      'pi-lx-1-pw': 'first',
      'pi-lx-1-skip': 'first',
      'pi-lx-2-ac': 'merged_from',
      'pi-lx-2-pb': 'split_from',
      'pi-lx-2-yw': 'split_from',
      'pi-lx-3-pb': 'carried', // 문서 표기는 신규 — 계보로는 이월(L6)
      'pi-lx-3-skip': 'reappeared',
      'pi-lx-3-yw': 'carried',
    });
  });

  it('사업 계보·끝난 사업', async () => {
    const g = await rows(
      `SELECT from_plan_id, to_plan_id, kind FROM v_plan_lineage WHERE from_plan_id LIKE 'plan-lx-%' ORDER BY 1, 2`,
    );
    expect(g).toEqual([
      { from_plan_id: 'plan-lx-a', to_plan_id: 'plan-lx-ac', kind: 'merge' },
      { from_plan_id: 'plan-lx-b', to_plan_id: 'plan-lx-ac', kind: 'merge' },
      { from_plan_id: 'plan-lx-pw', to_plan_id: 'plan-lx-pb', kind: 'split' },
      { from_plan_id: 'plan-lx-pw', to_plan_id: 'plan-lx-yw', kind: 'split' },
    ]);
    const e = await rows(
      `SELECT plan_id, ended_kind, ended_round, successor_plan_ids FROM v_plan_end WHERE plan_id LIKE 'plan-lx-%' ORDER BY 1`,
    );
    expect(e).toEqual([
      { plan_id: 'plan-lx-a', ended_kind: 'merged', ended_round: 2, successor_plan_ids: ['plan-lx-ac'] },
      { plan_id: 'plan-lx-b', ended_kind: 'merged', ended_round: 2, successor_plan_ids: ['plan-lx-ac'] },
      { plan_id: 'plan-lx-pw', ended_kind: 'split', ended_round: 2, successor_plan_ids: ['plan-lx-pb', 'plan-lx-yw'] },
    ]);
  });

  it('호환 뷰 plan_ref: 사업마다 회차 순 seq', async () => {
    const r = await rows(`SELECT id, program_id, seq FROM plan_ref WHERE plan_id = 'plan-lx-pb' ORDER BY seq`);
    expect(r).toEqual([
      { id: 'pi-lx-2-pb', program_id: 'pp-lx-2', seq: 1 },
      { id: 'pi-lx-3-pb', program_id: 'pp-lx-3', seq: 2 },
    ]);
  });
});

describe('관리 계보 화면 자료(adminPlanLineage)', () => {
  it('회차 있는 종류의 항목·간선', async () => {
    const r = await adminPlanLineage(db, 'national_rail');
    expect(r.kinds).toContain('national_rail');
    expect(r.programs.map((p) => p.round)).toEqual(expect.arrayContaining([1, 2, 3, 4]));
    const pw = r.items.find((i) => i.id === 'pi-lx-1-pw');
    expect(pw?.plans).toMatchObject([{ id: 'plan-lx-pw', name_ko: '평택~원주', part: null }]);
    expect(r.edges.filter((e) => e.from === 'pi-lx-1-pw').map((e) => [e.to, e.basis])).toEqual([
      ['pi-lx-2-pb', 'stored'],
      ['pi-lx-2-yw', 'stored'],
    ]);
    expect(r.edges).toContainEqual({ from: 'pi-lx-2-yw', to: 'pi-lx-3-yw', basis: 'same_plan', note: null });
    await expect(adminPlanLineage(db, 'other')).rejects.toBeInstanceOf(DomainError);
  });
});

describe('관리 목록(반영 항목): 분류·상위 계획·계보·사업 필터', () => {
  const ids = async (q: Parameters<typeof listEntities>[2]) =>
    (await listEntities(db, 'plan_item', { limit: 200, ...q })).items
      .map((i) => i.id)
      .filter((id) => id.startsWith('pi-lx-'))
      .sort();
  it('분류 = 상태 자리(신규·이월·기시행·추가검토)', async () => {
    expect(await ids({ status: 'carried', program: 'pp-lx-3' })).toEqual(['pi-lx-3-pb']); // 문서 표기 신규 + 계보 이월
    expect(await ids({ status: 'continued', program: 'pp-lx-3' })).toEqual(['pi-lx-3-yw']);
    expect(await ids({ status: 'review', program: 'pp-lx-1' })).toEqual(['pi-lx-1-pw', 'pi-lx-1-skip']);
    expect(await ids({ status: 'new', program: 'pp-lx-1' })).toEqual(['pi-lx-1-a', 'pi-lx-1-b']);
  });
  it('계보·사업 필터와 한눈에 보기', async () => {
    expect(await ids({ lineage: 'split_from' })).toEqual(['pi-lx-2-pb', 'pi-lx-2-yw']);
    expect(await ids({ plan: 'plan-lx-yw' })).toEqual(['pi-lx-2-yw', 'pi-lx-3-yw']);
    const r = await listEntities(db, 'plan_item', { q: 'pi-lx-2-yw', limit: 5 });
    const it = r.items.find((i) => i.id === 'pi-lx-2-yw')!;
    expect(it.status).toBe('carried');
    expect(it.info).toMatchObject({
      program: { id: 'pp-lx-2', short: '2차' },
      class: 'new',
      lineage: 'split_from',
      from: [{ id: 'pi-lx-1-pw', short: '1차', section: '평택-원주' }],
      plans: [{ id: 'plan-lx-yw', name_ko: '여주~원주' }],
    });
    await expect(listEntities(db, 'station', { lineage: 'first' })).rejects.toBeInstanceOf(DomainError);
  });
});

describe('검증', () => {
  const expectRule = async (p: Promise<unknown>, rule: string) => {
    const e = await p.then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(DomainError);
    expect(JSON.stringify((e as DomainError).details)).toContain(rule);
  };

  it('간선은 앞 회차 → 뒤 회차만(V-PL02)', async () => {
    await expectRule(
      apply([
        {
          op: 'update',
          entity_type: 'plan_item',
          id: 'pi-lx-1-a',
          data: { predecessors: [{ from_item_id: 'pi-lx-2-ac' }] },
        },
      ]),
      'V-PL02',
    );
  });

  it('같은 사업 항목 사이 간선은 저장하지 않음(V-PL03)', async () => {
    await expectRule(
      apply([
        {
          op: 'update',
          entity_type: 'plan_item',
          id: 'pi-lx-3-yw',
          data: { predecessors: [{ from_item_id: 'pi-lx-2-yw' }] },
        },
      ]),
      'V-PL03',
    );
  });

  it('항목은 사업을 하나 이상(V-PL01)', async () => {
    await expectRule(
      apply([{ op: 'update', entity_type: 'plan_item', id: 'pi-lx-1-skip', data: { plans: [] } }]),
      'V-PL01',
    );
  });
});
