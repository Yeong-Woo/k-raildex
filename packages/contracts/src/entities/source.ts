/** 출처 source (docs/spec/03-data-model.md 4-2절) — 하위 계층(어떤 자료인지). 상위 계층은 출처 계열 source_group(0051).
 * source 자신은 출처 연결(record_source)을 요구하지 않는다 */
import { z } from 'zod';
import { codes } from '../codes';
import { idSchema } from '../ids';
import {
  checkUnique,
  dateSchema,
  defineContract,
  keyBy,
  nameRefFields,
  nullish,
  optFuzzy,
  optText,
  recFields,
  recReadFields,
  regionCodeSchema,
  sourceLinkSchema,
  uuidSchema,
} from './common';

/** 출처 ↔ 원문 문서 source_document */
export const sourceDocumentLinkSchema = z
  .object({
    document_id: uuidSchema,
    role: z.enum(codes.sourceDocumentRole.values),
  })
  .strict();
export type SourceDocumentLink = z.infer<typeof sourceDocumentLinkSchema>;

const shape = {
  id: idSchema('source'),
  /** 상위 계층 출처 계열(0051) — 비면 품질 V-S16 */
  group_id: nullish(idSchema('source_group')),
  title: z.string().min(1),
  /** 당시 발행처 이름(부서·언론사·관보 호수 등) — 기관 계보는 계열이 가진다 */
  publisher: z.string().min(1),
  /** 자료 종류(고시·보도자료·환경영향평가·예비타당성조사 …) */
  type: z.enum(codes.sourceType.values),
  /** 지방자치단체 계열이면 시·도(V-S17) */
  region_code: nullish(regionCodeSchema),
  url: optText(),
  license: z.string().min(1),
  license_class: z.enum(codes.licenseClass.values),
  attribution: optText(),
  published: optFuzzy(),
  published_raw: optText(),
  data_as_of: optText(),
  retrieved_at: dateSchema,
  refresh: nullish(z.enum(codes.sourceRefresh.values)),
  notice_number: optText(),
  dataset_key: optText(),
  download: nullish(z.record(z.string(), z.unknown())),
  note: optText(),
  ...recFields,
  /** 필드별 출처(선택) — source 는 출처 ≥ 1 을 요구하지 않는다 */
  sources: z.array(sourceLinkSchema).default([]),
  ...nameRefFields,
  documents: z.array(sourceDocumentLinkSchema).default([]),
};

const contract = defineContract(shape, recReadFields, (row, ctx) => {
  checkUnique(row, ctx, 'documents', keyBy('document_id'));
});

export const SourceCreateSchema = contract.create;
export const SourceUpdateSchema = contract.update;
export const SourceReadSchema = contract.read;
export type SourceCreate = z.infer<typeof SourceCreateSchema>;
export type SourceUpdate = z.infer<typeof SourceUpdateSchema>;
export type SourceRead = z.infer<typeof SourceReadSchema>;
