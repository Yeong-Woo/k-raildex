/**
 * 출처 계열 source_group (docs/spec/03-data-model.md 4-2절, 2026-11-29) — 출처의 상위 계층(발행 기관·매체 묶음).
 * 하위 계층 = 출처 source(어떤 자료인지). 계열 자신은 출처 연결(record_source)을 요구하지 않는다.
 */
import { z } from 'zod';
import { codes } from '../codes';
import { idSchema } from '../ids';
import { defineContract, nameRefFields, nullish, optText, recFields, recReadFields, sourceLinkSchema } from './common';

const shape = {
  id: idSchema('source_group'),
  name_ko: z.string().min(1),
  kind: z.enum(codes.sourceGroupKind.values),
  tier: z.enum(codes.sourceTier.values),
  /** 발행 기관 정식 이름(언론 기사·위키처럼 묶음이면 비움) */
  issuer: optText(),
  /** 운영기관 개체가 있으면 연결 */
  operator_id: nullish(idSchema('operator')),
  homepage: optText(),
  /** 하위 출처를 만들 때 채우는 기본값 */
  default_license: optText(),
  default_license_class: nullish(z.enum(codes.licenseClass.values)),
  default_attribution: optText(),
  description: optText(),
  ord: z.number().int().default(0),
  ...recFields,
  sources: z.array(sourceLinkSchema).default([]),
  ...nameRefFields,
};

const contract = defineContract(shape, recReadFields);

export const SourceGroupCreateSchema = contract.create;
export const SourceGroupUpdateSchema = contract.update;
export const SourceGroupReadSchema = contract.read;
export type SourceGroupCreate = z.infer<typeof SourceGroupCreateSchema>;
export type SourceGroupUpdate = z.infer<typeof SourceGroupUpdateSchema>;
export type SourceGroupRead = z.infer<typeof SourceGroupReadSchema>;
