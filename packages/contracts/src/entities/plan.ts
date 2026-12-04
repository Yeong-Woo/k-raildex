/**
 * 계획 사업 plan (docs/spec/03-data-model.md 4-11절) + 단계 이력·기대 일정·철도 노선·역·지역·관계·선형·감시 키워드.
 */
import { z } from 'zod';
import { fuzzyDateSchema } from '../fuzzy-date';
import { codes, recordedPlanStages } from '../codes';
import { idSchema } from '../ids';
import {
  checkUnique,
  colorSchema,
  curatedFields,
  defineContract,
  issue,
  keyBy,
  nameFieldsNoHanja,
  nullish,
  optFuzzy,
  optText,
  recReadFields,
  regionCodeSchema,
} from './common';

/** 상위 계획 반영 내역(옛 plan_ref 행 모양) — 0009 부터 반영 항목 plan_item 이 원천이고, 이 모양은 여러 건 입력 열 목록·읽기 뷰 plan_ref 에만 쓴다 */
export const planRefSchema = z
  .object({
    program_id: idSchema('plan_program'),
    edition: optText(),
    timing: optText(),
    class: z.enum(codes.planRefClass.values),
    category: nullish(z.enum(codes.planRefCategory.values)),
    section: optText(),
    content: optText(),
    length_km: nullish(z.number()),
    cost_100m_krw: nullish(z.number()),
    task_group: optText(),
    source_id: idSchema('source'),
    locator: optText(),
  })
  .strict();
export type PlanRef = z.infer<typeof planRefSchema>;

/** 단계 이력 plan_stage_event (날짜·출처 필수) */
export const planStageEventSchema = z
  .object({
    stage: z.enum(recordedPlanStages),
    kind: z.enum(codes.planStageEventKind.values).default('reached'),
    date: fuzzyDateSchema,
    note: optText(),
    source_id: idSchema('source'),
    origin: z.enum(codes.planStageEventOrigin.values).default('manual'),
    /** 0013: 타당성 조사 결과(예타·사전타당성·적격성조사만) */
    bc: nullish(z.number().min(0).max(99)),
    ahp: nullish(z.number().min(0).max(1)),
  })
  .strict()
  .superRefine((e, ctx) => {
    const study = e.stage === 'prefeasibility' || e.stage === 'feasibility' || e.stage === 'pfi_test';
    if (!study && (e.bc != null || e.ahp != null))
      issue(ctx, ['bc'], 'B/C·AHP 는 사전타당성조사·예비타당성조사·적격성조사에만');
    if (!study && e.kind === 'not_passed')
      issue(ctx, ['kind'], '미확보는 사전타당성조사·예비타당성조사·적격성조사에만');
  });
export type PlanStageEvent = z.infer<typeof planStageEventSchema>;

/** 기대 일정 plan_milestone. Q94 A: basis 'estimate' 금지, 출처 필수(DB CHECK) */
export const planMilestoneSchema = z
  .object({
    stage: z.enum(recordedPlanStages),
    expected: fuzzyDateSchema,
    basis: z.enum(codes.milestoneBasis.values),
    as_of: optFuzzy(),
    source_id: nullish(idSchema('source')),
    note: optText(),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (m.basis === 'estimate') issue(ctx, ['basis'], "basis 'estimate' 는 쓰지 않음(Q94 A)");
    if (m.source_id == null) issue(ctx, ['source_id'], '기대 일정은 출처가 필요함(Q94 A, V-H16)');
  });
export type PlanMilestone = z.infer<typeof planMilestoneSchema>;

/** 0013 사업 수치 plan_metric(시점별 — 총사업비 억 원·공정률 %·사업기간 연). 원문 표기는 raw */
export const planMetricSchema = z
  .object({
    kind: z.enum(codes.planMetricKind.values),
    value: z.number(),
    as_of: fuzzyDateSchema,
    raw: optText(),
    source_id: idSchema('source'),
    locator: optText(),
    note: optText(),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (m.kind === 'progress' && (m.value < 0 || m.value > 100)) issue(ctx, ['value'], '공정률은 0~100');
    if (
      (m.kind === 'period_start' || m.kind === 'period_end') &&
      (m.value < 1890 || m.value > 2100 || !Number.isInteger(m.value))
    )
      issue(ctx, ['value'], '사업기간은 연도(정수)');
    if (m.kind === 'total_cost' && m.value <= 0) issue(ctx, ['value'], '총사업비는 0 보다 커야 함');
  });
export type PlanMetric = z.infer<typeof planMetricSchema>;

/** 계획 ↔ 노선 plan_line (Q90 A) */
export const planLineSchema = z
  .object({
    line_id: idSchema('line'),
    role: z.enum(codes.planLineRole.values).default('new'),
    from_line_station_id: nullish(idSchema('line_station')),
    to_line_station_id: nullish(idSchema('line_station')),
    note: optText(),
    /** 대표안(LG-1, 0063) — 계획이 만드는 노선(new·extends)에 뜻. 기본 대표 */
    is_representative: z.boolean().default(true),
    /** 대표가 아닌 안이 있는 계획: 대표 쪽 근거(출처 또는 메모) */
    representative_source_id: nullish(idSchema('source')),
    representative_note: optText(),
    /** 안 탈락(LG-2): 날짜 + 출처(사실) */
    dropped: optFuzzy(),
    dropped_source_id: nullish(idSchema('source')),
  })
  .strict()
  .superRefine((l, ctx) => {
    if (l.dropped && !l.dropped_source_id) issue(ctx, ['dropped_source_id'], '안 탈락에는 출처가 필요함');
  });
export type PlanLine = z.infer<typeof planLineSchema>;

/** 계획 관계 plan_relation (대상 ≠ 자신 — 계획 수준에서 검사) */
export const planRelationSchema = z
  .object({
    target_plan_id: idSchema('plan'),
    relation: z.enum(codes.planRelation.values),
    note: optText(),
    source_id: idSchema('source'),
  })
  .strict();
export type PlanRelation = z.infer<typeof planRelationSchema>;

const shape = {
  id: idSchema('plan'),
  ...nameFieldsNoHanja,
  scope: z.enum(codes.planScope.values).default('line'),
  /** 실제 개통 */
  opened: optFuzzy(),
  operator_text: optText(),
  description: optText(),
  is_national: z.boolean().default(false),
  /** 현재 단계 수동 지정(예외용, Q28 A) */
  stage_override: nullish(z.enum(recordedPlanStages)),
  /** 공식 노선색이 있을 때만(Q91 A) */
  color: nullish(colorSchema),
  /** 0013 추진 방식(재정 철도·도시철도·민간투자·혼합) */
  delivery: nullish(z.enum(codes.planDelivery.values)),
  ...curatedFields,
  stage_events: z.array(planStageEventSchema).default([]),
  milestones: z.array(planMilestoneSchema).default([]),
  /** 0013 사업 수치(시점 순) */
  metrics: z.array(planMetricSchema).default([]),
  /** 계획 ↔ 노선(LG): 지도 선형·OSM 대응·역은 노선에(계획은 갖지 않는다 — 계획 선형·역은 노선에서 계산, 0066) */
  lines: z.array(planLineSchema).default([]),
  regions: z.array(regionCodeSchema).default([]),
  relations: z.array(planRelationSchema).default([]),
  watch_keywords: z.array(z.string().min(1)).default([]),
};

const contract = defineContract(shape, recReadFields, (row, ctx) => {
  const relations = row.relations;
  if (typeof row.id === 'string' && Array.isArray(relations)) {
    relations.forEach((r: PlanRelation, i) => {
      if (r.target_plan_id === row.id)
        issue(ctx, ['relations', i, 'target_plan_id'], '자기 자신과의 관계는 둘 수 없음');
    });
  }
  checkUnique(row, ctx, 'lines', keyBy('line_id', 'role'));
  checkUnique(row, ctx, 'regions');
  checkUnique(row, ctx, 'relations', keyBy('target_plan_id', 'relation'));
  checkUnique(row, ctx, 'watch_keywords');
});

export const PlanCreateSchema = contract.create;
export const PlanUpdateSchema = contract.update;
export const PlanReadSchema = contract.read;
export type PlanCreate = z.infer<typeof PlanCreateSchema>;
export type PlanUpdate = z.infer<typeof PlanUpdateSchema>;
export type PlanRead = z.infer<typeof PlanReadSchema>;
