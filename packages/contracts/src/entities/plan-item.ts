/**
 * 상위 계획 반영 항목 plan_item (id pi-, 0009 — 2026-12-04 PL, docs/design/plan-lineage-redesign.md).
 * 상위 계획 문서에 실린 사업 한 줄 — 문서에 적힌 값만 담는다(진행 과정은 계획 사업에).
 * 계획 사업과 다대다(plans), 계보 간선은 뒤 회차 항목이 앞 회차 항목을 가리킨다(predecessors — 서로 다른 사업 사이만).
 */
import { z } from 'zod';
import { codes } from '../codes';
import { idSchema } from '../ids';
import { checkUnique, curatedFields, defineContract, issue, keyBy, nullish, optText, recReadFields } from './common';

/** 항목 ↔ 계획 사업(L2 다대다). part = 항목의 일부만 해당할 때 그 부분 */
export const planItemPlanSchema = z
  .object({
    plan_id: idSchema('plan'),
    part: optText(),
  })
  .strict();
export type PlanItemPlan = z.infer<typeof planItemPlanSchema>;

/** 계보 간선: 앞 회차 항목 → 이 항목(분할·통합, L3·L4 — 근거는 상위 계획 문서 자체라 출처 없음) */
export const planItemPredecessorSchema = z
  .object({
    from_item_id: idSchema('plan_item'),
    note: optText(),
  })
  .strict();
export type PlanItemPredecessor = z.infer<typeof planItemPredecessorSchema>;

const shape = {
  id: idSchema('plan_item'),
  program_id: idSchema('plan_program'),
  /** 변경 고시 판(비면 최초 고시) */
  edition: optText(),
  /** 문서의 사업명 표기 그대로 */
  title: optText(),
  section: optText(),
  content: optText(),
  /** 원문 노선명 그대로(0011). 원문이 "-" 이면 비움 — 화면은 사업구간으로 보인다 */
  line_name: optText(),
  /** 문서 표기 구분(신규·이월·기시행·추가검토 — 이월 = 원문 "*"). 계보 구분은 뷰(v_plan_item_lineage) */
  class: z.enum(codes.planRefClass.values),
  category: nullish(z.enum(codes.planRefCategory.values)),
  /** 소분류 — 원문 소제목 그대로("계획중 사업" 등) */
  timing: optText(),
  /** 추진방향 번호(→ 상위 계획 directions.no, 0011). 추가검토는 비움 */
  direction_no: nullish(z.number().int().min(1)),
  length_km: nullish(z.number()),
  cost_100m_krw: nullish(z.number()),
  source_id: idSchema('source'),
  locator: optText(),
  /** 상위 계획 안 문서 순서 */
  ord: z.number().int().default(0),
  note: optText(),
  ...curatedFields,
  plans: z.array(planItemPlanSchema).default([]),
  predecessors: z.array(planItemPredecessorSchema).default([]),
};

const contract = defineContract(shape, recReadFields, (row, ctx) => {
  checkUnique(row, ctx, 'plans', keyBy('plan_id'));
  if (row.class === 'review' && row.direction_no != null)
    issue(ctx, ['direction_no'], '추가검토 사업은 추진방향이 없음');
  checkUnique(row, ctx, 'predecessors', keyBy('from_item_id'));
  const preds = row.predecessors;
  if (typeof row.id === 'string' && Array.isArray(preds))
    preds.forEach((p: PlanItemPredecessor, i) => {
      if (p.from_item_id === row.id)
        issue(ctx, ['predecessors', i, 'from_item_id'], '자기 자신을 앞 항목으로 둘 수 없음');
    });
});

export const PlanItemCreateSchema = contract.create;
export const PlanItemUpdateSchema = contract.update;
export const PlanItemReadSchema = contract.read;
export type PlanItemCreate = z.infer<typeof PlanItemCreateSchema>;
export type PlanItemUpdate = z.infer<typeof PlanItemUpdateSchema>;
export type PlanItemRead = z.infer<typeof PlanItemReadSchema>;
