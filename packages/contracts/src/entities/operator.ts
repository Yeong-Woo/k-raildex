/** 운영기관 operator (docs/spec/03-data-model.md 4-4절) */
import { z } from 'zod';
import { codes } from '../codes';
import { idSchema } from '../ids';
import { curatedFields, defineContract, nameFieldsNoHanja, nullish, optFuzzy, optText, recReadFields } from './common';

/** 열차 메모 operator_train_note(0075, ST-14 — 열차는 개체가 아니라 운영기관 + 열차번호 키) */
export const operatorTrainNoteSchema = z
  .object({
    train_no: z.string().min(1),
    kind: z.enum(codes.trainNoteKind.values).default('note'),
    date: optFuzzy(),
    text: z.string().min(1),
    source_id: idSchema('source'),
  })
  .strict();
export type OperatorTrainNote = z.infer<typeof operatorTrainNoteSchema>;

/** 열차 관계 operator_train_relation(0075, ST-9 — 중련·분할·병결, 출처로 확인된 것만) */
export const operatorTrainRelationSchema = z
  .object({
    train_no: z.string().min(1),
    related_train_no: z.string().min(1),
    kind: z.enum(codes.trainRelationKind.values),
    valid_from: optFuzzy(),
    valid_to: optFuzzy(),
    source_id: idSchema('source'),
    note: optText(),
  })
  .strict()
  .refine((r) => r.train_no !== r.related_train_no, { message: '같은 열차번호끼리는 관계를 둘 수 없음' });
export type OperatorTrainRelation = z.infer<typeof operatorTrainRelationSchema>;

const shape = {
  id: idSchema('operator'),
  ...nameFieldsNoHanja,
  short_ko: optText(),
  kind: z.enum(codes.operatorKind.values),
  status: z.enum(codes.operatorStatus.values),
  merged_into_id: nullish(idSchema('operator')),
  founded: optFuzzy(),
  ended: optFuzzy(),
  homepage: optText(),
  ...curatedFields,
  train_notes: z.array(operatorTrainNoteSchema).default([]),
  train_relations: z.array(operatorTrainRelationSchema).default([]),
};

const contract = defineContract(shape, recReadFields);

export const OperatorCreateSchema = contract.create;
export const OperatorUpdateSchema = contract.update;
export const OperatorReadSchema = contract.read;
export type OperatorCreate = z.infer<typeof OperatorCreateSchema>;
export type OperatorUpdate = z.infer<typeof OperatorUpdateSchema>;
export type OperatorRead = z.infer<typeof OperatorReadSchema>;
