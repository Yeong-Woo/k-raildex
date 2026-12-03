/**
 * 정거장 line_station (docs/spec/03-data-model.md 4-6절) — 물리 계층: 한 철도 노선·한 운영기관의 정거장. 역 그룹(station)에 속한다. 내부 id(ls-), REC 없음(META 만).
 * 출처는 노선의 출처를 따르므로 sources 는 선택(노선과 다른 출처가 필요할 때만). 좌표 출처는 field geom.
 * 위치·주소·OSM 대응(0072, 4-6-1절): geom 유무 = coord_source 유무, coord_basis 는 derived 일 때만,
 * coord_same_as_id(같은 역 그룹의 다른 정거장 — V-H23)를 쓰면 자기 좌표 없음.
 */
import { z } from 'zod';
import { codes } from '../codes';
import { idSchema } from '../ids';
import {
  checkNotSelf,
  defineContract,
  issue,
  known,
  metaReadFields,
  nameRefFields,
  nullish,
  optFuzzy,
  optText,
  osmFeatureRefSchema,
  pointSchema,
  sourceLinkSchema,
} from './common';

/** 정거장 OSM 대응 line_station_osm_map(0072 — 옛 역 그룹 station_osm_map): OSM 객체 참조('n123'·'w45'·'r6')·이름만 보관(C-5) */
export const stopOsmMapSchema = z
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
export type StopOsmMap = z.infer<typeof stopOsmMapSchema>;

const shape = {
  id: idSchema('line_station'),
  line_id: idSchema('line'),
  station_id: idSchema('station'),
  seq: z.number().int().min(1),
  branch: optText(),
  /** 지선(branch)이 갈라져 나오는 정거장(같은 노선, 지선 행 중 하나에만 — 정거장 앞뒤 계산 v_line_stop_link, 0042) */
  branch_from_id: nullish(idSchema('line_station')),
  km: nullish(z.number()),
  station_code: optText(),
  order_confirmed: z.boolean().default(true),
  /** V-S04 거리 확인: 앞 역과의 거리가 상한을 넘지만 맞다고 확인할 때의 앞 정거장 id. 앞 역이 바뀌면 효력 없음 */
  gap_confirmed_prev_id: nullish(idSchema('line_station')),
  /** 역 대표 이름과 다를 때만 */
  name_ko: nullish(z.string().min(1)),
  name_en: optText(),
  /** NULL 이면 노선 운영기관 */
  operator_id: nullish(idSchema('operator')),
  /** 한국철도공사 정거장 등급(직제상 지위) — 운영기관이 한국철도공사인 정거장만(V-H18, 0032) */
  korail_class: nullish(z.enum(codes.korailStationClass.values)),
  /** 관리역 1~3급 — korail_class 관리역일 때만 */
  korail_mgmt_grade: nullish(z.number().int().min(1).max(3)),
  /** 이 정거장을 관할하는 관리역(정거장, 예: 경인선 부천) */
  managed_by_id: nullish(idSchema('line_station')),
  status: z.enum(codes.status.values),
  opened: optFuzzy(),
  closed: optFuzzy(),
  /** 이 정거장(노선 건물·승강장)의 좌표 — 출처 field='geom' */
  geom: nullish(pointSchema),
  coord_source: nullish(z.enum(codes.coordSource.values)),
  coord_basis: nullish(z.enum(codes.coordBasis.values)),
  coord_query: optText(),
  /** 같은 시설을 쓰는 같은 역 그룹 정거장의 좌표·주소를 빌림(V-H23) */
  coord_same_as_id: nullish(idSchema('line_station')),
  coord_note: optText(),
  /** 도로명주소·지번주소(노선별 역사 건물, 0072) */
  address_road: optText(),
  address_jibun: optText(),
  osm_map: nullish(stopOsmMapSchema),
  note: optText(),
  sources: z.array(sourceLinkSchema).default([]),
  ...nameRefFields,
};

const contract = defineContract(shape, metaReadFields, (row, ctx) => {
  checkNotSelf(row, ctx, 'managed_by_id');
  checkNotSelf(row, ctx, 'coord_same_as_id');
  if (known(row, 'geom', 'coord_source') && (row.geom == null) !== (row.coord_source == null))
    issue(ctx, ['coord_source'], 'geom 과 coord_source 는 함께 있거나 함께 없어야 함');
  if (known(row, 'coord_basis', 'coord_source') && row.coord_basis != null && row.coord_source !== 'derived')
    issue(ctx, ['coord_basis'], "coord_basis 는 coord_source 'derived' 일 때만 쓸 수 있음");
  if (known(row, 'coord_same_as_id', 'geom') && row.coord_same_as_id != null && row.geom != null)
    issue(ctx, ['coord_same_as_id'], '다른 정거장 좌표를 빌리면 자기 좌표를 두지 않음');
  checkNotSelf(row, ctx, 'branch_from_id');
  if (known(row, 'branch_from_id', 'branch') && row.branch_from_id != null && row.branch == null)
    issue(ctx, ['branch_from_id'], '갈라지는 정거장은 지선(branch) 행에만');
  if (
    known(row, 'korail_mgmt_grade', 'korail_class') &&
    row.korail_mgmt_grade != null &&
    row.korail_class !== 'management'
  )
    issue(ctx, ['korail_mgmt_grade'], '관리역 등급은 정거장 등급이 관리역일 때만 쓸 수 있음');
});

export const LineStationCreateSchema = contract.create;
export const LineStationUpdateSchema = contract.update;
export const LineStationReadSchema = contract.read;
export type LineStationCreate = z.infer<typeof LineStationCreateSchema>;
export type LineStationUpdate = z.infer<typeof LineStationUpdateSchema>;
export type LineStationRead = z.infer<typeof LineStationReadSchema>;
