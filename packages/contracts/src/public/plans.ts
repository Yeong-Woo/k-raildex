/** 공개 API — 계획 사업·상위 계획·환승센터(docs/spec/04-api.md 5절) */
import { z } from 'zod';
import { codes } from '../codes';
import {
  pubAreas,
  pubDetailTail,
  pubEventSchema,
  pubFuzzy,
  pubList,
  pubRefSchema,
  pubSourceRefSchema,
  pubStage,
  pubStatus,
  pubTargetSchema,
} from './common';

/** 반영 항목 참조(앞 회차 항목 링크용) */
const pubPlanItemRef = z
  .object({
    item_id: z.string(),
    program_id: z.string(),
    program_short: z.string().nullable(),
    section: z.string().nullable(),
    title: z.string().nullable(),
    class: z.enum(codes.planRefClass.values),
  })
  .strict();

const planRefSummary = z
  .object({
    program_id: z.string(),
    program_short: z.string().nullable(),
    class: z.enum(codes.planRefClass.values).nullable(),
    category: z.enum(codes.planRefCategory.values).nullable(),
    section: z.string().nullable(),
  })
  .strict();

const planCommon = {
  id: z.string(),
  name_ko: z.string(),
  name_en: z.string().nullable(),
  name_full: z.string().nullable(),
  scope: z.enum(codes.planScope.values),
  stage: pubStage.nullable(),
  /** 0(구상)~14(개통), 폐기·휴면·추가검토 -1 (0013 — codes PLAN_STAGE_PROGRESS) */
  stage_progress: z.number().int(),
  target_open: pubTargetSchema.nullable(),
  /** 일부 구간이 먼저 개통했다(계획의 신설·연장 노선에 운영 중인 정거장과 아닌 정거장이 함께 있음 — 0091) */
  partially_open: z.boolean(),
  opened: pubFuzzy,
  areas: pubAreas,
  regions: z.array(z.string()),
  is_national: z.boolean(),
  color: z.string().nullable(),
  review_status: z.enum(codes.reviewStatus.values),
  /** 0013 추진 방식(비면 재정 철도로 본다) */
  delivery: z.enum(codes.planDelivery.values).nullable(),
};

export const publicPlanListItemSchema = z
  .object({
    ...planCommon,
    refs: z.array(planRefSummary),
    lines: z.array(z.object({ line_id: z.string(), role: z.enum(codes.planLineRole.values) }).strict()),
    station_count: z.number().int(),
  })
  .strict();
export const publicPlanListSchema = pubList(publicPlanListItemSchema);
export type PublicPlanListItem = z.infer<typeof publicPlanListItemSchema>;

export const publicPlanDetailSchema = z
  .object({
    ...planCommon,
    description: z.string().nullable(),
    operator_text: z.string().nullable(),
    stage_events: z.array(
      z
        .object({
          stage: pubStage,
          kind: z.enum(codes.planStageEventKind.values),
          date: pubFuzzy,
          note: z.string().nullable(),
          source_id: z.string().nullable(),
          /** 0013 타당성 조사 결과 */
          bc: z.number().nullable(),
          ahp: z.number().nullable(),
        })
        .strict(),
    ),
    /** 0013 사업 수치(시점별 — 종류·시점 순) */
    metrics: z.array(
      z
        .object({
          kind: z.enum(codes.planMetricKind.values),
          value: z.number(),
          as_of: pubFuzzy,
          raw: z.string().nullable(),
          source_id: z.string(),
          locator: z.string().nullable(),
          note: z.string().nullable(),
        })
        .strict(),
    ),
    /** 0013 최초 추진 근거(반영 항목 가운데 상위 계획 고시가 가장 이른 것) */
    origin: z
      .object({
        item_id: z.string(),
        program_id: z.string(),
        program_name_ko: z.string(),
        program_short: z.string(),
        class: z.enum(codes.planRefClass.values),
        item_label: z.string().nullable(),
        notice_number: z.string().nullable(),
        notice_date: pubFuzzy,
      })
      .strict()
      .nullable(),
    /** 기대 일정(Q88·Q94 — 공식·보도 근거만) */
    milestones: z.array(
      z
        .object({
          stage: pubStage,
          expected: pubFuzzy,
          basis: z.enum(codes.milestoneBasis.values),
          as_of: pubFuzzy,
          source_id: z.string().nullable(),
          note: z.string().nullable(),
        })
        .strict(),
    ),
    refs: z.array(
      planRefSummary
        .extend({
          program_name_ko: z.string(),
          edition: z.string().nullable(),
          timing: z.string().nullable(),
          content: z.string().nullable(),
          length_km: z.number().nullable(),
          cost_100m_krw: z.number().nullable(),
          task_group: z.string().nullable(),
          /** 0011: 원문 노선명·추진방향(번호·이름) */
          line_name: z.string().nullable(),
          direction_no: z.number().int().nullable(),
          direction_name: z.string().nullable(),
          source_id: z.string().nullable(),
          locator: z.string().nullable(),
          /** 0009 PL: 반영 항목 id·문서의 사업명·해당 부분·계보 구분(L6)·앞 회차 항목 */
          item_id: z.string(),
          title: z.string().nullable(),
          part: z.string().nullable(),
          lineage: z.enum(codes.planItemLineage.values).nullable(),
          from_items: z.array(pubPlanItemRef),
        })
        .strict(),
    ),
    /** 0009 PL: 사업 사이 계보(분할·통합·승계 — 반영 항목 간선에서 계산). in = 앞 사업 → 이 사업, out = 이 사업 → 뒤 사업 */
    lineage: z.array(
      z
        .object({
          plan_id: z.string(),
          name_ko: z.string(),
          kind: z.enum(['split', 'merge', 'succession']),
          direction: z.enum(['in', 'out']),
          program_id: z.string(),
          program_short: z.string().nullable(),
          /** 상대 사업 항목의 문서 표기(같은 이름 사업 구별) */
          section: z.string().nullable(),
        })
        .strict(),
    ),
    /** 분할·통합으로 끝난 사업(v_plan_end) */
    ended: z
      .object({
        kind: z.enum(codes.planEndKind.values),
        program_id: z.string().nullable(),
        program_short: z.string().nullable(),
        successors: z.array(pubRefSchema),
      })
      .strict()
      .nullable(),
    lines: z.array(
      z
        .object({
          line_id: z.string(),
          name_ko: z.string(),
          status: pubStatus,
          color: z.string().nullable(),
          role: z.enum(codes.planLineRole.values),
          from_station: pubRefSchema.nullable(),
          to_station: pubRefSchema.nullable(),
          note: z.string().nullable(),
        })
        .strict(),
    ),
    stations: z.array(
      z
        .object({
          station_id: z.string(),
          name_ko: z.string(),
          status: pubStatus,
          role: z.enum(codes.planStationRole.values),
        })
        .strict(),
    ),
    relations: z.array(
      z
        .object({
          plan_id: z.string(),
          name_ko: z.string(),
          relation: z.enum(codes.planRelation.values),
          /** out = 이 계획 → 상대, in = 상대 → 이 계획 */
          direction: z.enum(['out', 'in']),
          note: z.string().nullable(),
        })
        .strict(),
    ),
    transfer_centers: z.array(pubRefSchema.extend({ status: z.string() }).strict()),
    /** 미래 지도 표시 선형 품질(없으면 지도에 선 없음) */
    shape: z.object({ quality: z.string(), odbl: z.boolean() }).strict().nullable(),
    map_path: z.string(),
    events: z.array(pubEventSchema),
    ...pubDetailTail,
  })
  .strict();
export type PublicPlanDetail = z.infer<typeof publicPlanDetailSchema>;

// ------------------------------------------------------------------ 상위 계획

export const publicPlanProgramSchema = z
  .object({
    id: z.string(),
    name_ko: z.string(),
    name_en: z.string().nullable(),
    name_full: z.string().nullable(),
    kind: z.enum(codes.planProgramKind.values),
    short: z.string().nullable(),
    round: z.number().int().nullable(),
    region_code: z.string().nullable(),
    period_from: z.number().int().nullable(),
    period_to: z.number().int().nullable(),
    issuer: z.string().nullable(),
    legal_basis: z.string().nullable(),
    status: z.enum(codes.planProgramStatus.values),
    parent_id: z.string().nullable(),
    summary: z.string().nullable(),
    document_note: z.string().nullable(),
    ord: z.number().int(),
    plan_count: z.number().int(),
    notices: z.array(
      z
        .object({
          kind: z.enum(codes.noticeKind.values),
          title: z.string().nullable(),
          number: z.string().nullable(),
          date: pubFuzzy,
          note: z.string().nullable(),
          source_id: z.string().nullable(),
        })
        .strict(),
    ),
    figures: z.array(z.object({ label: z.string(), value: z.string(), source_id: z.string().nullable() }).strict()),
    points: z.array(z.string()),
    /** 0011: 추진방향(번호 순) */
    directions: z.array(
      z
        .object({
          no: z.number().int(),
          name: z.string(),
          task_name: z.string().nullable(),
          locator: z.string().nullable(),
          note: z.string().nullable(),
        })
        .strict(),
    ),
    sources: z.array(pubSourceRefSchema),
    checked_at: z.string(),
    review_status: z.enum(codes.reviewStatus.values),
  })
  .strict();
export const publicPlanProgramListSchema = pubList(publicPlanProgramSchema);
/** 0009 PL: 상위 계획 문서의 반영 항목(문서 순서) + 계보 구분 + 가리키는 사업 */
export const publicPlanProgramItemSchema = z
  .object({
    item_id: z.string(),
    ord: z.number().int(),
    edition: z.string().nullable(),
    title: z.string().nullable(),
    section: z.string().nullable(),
    content: z.string().nullable(),
    /** 0011: 원문 노선명(비면 사업구간으로 보인다)·추진방향 번호·각주 */
    line_name: z.string().nullable(),
    direction_no: z.number().int().nullable(),
    note: z.string().nullable(),
    class: z.enum(codes.planRefClass.values),
    category: z.enum(codes.planRefCategory.values).nullable(),
    timing: z.string().nullable(),
    length_km: z.number().nullable(),
    cost_100m_krw: z.number().nullable(),
    source_id: z.string(),
    locator: z.string().nullable(),
    lineage: z.enum(codes.planItemLineage.values).nullable(),
    from_items: z.array(pubPlanItemRef),
    plans: z.array(z.object({ plan_id: z.string(), part: z.string().nullable() }).strict()),
  })
  .strict();
export type PublicPlanProgramItem = z.infer<typeof publicPlanProgramItemSchema>;

export const publicPlanProgramDetailSchema = publicPlanProgramSchema
  .extend({ plans: z.array(publicPlanListItemSchema), items: z.array(publicPlanProgramItemSchema) })
  .strict();

// ------------------------------------------------------------------ 환승센터

const tcCommon = {
  id: z.string(),
  name_ko: z.string(),
  name_en: z.string().nullable(),
  name_full: z.string().nullable(),
  kind: z.enum(codes.transferCenterKind.values),
  region_code: z.string().nullable(),
  area_code: z.string().nullable(),
  status: z.enum(codes.transferCenterStatus.values),
  status_as_of: pubFuzzy,
  station_ids: z.array(z.string()),
  review_status: z.enum(codes.reviewStatus.values),
};
export const publicTransferCenterListItemSchema = z.object(tcCommon).strict();
export const publicTransferCenterListSchema = pubList(publicTransferCenterListItemSchema);
export const publicTransferCenterDetailSchema = z
  .object({
    ...tcCommon,
    description: z.string().nullable(),
    status_source_id: z.string().nullable(),
    stations: z.array(pubRefSchema.extend({ status: pubStatus }).strict()),
    plans: z.array(pubRefSchema.extend({ stage: pubStage.nullable() }).strict()),
    plan_refs: z.array(
      z
        .object({
          program_id: z.string(),
          class: z.string().nullable(),
          name_raw: z.string().nullable(),
          cost_100m_krw: z.number().nullable(),
          rail_now: z.string().nullable(),
          rail_future: z.string().nullable(),
          page: z.string().nullable(),
          note: z.string().nullable(),
          source_id: z.string().nullable(),
        })
        .strict(),
    ),
    status_events: z.array(
      z
        .object({
          status: z.string(),
          date: pubFuzzy,
          note: z.string().nullable(),
          source_id: z.string().nullable(),
        })
        .strict(),
    ),
    ...pubDetailTail,
  })
  .strict();
export type PublicTransferCenterDetail = z.infer<typeof publicTransferCenterDetailSchema>;
