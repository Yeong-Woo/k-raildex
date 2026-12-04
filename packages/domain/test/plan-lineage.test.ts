/**
 * 0009 PL: 반영 항목·계보 뷰(v_plan_item_edge·v_plan_item_lineage·v_plan_lineage·v_plan_end)와 검증(V-PL01~03, V-H04b).
 * 0011: 추진방향(plan_program.directions)·이월 표기(class carried = 원문 "*")·노선명·V-PL04·상위 계획 여러 개 필터.
 * 사례 1(docs/design/plan-lineage-cases.md): 1차 평택~원주 → 2차 평택~부발 + 여주~원주(분할), 3차 이월, 회차 건너뜀, 통합.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { currentStage } from '../src/calc';
import {
  adminPlanItemSheet,
  adminPlanLineage,
  adminPlanSheet,
  applyChangeset,
  listEntities,
  DomainError,
  ensureServiceUser,
  readEntity,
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
    item('pi-lx-3-ac', 3, 'carried', '가~다', ['plan-lx-ac']),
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
      'pi-lx-3-ac': 'carried',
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
    // 0011: 분류 = 문서 표기 — 계보로 이월이어도 원문 "*" 이 없으면 신규(사용자 결정 2026-12-04)
    expect(await ids({ status: 'carried', program: 'pp-lx-3' })).toEqual(['pi-lx-3-ac']);
    expect(await ids({ status: 'new', program: 'pp-lx-3' })).toEqual(['pi-lx-3-pb']);
    expect(await ids({ status: 'continued', program: 'pp-lx-3' })).toEqual(['pi-lx-3-yw']);
    expect(await ids({ status: 'review', program: 'pp-lx-1' })).toEqual(['pi-lx-1-pw', 'pi-lx-1-skip']);
    expect(await ids({ status: 'new', program: 'pp-lx-1' })).toEqual(['pi-lx-1-a', 'pi-lx-1-b']);
  });
  it('계보·사업 필터와 한눈에 보기', async () => {
    expect(await ids({ lineage: 'split_from' })).toEqual(['pi-lx-2-pb', 'pi-lx-2-yw']);
    expect(await ids({ plan: 'plan-lx-yw' })).toEqual(['pi-lx-2-yw', 'pi-lx-3-yw']);
    const r = await listEntities(db, 'plan_item', { q: 'pi-lx-2-yw', limit: 5 });
    const it = r.items.find((i) => i.id === 'pi-lx-2-yw')!;
    expect(it.status).toBe('new'); // 문서 표기 신규(계보는 분리)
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

describe('계산 단계 추가검토(0012)', () => {
  it('현재 반영이 추가검토뿐이고 진행이 없으면 review_listed — 뒤 회차에 신규로 실리면 아님', async () => {
    const r = await rows<{ plan_id: string; stage: string | null }>(
      `SELECT plan_id, stage FROM v_plan_stage WHERE plan_id LIKE 'plan-lx-%' ORDER BY plan_id`,
    );
    const m = Object.fromEntries(r.map((x) => [x.plan_id, x.stage]));
    expect(m['plan-lx-skip']).toBe('review_listed'); // 1차·3차 추가검토
    expect(m['plan-lx-pw']).toBe('review_listed'); // 1차 추가검토뿐(2차에서 분할돼 끝남)
    expect(m['plan-lx-pb']).toBe('plan_listed'); // 2차 추가검토 → 3차 신규 — 0013: 이력이 없어도 반영 항목으로 상위계획 반영(계산)
    expect(m['plan-lx-yw']).toBe('plan_listed');
    // 진행 이력이 있으면 그 단계(추가검토여도)
    const v = (await rows<{ version: number }>(`SELECT version FROM plan WHERE id = 'plan-lx-skip'`))[0]!.version;
    await apply([
      {
        op: 'update',
        entity_type: 'plan',
        id: 'plan-lx-skip',
        expected_version: v,
        data: {
          stage_events: [{ stage: 'prefeasibility', date: { value: '2025', precision: 'year' }, source_id: SRC }],
        },
      },
    ]);
    const s = await rows<{ stage: string }>(`SELECT stage FROM v_plan_stage WHERE plan_id = 'plan-lx-skip'`);
    expect(s[0]!.stage).toBe('prefeasibility');
  });
});

describe('단계·추진 절차(0013)', () => {
  it('예타 미확보는 기록만 — 다시 받은 예타 통과로 도달, B/C·AHP·사업 수치·추진 방식·최초 추진 근거', async () => {
    const v = (await rows<{ version: number }>(`SELECT version FROM plan WHERE id = 'plan-lx-ac'`))[0]!.version;
    const notPassed = {
      stage: 'feasibility',
      kind: 'not_passed',
      date: { value: '2012-12', precision: 'month' },
      source_id: SRC,
      bc: 0.76,
      ahp: 0.453,
      note: '복선전철',
    };
    await apply([
      {
        op: 'update',
        entity_type: 'plan',
        id: 'plan-lx-ac',
        expected_version: v,
        data: {
          delivery: 'public',
          stage_events: [notPassed],
          metrics: [
            {
              kind: 'total_cost',
              value: 10935,
              as_of: { value: '2026-09', precision: 'month' },
              raw: '1조 935억원',
              source_id: SRC,
            },
            { kind: 'progress', value: 25.4, as_of: { value: '2026-09', precision: 'month' }, source_id: SRC },
          ],
        },
      },
    ]);
    const st = async () =>
      (
        await rows<{ stage: string | null; raw: string | null }>(
          `SELECT s.stage, plan_current_stage('plan-lx-ac') AS raw FROM v_plan_stage s WHERE s.plan_id = 'plan-lx-ac'`,
        )
      )[0]!;
    // 미확보뿐: 이력 규칙은 단계 없음 → 반영 항목(2차 기시행·3차 이월)으로 상위계획 반영
    expect(await st()).toEqual({ stage: 'plan_listed', raw: null });
    const p = await readEntity(db, 'plan', 'plan-lx-ac');
    expect(currentStage(p!.stage_events as never)).toBeNull();
    expect(p!.metrics).toMatchObject([
      { kind: 'progress', value: 25.4 },
      { kind: 'total_cost', value: 10935, raw: '1조 935억원' },
    ]);
    const v2 = Number(p!.version);
    await apply([
      {
        op: 'update',
        entity_type: 'plan',
        id: 'plan-lx-ac',
        expected_version: v2,
        data: {
          stage_events: [
            notPassed,
            {
              stage: 'feasibility',
              kind: 'reached',
              date: { value: '2015-08', precision: 'month' },
              source_id: SRC,
              bc: 1.04,
              ahp: 0.584,
            },
          ],
        },
      },
    ]);
    expect(await st()).toEqual({ stage: 'feasibility', raw: 'feasibility' });
    const p2 = await readEntity(db, 'plan', 'plan-lx-ac');
    expect(currentStage(p2!.stage_events as never)).toBe('feasibility');
    const o = await rows(`SELECT program_id, class FROM v_plan_origin WHERE plan_id = 'plan-lx-ac'`);
    expect(o).toEqual([{ program_id: 'pp-lx-2', class: 'continued' }]);
  });

  it('B/C·미확보는 조사 단계에만(계약)', async () => {
    const v = (await rows<{ version: number }>(`SELECT version FROM plan WHERE id = 'plan-lx-ac'`))[0]!.version;
    await expect(
      apply([
        {
          op: 'update',
          entity_type: 'plan',
          id: 'plan-lx-ac',
          expected_version: v,
          data: {
            stage_events: [
              {
                stage: 'construction',
                kind: 'not_passed',
                date: { value: '2020', precision: 'year' },
                source_id: SRC,
                bc: 1,
              },
            ],
          },
        },
      ]),
    ).rejects.toBeInstanceOf(DomainError);
  });

  it('민자 단계: 같은 자리의 단계는 그 이름 그대로, 철회는 앞선 도달 단계로', () => {
    const ev = (stage: string, y: string, kind = 'reached') => ({ stage, kind, date: { value: y, precision: 'year' } });
    expect(
      currentStage([ev('private_proposal', '2016'), ev('pfi_test', '2017'), ev('concession', '2019')] as never),
    ).toBe('concession');
    expect(
      currentStage([
        ev('basic_plan', '2018'),
        ev('implementation_approved', '2020'),
        ev('implementation_approved', '2021', 'withdrawn'),
      ] as never),
    ).toBe('basic_plan');
  });
});

describe('상위 계획 여러 개(합집합)', () => {
  it('반영 항목·계획 사업 목록 program=a,b', async () => {
    const items = (await listEntities(db, 'plan_item', { limit: 200, program: 'pp-lx-1, pp-lx-2' })).items
      .map((i) => i.id)
      .filter((id) => id.startsWith('pi-lx-'));
    expect(items.every((id) => id.startsWith('pi-lx-1-') || id.startsWith('pi-lx-2-'))).toBe(true);
    expect(items).toHaveLength(7); // 1차 4 + 2차 3
    const plans = (await listEntities(db, 'plan', { limit: 200, program: 'pp-lx-2,pp-lx-3' })).items
      .map((i) => i.id)
      .filter((id) => id.startsWith('plan-lx-'))
      .sort();
    expect(plans).toEqual(['plan-lx-ac', 'plan-lx-pb', 'plan-lx-skip', 'plan-lx-yw']);
  });
});

describe('추진방향(0011)', () => {
  it('상위 계획 하위 행 저장·읽기, 항목의 추진방향·노선명, 호환 뷰 task_group', async () => {
    const v = (await rows<{ version: number }>(`SELECT version FROM plan_program WHERE id = 'pp-lx-3'`))[0]!.version;
    await apply([
      {
        op: 'update',
        entity_type: 'plan_program',
        id: 'pp-lx-3',
        expected_version: v,
        data: {
          directions: [
            { no: 2, name: '주요 거점간 고속연결', task_name: '주요 거점 간 고속연결 사업', locator: 'p.43' },
            { no: 1, name: '철도운영 효율성 제고', locator: 'p.42' },
          ],
        },
      },
      {
        op: 'update',
        entity_type: 'plan_item',
        id: 'pi-lx-3-pb',
        data: { direction_no: 2, line_name: '평택부발선' },
      },
    ]);
    const d = await rows(
      `SELECT no, name, task_name FROM plan_program_direction WHERE program_id = 'pp-lx-3' ORDER BY no`,
    );
    expect(d).toEqual([
      { no: 1, name: '철도운영 효율성 제고', task_name: null },
      { no: 2, name: '주요 거점간 고속연결', task_name: '주요 거점 간 고속연결 사업' },
    ]);
    const r = await rows(
      `SELECT task_group, line_name, direction_no, direction_name FROM plan_ref WHERE id = 'pi-lx-3-pb'`,
    );
    expect(r).toEqual([
      {
        task_group: '주요 거점 간 고속연결 사업',
        line_name: '평택부발선',
        direction_no: 2,
        direction_name: '주요 거점간 고속연결',
      },
    ]);
  });
});

describe('엑셀식 표 자료(0011)', () => {
  it('반영 항목 표: 고른 상위 계획의 항목·추진방향·계보·사업', async () => {
    const r = await adminPlanItemSheet(db, 'pp-lx-2,pp-lx-3');
    expect(r.programs.map((p) => p.id)).toEqual(['pp-lx-2', 'pp-lx-3']);
    expect(r.programs[1]!.directions.map((d) => d.no)).toEqual([1, 2]);
    const pb = r.items.find((i) => i.id === 'pi-lx-3-pb')!;
    expect(pb).toMatchObject({ class: 'new', direction_no: 2, line_name: '평택부발선', lineage: 'carried' });
    expect(pb.from_items).toEqual([{ id: 'pi-lx-2-pb', program_short: '2차', section: '평택～부발', class: 'review' }]);
    expect(pb.plans).toMatchObject([{ id: 'plan-lx-pb', name_ko: '평택~부발' }]);
    expect(r.items.every((i) => i.program_id !== 'pp-lx-1')).toBe(true);
    await expect(adminPlanItemSheet(db, 'pp-lx-9')).rejects.toBeInstanceOf(DomainError);
    await expect(adminPlanItemSheet(db, ' , ')).rejects.toBeInstanceOf(DomainError);
  });

  it('계획 사업 표: 고른 상위 계획(합집합)의 사업과 분류', async () => {
    const r = await adminPlanSheet(db, 'pp-lx-1');
    const ids = r.plans
      .map((p) => p.id)
      .filter((x) => x.startsWith('plan-lx-'))
      .sort();
    expect(ids).toEqual(['plan-lx-a', 'plan-lx-b', 'plan-lx-pw', 'plan-lx-skip']);
    const skip = r.plans.find((p) => p.id === 'plan-lx-skip')!;
    expect(skip.refs.map((x) => [x.program_id, x.class])).toEqual([['pp-lx-1', 'review']]);
    const all = await adminPlanSheet(db);
    expect(all.plans.find((p) => p.id === 'plan-lx-skip')!.refs).toHaveLength(2);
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

  it('추진방향 번호는 상위 계획에 있는 것만(V-PL04) — 쓰는 추진방향을 지워도', async () => {
    await expectRule(
      apply([{ op: 'update', entity_type: 'plan_item', id: 'pi-lx-3-yw', data: { direction_no: 9 } }]),
      'V-PL04',
    );
    const v = (await rows<{ version: number }>(`SELECT version FROM plan_program WHERE id = 'pp-lx-3'`))[0]!.version;
    await expectRule(
      apply([
        {
          op: 'update',
          entity_type: 'plan_program',
          id: 'pp-lx-3',
          expected_version: v,
          data: { directions: [{ no: 1, name: '철도운영 효율성 제고' }] },
        },
      ]),
      'V-PL04',
    );
  });

  it('추가검토 사업은 추진방향이 없음(계약)', async () => {
    await expect(
      apply([{ op: 'update', entity_type: 'plan_item', id: 'pi-lx-3-skip', data: { direction_no: 1 } }]),
    ).rejects.toBeInstanceOf(DomainError);
  });

  it('항목은 사업을 하나 이상(V-PL01)', async () => {
    await expectRule(
      apply([{ op: 'update', entity_type: 'plan_item', id: 'pi-lx-1-skip', data: { plans: [] } }]),
      'V-PL01',
    );
  });
});
