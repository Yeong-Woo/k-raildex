/**
 * 관리 API — 계획 계보(0009 PL, docs/design/plan-lineage-redesign.md 3절). 상위 계획 종류(회차가 있는 것) 하나의
 * 반영 항목(노드)·계보 간선(저장 stored = 분할·통합, 계산 same_plan = 같은 사업의 이월)을 한 번에 준다. 읽기 전용.
 */
import { z } from 'zod';
import { codes } from '../codes';

export const adminPlanLineageSchema = z
  .object({
    kind: z.enum(codes.planProgramKind.values),
    /** 회차가 있는 상위 계획 종류(고르기 목록) */
    kinds: z.array(z.enum(codes.planProgramKind.values)),
    programs: z.array(
      z.object({ id: z.string(), short: z.string().nullable(), name_ko: z.string(), round: z.number().int() }).strict(),
    ),
    items: z.array(
      z
        .object({
          id: z.string(),
          program_id: z.string(),
          round: z.number().int(),
          ord: z.number().int(),
          title: z.string().nullable(),
          section: z.string().nullable(),
          content: z.string().nullable(),
          class: z.enum(codes.planRefClass.values),
          lineage: z.enum(codes.planItemLineage.values).nullable(),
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
    edges: z.array(
      z
        .object({
          from: z.string(),
          to: z.string(),
          basis: z.enum(['stored', 'same_plan']),
          note: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type AdminPlanLineage = z.infer<typeof adminPlanLineageSchema>;
