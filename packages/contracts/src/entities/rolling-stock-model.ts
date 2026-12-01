/**
 * 차량 형식 rolling_stock_model (id rsm-, 0075 — 2026-12-01 ST-8).
 * 시간표의 "편성"(KTX-산천·KTX-청룡·KTX-이음)처럼 열차 운행이 가리키는 차량 형식. 열차 등급(train_class)과 다르다(C-3).
 */
import { z } from 'zod';
import { codes } from '../codes';
import { idSchema } from '../ids';
import { curatedFields, defineContract, nameFieldsNoHanja, nullish, optFuzzy, optText, recReadFields } from './common';

const shape = {
  id: idSchema('rolling_stock_model'),
  ...nameFieldsNoHanja,
  operator_id: nullish(idSchema('operator')),
  /** 주로 쓰이는 등급(참고 — 열차마다 등급은 열차 운행에) */
  train_class_id: nullish(idSchema('train_class')),
  status: z.enum(codes.trainClassStatus.values).default('active'),
  introduced: optFuzzy(),
  max_speed_kmh: nullish(z.number().int().positive()),
  description: optText(),
  ...curatedFields,
};

const contract = defineContract(shape, recReadFields);

export const RollingStockModelCreateSchema = contract.create;
export const RollingStockModelUpdateSchema = contract.update;
export const RollingStockModelReadSchema = contract.read;
export type RollingStockModelCreate = z.infer<typeof RollingStockModelCreateSchema>;
export type RollingStockModelUpdate = z.infer<typeof RollingStockModelUpdateSchema>;
export type RollingStockModelRead = z.infer<typeof RollingStockModelReadSchema>;
