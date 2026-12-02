// 0006 운영기관·역·철도 노선·정거장
import {
  bigint,
  boolean,
  integer,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { entityPk, fuzzy, meta, names, rec } from './columns';
import { refRegion } from './reference';
import { geographyPoint, numericArray } from './types';

export const operator = pgTable('operator', {
  id: entityPk(),
  ...names(),
  shortKo: text('short_ko'),
  kind: text('kind').notNull(),
  status: text('status').notNull(),
  mergedIntoId: text('merged_into_id').references((): AnyPgColumn => operator.id, { onUpdate: 'cascade' }),
  ...fuzzy('founded'),
  ...fuzzy('ended'),
  homepage: text('homepage'),
  ...rec(),
  ...meta(),
});

export const station = pgTable('station', {
  id: entityPk(),
  ...names({ hanja: true }),
  kind: text('kind').notNull().default('station'),
  regionCode: text('region_code').references(() => refRegion.code),
  regionBasis: text('region_basis'),
  /** 대표 정거장 수동 지정(0072 — 좌표·주소는 정거장에, 역 그룹 대표점은 v_station_point) */
  repLineStationId: text('rep_line_station_id').references((): AnyPgColumn => lineStation.id, { onUpdate: 'cascade' }),
  grade: text('grade'),
  historyText: text('history_text'),
  introText: text('intro_text'),
  mergeIntoId: text('merge_into_id').references((): AnyPgColumn => station.id, { onUpdate: 'cascade' }),
  ownStatus: text('own_status'),
  ...fuzzy('own_opened'),
  ...fuzzy('own_closed'),
  ...rec(),
  ...meta(),
});

export const line = pgTable('line', {
  id: entityPk(),
  ...names({ hanja: true }),
  /** 착공 전 노선은 비울 수 있다(0065 — 모르면 미확인) */
  category: text('category'),
  railClass: text('rail_class'),
  isWideArea: boolean('is_wide_area'),
  wideAreaNote: text('wide_area_note'),
  passengerService: boolean('passenger_service').notNull().default(true),
  lineRole: text('line_role'),
  /** 착공 이후 값만 저장. 착공 전 노선은 NULL — v_line_status 가 계산(LG-2, 0063) */
  status: text('status'),
  owner: text('owner'),
  startStationId: text('start_station_id').references(() => station.id, { onUpdate: 'cascade' }),
  endStationId: text('end_station_id').references(() => station.id, { onUpdate: 'cascade' }),
  lengthKm: numeric('length_km', { mode: 'number' }),
  ...fuzzy('opened'),
  ...fuzzy('closed'),
  track: text('track'),
  electrification: text('electrification'),
  gaugeMm: integer('gauge_mm'),
  designSpeedKmh: integer('design_speed_kmh'),
  color: text('color'),
  description: text('description'),
  parentLineId: text('parent_line_id').references((): AnyPgColumn => line.id, { onUpdate: 'cascade' }),
  branchOfId: text('branch_of_id').references((): AnyPgColumn => line.id, { onUpdate: 'cascade' }),
  /** 안 이름(LG-6, 0063): 'A안'·'예타 대안 2' */
  alternativeName: text('alternative_name'),
  /** 선형 출처 수동 지정(LG-9, 0063) + 근거 */
  geometrySource: text('geometry_source'),
  geometrySourceNote: text('geometry_source_note'),
  ...rec(),
  ...meta(),
});

export const lineRegion = pgTable(
  'line_region',
  {
    lineId: text('line_id')
      .notNull()
      .references(() => line.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    regionCode: text('region_code')
      .notNull()
      .references(() => refRegion.code),
  },
  (t) => [primaryKey({ columns: [t.lineId, t.regionCode] })],
);

export const lineOperator = pgTable(
  'line_operator',
  {
    lineId: text('line_id')
      .notNull()
      .references(() => line.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    operatorId: text('operator_id')
      .notNull()
      .references(() => operator.id, { onUpdate: 'cascade' }),
    role: text('role').notNull().default('operator'),
    ord: integer('ord').notNull().default(0),
    note: text('note'),
  },
  (t) => [primaryKey({ columns: [t.lineId, t.operatorId, t.role] })],
);

export const lineOsmMap = pgTable('line_osm_map', {
  lineId: text('line_id')
    .primaryKey()
    .references(() => line.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  relationIds: bigint('relation_ids', { mode: 'number' })
    .array()
    .notNull()
    .default(sql`'{}'`),
  wayNames: text('way_names')
    .array()
    .notNull()
    .default(sql`'{}'`),
  bbox: numericArray('bbox'),
  priority: integer('priority').notNull().default(0),
  includeConstruction: boolean('include_construction').notNull().default(true),
  wayIds: bigint('way_ids', { mode: 'number' })
    .array()
    .notNull()
    .default(sql`'{}'`),
  shareWith: text('share_with')
    .array()
    .notNull()
    .default(sql`'{}'`),
  connectTerminals: boolean('connect_terminals').notNull().default(false),
  note: text('note'),
  /** 0063 LG-5: 뺄 way · 착공 전 노선의 이름 자동 대응(OSM 계획 선로) */
  excludeWayIds: bigint('exclude_way_ids', { mode: 'number' })
    .array()
    .notNull()
    .default(sql`'{}'`),
  auto: boolean('auto').notNull().default(true),
});

export const lineStation = pgTable('line_station', {
  id: entityPk(),
  lineId: text('line_id')
    .notNull()
    .references(() => line.id, { onUpdate: 'cascade' }),
  stationId: text('station_id')
    .notNull()
    .references(() => station.id, { onUpdate: 'cascade' }),
  seq: integer('seq').notNull(),
  branch: text('branch'),
  /** 지선이 갈라져 나오는 정거장(0042) */
  branchFromId: text('branch_from_id').references((): AnyPgColumn => lineStation.id, { onUpdate: 'cascade' }),
  km: numeric('km', { precision: 7, scale: 2, mode: 'number' }),
  stationCode: text('station_code'),
  orderConfirmed: boolean('order_confirmed').notNull().default(true),
  /** V-S04 거리 확인: 확인할 때의 앞 정거장 id(0030) */
  gapConfirmedPrevId: text('gap_confirmed_prev_id'),
  nameKo: text('name_ko'),
  nameEn: text('name_en'),
  operatorId: text('operator_id').references(() => operator.id, { onUpdate: 'cascade' }),
  /** 한국철도공사 정거장 등급·관리역(0032 — 코레일 정거장만, V-H18) */
  korailClass: text('korail_class'),
  korailMgmtGrade: smallint('korail_mgmt_grade'),
  managedById: text('managed_by_id').references((): AnyPgColumn => lineStation.id, { onUpdate: 'cascade' }),
  status: text('status').notNull(),
  ...fuzzy('opened'),
  ...fuzzy('closed'),
  /** 정거장 위치·주소(0072 — 역 그룹에서 옮김). 빌리기는 같은 역 그룹의 다른 정거장(V-H23) */
  geom: geographyPoint('geom'),
  coordSource: text('coord_source'),
  coordBasis: text('coord_basis'),
  coordQuery: text('coord_query'),
  coordSameAsId: text('coord_same_as_id').references((): AnyPgColumn => lineStation.id, { onUpdate: 'cascade' }),
  coordNote: text('coord_note'),
  addressRoad: text('address_road'),
  addressJibun: text('address_jibun'),
  note: text('note'),
  ...meta(),
});
