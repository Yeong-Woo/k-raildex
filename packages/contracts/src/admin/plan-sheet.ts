/**
 * 관리 API — 상위 계획·계획 사업 엑셀식 표(0011, docs/design/plan-program-page.md 5b절).
 * - 반영 항목 표: 고른 상위 계획(여러 개 — 합집합)의 반영 항목 전부(고칠 수 있는 칸 + 계산 칸) + 상위 계획·추진방향
 * - 계획 사업 표: 고른 상위 계획에 실린 계획 사업(없으면 전부)과 상위 계획마다의 분류
 * - 내려받기: 화면이 보이는 표(칸·행)를 보내면 xlsx·csv 로 만들어 준다(보이는 그대로)
 */
import { z } from 'zod';
import { codes } from '../codes';

const direction = z
  .object({
    no: z.number().int(),
    name: z.string(),
    task_name: z.string().nullable(),
    locator: z.string().nullable(),
    note: z.string().nullable(),
  })
  .strict();

const programSummary = z
  .object({
    id: z.string(),
    short: z.string(),
    name_ko: z.string(),
    kind: z.enum(codes.planProgramKind.values),
    round: z.number().int().nullable(),
    ord: z.number().int(),
    version: z.number().int(),
    directions: z.array(direction),
    source_ids: z.array(z.string()),
  })
  .strict();

export const adminPlanItemSheetSchema = z
  .object({
    programs: z.array(programSummary),
    items: z.array(
      z
        .object({
          id: z.string(),
          version: z.number().int(),
          program_id: z.string(),
          ord: z.number().int(),
          edition: z.string().nullable(),
          title: z.string().nullable(),
          line_name: z.string().nullable(),
          section: z.string().nullable(),
          content: z.string().nullable(),
          class: z.enum(codes.planRefClass.values),
          category: z.enum(codes.planRefCategory.values).nullable(),
          timing: z.string().nullable(),
          direction_no: z.number().int().nullable(),
          length_km: z.number().nullable(),
          cost_100m_krw: z.number().nullable(),
          source_id: z.string(),
          locator: z.string().nullable(),
          note: z.string().nullable(),
          review_status: z.enum(codes.reviewStatus.values),
          /** 계산(읽기 전용): 계보 구분·앞 회차 항목·가리키는 사업 */
          lineage: z.enum(codes.planItemLineage.values).nullable(),
          from_items: z.array(
            z
              .object({ id: z.string(), program_short: z.string(), section: z.string().nullable(), class: z.string() })
              .strict(),
          ),
          plans: z.array(
            z
              .object({
                id: z.string(),
                name_ko: z.string(),
                stage: z.enum(codes.planStage.values).nullable(),
                part: z.string().nullable(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();
export type AdminPlanItemSheet = z.infer<typeof adminPlanItemSheetSchema>;
export type AdminPlanItemSheetRow = AdminPlanItemSheet['items'][number];

export const adminPlanSheetSchema = z
  .object({
    programs: z.array(programSummary),
    plans: z.array(
      z
        .object({
          id: z.string(),
          name_ko: z.string(),
          scope: z.enum(codes.planScope.values),
          /** 0013 추진 방식 */
          delivery: z.enum(codes.planDelivery.values).nullable(),
          stage: z.enum(codes.planStage.values).nullable(),
          target_open: z.string().nullable(),
          areas: z.array(z.string()),
          review_status: z.enum(codes.reviewStatus.values),
          source_count: z.number().int(),
          /** 고른 상위 계획(없으면 전부)의 반영 항목 — 상위 계획 순·문서 순 */
          refs: z.array(
            z
              .object({
                item_id: z.string(),
                program_id: z.string(),
                program_short: z.string(),
                class: z.enum(codes.planRefClass.values),
                direction_no: z.number().int().nullable(),
                direction_name: z.string().nullable(),
                section: z.string().nullable(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();
export type AdminPlanSheet = z.infer<typeof adminPlanSheetSchema>;

/** 내려받기 요청: 화면의 표 그대로(칸 순서·행 순서) */
export const adminSheetExportSchema = z
  .object({
    format: z.enum(['xlsx', 'csv']),
    /** 확장자 없는 파일 이름(한글 가능) */
    filename: z.string().trim().min(1).max(120),
    sheet_name: z.string().trim().min(1).max(31).default('표'),
    columns: z
      .array(
        z
          .object({
            key: z.string().min(1),
            label: z.string().min(1),
            kind: z.enum(['text', 'number']).default('text'),
            width: z.number().int().min(4).max(80).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(60),
    rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))).max(20_000),
    /** xlsx 둘째 시트 "출처"(출처·확인일 — C-1). csv 에는 넣지 않는다 */
    sources: z
      .array(z.object({ label: z.string(), value: z.string() }).strict())
      .max(200)
      .default([]),
  })
  .strict();
export type AdminSheetExport = z.infer<typeof adminSheetExportSchema>;
