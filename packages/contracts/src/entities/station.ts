/**
 * 역 그룹 station (docs/spec/03-data-model.md 4-5절). 논리 계층 — 환승 그룹, 공개 역 페이지 단위.
 * 좌표·주소·OSM 대응은 정거장(line_station)에 있다(0072, 4-6-1절). 역 그룹 대표점은 뷰 v_station_point.
 * DB CHECK: merge_into_id 는 자기 자신 아님.
 */
import { z } from 'zod';
import { codes } from '../codes';
import { idSchema } from '../ids';
import {
  checkNotSelf,
  curatedFields,
  defineContract,
  nameFields,
  nullish,
  optFuzzy,
  optText,
  recReadFields,
  regionCodeSchema,
  type RowCheck,
} from './common';

const shape = {
  id: idSchema('station'),
  ...nameFields,
  kind: z.enum(codes.stationKind.values).default('station'),
  region_code: nullish(regionCodeSchema),
  region_basis: nullish(z.enum(codes.regionBasis.values)),
  /** 대표 정거장 수동 지정(0072, 그 역 그룹의 정거장 — V-H24). 비우면 규칙(v_station_point) */
  rep_line_station_id: nullish(idSchema('line_station')),
  grade: optText(),
  history_text: optText(),
  intro_text: optText(),
  merge_into_id: nullish(idSchema('station')),
  /** 정거장이 없는 역에서만(V-H13) */
  own_status: nullish(z.enum(codes.status.values)),
  own_opened: optFuzzy(),
  own_closed: optFuzzy(),
  ...curatedFields,
};

const checkStation: RowCheck = (row, ctx) => {
  checkNotSelf(row, ctx, 'merge_into_id');
};

const contract = defineContract(shape, recReadFields, checkStation);

export const StationCreateSchema = contract.create;
export const StationUpdateSchema = contract.update;
export const StationReadSchema = contract.read;
export type StationCreate = z.infer<typeof StationCreateSchema>;
export type StationUpdate = z.infer<typeof StationUpdateSchema>;
export type StationRead = z.infer<typeof StationReadSchema>;
