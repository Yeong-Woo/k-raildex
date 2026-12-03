/**
 * 관리 API — 자료 대조(docs/design/data-compare-review.md): 외부 기준 자료(ext)와 도감 값이 엇갈린 칸을 사람이 고른다.
 * 목록 = ext.v_compare_item. 고르기 = 변경 묶음 하나(도메인 적용기), 도감 유지 = ext.compare_decision(후보 지문이 바뀌면 다시 오른다).
 */
import { z } from 'zod';
import { codes } from '../codes';

export const compareTargetTypeValues = ['station', 'line_station'] as const;
/** 고칠 수 있는 칸 = codes.compareField */
export const compareFieldValues = codes.compareField.values;

export const compareCandidateSchema = z
  .object({
    dataset_id: z.string(),
    dataset_name: z.string().nullable(),
    record_key: z.string(),
    value: z.string(),
    status: z.string(),
    distance_m: z.number().nullable(),
    source_id: z.string().nullable(),
    priority: z.number().int(),
  })
  .strict();

export const compareItemSchema = z
  .object({
    kind: z.enum(codes.compareKind.values),
    target_type: z.enum(compareTargetTypeValues),
    target_id: z.string(),
    field: z.enum(compareFieldValues),
    ours: z.string().nullable(),
    candidates: z.array(compareCandidateSchema),
    candidates_sha: z.string(),
    station_id: z.string(),
    name_ko: z.string().nullable(),
    line_id: z.string().nullable(),
    line_name: z.string().nullable(),
    region_code: z.string().nullable(),
  })
  .strict();
export type CompareItem = z.infer<typeof compareItemSchema>;

export const compareListSchema = z
  .object({
    counts: z.record(z.string(), z.number().int()),
    items: z.array(compareItemSchema),
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
  })
  .strict();
export type CompareList = z.infer<typeof compareListSchema>;

const key = {
  kind: z.enum(codes.compareKind.values),
  target_type: z.enum(compareTargetTypeValues),
  target_id: z.string().min(1),
  field: z.enum(compareFieldValues),
};

/** 고르기: 후보 값(또는 직접 입력) + 그 값의 출처. 여러 칸을 한 변경 묶음으로 */
export const comparePickSchema = z
  .object({
    picks: z
      .array(
        z
          .object({
            ...key,
            value: z.string().min(1),
            source_id: z.string().min(1),
            locator: z.string().nullish(),
          })
          .strict(),
      )
      .min(1),
    title: z.string().nullish(),
  })
  .strict();
export type ComparePick = z.infer<typeof comparePickSchema>;

/** 도감 값 유지 판정 */
export const compareKeepSchema = z
  .object({
    items: z.array(z.object({ ...key, candidates_sha: z.string().min(1), note: z.string().nullish() }).strict()).min(1),
  })
  .strict();
export type CompareKeep = z.infer<typeof compareKeepSchema>;
