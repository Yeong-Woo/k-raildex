/**
 * 역 station (docs/03-data-model.md 4-5절). 역 = 환승 그룹, 공개 역 페이지 단위.
 * DB CHECK: geom 유무 = coord_source 유무, coord_basis 는 coord_source 'derived' 일 때만,
 * merge_into_id·coord_same_as_id 는 자기 자신 아님.
 */
import { z } from 'zod';
import { codes } from '../codes';
import { idSchema } from '../ids';
import {
  checkNotSelf,
  curatedFields,
  defineContract,
  issue,
  known,
  nameFields,
  nullish,
  optFuzzy,
  optText,
  osmFeatureRefSchema,
  pointSchema,
  recReadFields,
  regionCodeSchema,
  type RowCheck,
} from './common';

/** 역 그룹 OSM 역 대응 station_osm_map(0058): OSM 객체 참조('n123'·'w45'·'r6')·이름만 보관(C-5). 좌표는 osm 스키마에만 */
export const stationOsmMapSchema = z
  .object({
    feature_refs: z.array(osmFeatureRefSchema).default([]),
    names: z.array(z.string().min(1)).default([]),
    exclude_refs: z.array(osmFeatureRefSchema).default([]),
    /** 자동 대응 반경(m). 비우면 정확 좌표 500 · 근사 좌표 3000 */
    radius_m: nullish(z.number().int().min(0).max(10000)),
    auto: z.boolean().default(true),
    note: optText(),
  })
  .strict();
export type StationOsmMap = z.infer<typeof stationOsmMapSchema>;

const shape = {
  id: idSchema('station'),
  ...nameFields,
  kind: z.enum(codes.stationKind.values).default('station'),
  region_code: nullish(regionCodeSchema),
  region_basis: nullish(z.enum(codes.regionBasis.values)),
  /** 도로명주소·지번주소(0050) — 둘 중 하나라도 비면 품질 V-S15 */
  address_road: optText(),
  address_jibun: optText(),
  geom: nullish(pointSchema),
  coord_source: nullish(z.enum(codes.coordSource.values)),
  coord_basis: nullish(z.enum(codes.coordBasis.values)),
  coord_query: optText(),
  coord_same_as_id: nullish(idSchema('station')),
  coord_note: optText(),
  grade: optText(),
  history_text: optText(),
  intro_text: optText(),
  merge_into_id: nullish(idSchema('station')),
  /** 정거장이 없는 역에서만(V-H13) */
  own_status: nullish(z.enum(codes.status.values)),
  own_opened: optFuzzy(),
  own_closed: optFuzzy(),
  osm_map: nullish(stationOsmMapSchema),
  ...curatedFields,
};

const checkStation: RowCheck = (row, ctx) => {
  if (known(row, 'geom', 'coord_source') && (row.geom == null) !== (row.coord_source == null))
    issue(ctx, ['coord_source'], 'geom 과 coord_source 는 함께 있거나 함께 없어야 함');
  if (known(row, 'coord_basis', 'coord_source') && row.coord_basis != null && row.coord_source !== 'derived')
    issue(ctx, ['coord_basis'], "coord_basis 는 coord_source 'derived' 일 때만 쓸 수 있음");
  checkNotSelf(row, ctx, 'merge_into_id');
  checkNotSelf(row, ctx, 'coord_same_as_id');
};

const contract = defineContract(shape, recReadFields, checkStation);

export const StationCreateSchema = contract.create;
export const StationUpdateSchema = contract.update;
export const StationReadSchema = contract.read;
export type StationCreate = z.infer<typeof StationCreateSchema>;
export type StationUpdate = z.infer<typeof StationUpdateSchema>;
export type StationRead = z.infer<typeof StationReadSchema>;
