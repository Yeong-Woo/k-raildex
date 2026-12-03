/** 공개 API — 철도 노선·역·운행 노선·시간표(docs/spec/04-api.md 5절, docs/spec/06-public-web.md 2절) */
import { z } from 'zod';
import { codes } from '../codes';
import {
  pubAreas,
  pubDetailTail,
  pubEventSchema,
  pubFuzzy,
  pubList,
  pubRefSchema,
  pubStage,
  pubStatus,
  pubTargetSchema,
} from './common';
import { publicServiceTimetableFields, publicTimetableSourceSchema } from './timetable';

const lineCommon = {
  id: z.string(),
  name_ko: z.string(),
  name_en: z.string().nullable(),
  name_full: z.string().nullable(),
  /** 안 이름(LG-6 — 계획안 노선일 때만, 예: A안) */
  alternative_name: z.string().nullable(),
  /** 착공 전 노선은 범주·법적 분류를 모르면 비어 있다(0065 — 미확인) */
  category: z.enum(codes.lineCategory.values).nullable(),
  rail_class: z.enum(codes.railClass.values).nullable(),
  is_wide_area: z.boolean().nullable(),
  line_role: z.enum(codes.lineRole.values).nullable(),
  status: pubStatus,
  color: z.string().nullable(),
  length_km: z.number().nullable(),
  opened: pubFuzzy,
  closed: pubFuzzy,
  areas: pubAreas,
  regions: z.array(z.string()),
  operators: z.array(pubRefSchema.extend({ role: z.string().nullable() }).strict()),
  parent_line_id: z.string().nullable(),
  /** 국토교통부 고시 사업용철도 노선번호(본선 세 자리, 지선 다섯 자리) */
  line_no: z.string().nullable(),
  /** 본선 — 지선이면 노선번호 앞 세 자리가 같은 노선(v_line_branch, 0033) */
  branch_of: pubRefSchema.nullable(),
  review_status: z.enum(codes.reviewStatus.values),
};

export const publicLineListItemSchema = z
  .object({
    ...lineCommon,
    station_count: z.number().int(),
    target_open: pubFuzzy,
    /** 여객 취급 여부(false = 화물 전용 등, 노선 목록 "여객 미취급" 탭 — round-06 Q130 A) */
    passenger: z.boolean(),
  })
  .strict();
export const publicLineListSchema = pubList(publicLineListItemSchema);
export type PublicLineListItem = z.infer<typeof publicLineListItemSchema>;

/** 노선의 정거장 순서 한 칸(정거장 — 노선마다 이름·역번호·구간별 상태) */
export const publicLineStopSchema = z
  .object({
    station_id: z.string(),
    seq: z.number().int(),
    branch: z.string().nullable(),
    km: z.number().nullable(),
    station_code: z.string().nullable(),
    order_confirmed: z.boolean(),
    name_ko: z.string(),
    /** 표시 이름 = 저장 이름 + 정거장 접미사(역·조차장·신호장·신호소, 0069) */
    display_name: z.string(),
    name_en: z.string().nullable(),
    status: pubStatus,
    opened: pubFuzzy,
    closed: pubFuzzy,
    operator: pubRefSchema.nullable(),
    /** 이 정거장에서 갈아탈 수 있는 다른 노선(여객 취급 정거장끼리만 — v_line_station_transfer, 0047) */
    transfer_line_ids: z.array(z.string()),
  })
  .strict();

export const publicPlanLinkSchema = z
  .object({
    plan_id: z.string(),
    name_ko: z.string(),
    role: z.string(),
    stage: pubStage.nullable(),
    target_open: pubTargetSchema.nullable(),
    /** 일부 구간이 먼저 개통했다(계획의 신설·연장 노선에 운영 중인 정거장과 아닌 정거장이 함께 있음 — 0091) */
    partially_open: z.boolean(),
  })
  .strict();

export const publicLineDetailSchema = z
  .object({
    ...lineCommon,
    name_hanja: z.string().nullable(),
    wide_area_note: z.string().nullable(),
    passenger_service: z.boolean(),
    owner: z.string().nullable(),
    start_station: pubRefSchema.nullable(),
    end_station: pubRefSchema.nullable(),
    track: z.string().nullable(),
    electrification: z.string().nullable(),
    gauge_mm: z.number().nullable(),
    design_speed_kmh: z.number().nullable(),
    description: z.string().nullable(),
    target_open: pubFuzzy,
    region_names: z.array(z.object({ code: z.string(), name_ko: z.string() }).strict()),
    /** 노선코드(철도 공공데이터 노선 식별 코드, 예: I28A1) — 노선번호(line_no, 고시 번호)와 다르다(0073) */
    line_codes: z.array(z.string()),
    stations: z.array(publicLineStopSchema),
    child_lines: z.array(pubRefSchema.extend({ status: pubStatus }).strict()),
    /** 이 노선(본선)의 지선 — 고시 노선번호 순 */
    branches: z.array(
      pubRefSchema
        .extend({
          status: pubStatus,
          line_role: z.enum(codes.lineRole.values).nullable(),
          line_no: z.string().nullable(),
        })
        .strict(),
    ),
    services: z.array(pubRefSchema.extend({ kind: z.string(), status: pubStatus }).strict()),
    plans: z.array(publicPlanLinkSchema),
    events: z.array(pubEventSchema),
    ...pubDetailTail,
  })
  .strict();
export type PublicLineDetail = z.infer<typeof publicLineDetailSchema>;

// ------------------------------------------------------------------ 역

const coordSchema = z.object({ lat: z.number(), lng: z.number() }).strict();

export const publicStationListItemSchema = z
  .object({
    id: z.string(),
    name_ko: z.string(),
    /** 표시 이름 = 저장 이름 + 정거장 접미사(역·조차장·신호장·신호소, 0069) */
    display_name: z.string(),
    name_en: z.string().nullable(),
    kind: z.enum(codes.stationKind.values),
    status: pubStatus,
    opened: pubFuzzy,
    closed: pubFuzzy,
    region_code: z.string().nullable(),
    areas: pubAreas,
    line_ids: z.array(z.string()),
    line_classes: z.array(z.string()),
    service_kinds: z.array(z.string()),
    station_codes: z.array(z.string()),
    coord: coordSchema.nullable(),
    /** 근사 좌표(coord_basis parcel·district·township) — 지도에서 회색 */
    approximate: z.boolean(),
    review_status: z.enum(codes.reviewStatus.values),
  })
  .strict();
export type PublicStationListItem = z.infer<typeof publicStationListItemSchema>;

/** 목록 탭 숫자(필터 결과 기준) */
export const facetSchema = z.record(z.string(), z.number().int());
export const publicStationListSchema = pubList(publicStationListItemSchema)
  .extend({
    facets: z
      .object({ status: facetSchema, area: facetSchema, line_class: facetSchema, service_kind: facetSchema })
      .strict(),
  })
  .strict();

export const publicStationLineSectionSchema = z
  .object({
    line_id: z.string(),
    line_name_ko: z.string(),
    line_color: z.string().nullable(),
    rail_class: z.string(),
    seq: z.number().int(),
    branch: z.string().nullable(),
    km: z.number().nullable(),
    station_code: z.string().nullable(),
    /** 역번호의 다른 표기(SC-1): 이 정거장에 서는 다른 운행 노선의 번호(label = 운행 노선)·운영기관 표기 */
    other_station_codes: z.array(z.object({ code: z.string(), label: z.string().nullable() })).default([]),
    name_ko: z.string(),
    /** 표시 이름 = 저장 이름 + 정거장 접미사(역·조차장·신호장·신호소, 0069) */
    display_name: z.string(),
    name_en: z.string().nullable(),
    status: pubStatus,
    opened: pubFuzzy,
    closed: pubFuzzy,
    /** 이 노선 정거장의 좌표(0072 — 노선마다 건물이 다를 수 있다). 빌린 좌표면 coord_borrowed */
    coord: z.object({ lat: z.number(), lng: z.number() }).strict().nullable(),
    approximate: z.boolean(),
    coord_borrowed: z.boolean(),
    address_road: z.string().nullable(),
    address_jibun: z.string().nullable(),
    operator: pubRefSchema.nullable(),
    /** 이웃 정거장: 운영 중이면 운영 중인 이웃만, 폐지된 정거장이면 순서상 이웃 그대로 */
    prev: z.array(pubRefSchema),
    next: z.array(pubRefSchema),
    /** 이웃 정거장까지의 영업 거리(km, 두 쪽 모두 거리가 있을 때만) */
    prev_gap_km: z.number().nullable(),
    next_gap_km: z.number().nullable(),
  })
  .strict();

export const publicTimetableSummarySchema = z
  .object({
    /** `trips-<정거장>-<운행 노선>-<방향>-<요일 묶음>` */
    set_id: z.string(),
    /** trips = 현재 판 열차 운행으로 계산(ST-3). 옛 역별 시간표 세트(legacy_sets)는 0084 에서 없앴다 */
    kind: z.enum(['trips']),
    line_station_id: z.string().nullable(),
    /** 열차 단위일 때 판 id */
    edition_id: z.string().nullable(),
    line_id: z.string().nullable(),
    service_id: z.string().nullable(),
    route_code: z.string().nullable(),
    day_type: z.enum(codes.dayType.values),
    direction: z.enum(codes.direction.values),
    direction_label: z.string().nullable(),
    /** 요일 설명(일부 요일만 다니는 열차 묶음 등). 원문 요일구분은 공개하지 않음 */
    day_note: z.string().nullable(),
    data_as_of: z.string().nullable(),
    source_id: z.string().nullable(),
    first_minute: z.number().int().nullable(),
    last_minute: z.number().int().nullable(),
    /** 그 요일 묶음 내내 다니는 열차 수(첫차·막차·by_hour 도 이 열차 기준 — 없으면 전체 기준) */
    count: z.number().int(),
    /** 묶음의 일부 요일만 다니는 열차 수("금만" 등) — count 에 들지 않는다 */
    limited_count: z.number().int(),
    by_hour: z.array(z.number().int()),
  })
  .strict();

export const publicStationDetailSchema = z
  .object({
    id: z.string(),
    name_ko: z.string(),
    /** 표시 이름 = 저장 이름 + 정거장 접미사(역·조차장·신호장·신호소, 0069) */
    display_name: z.string(),
    name_en: z.string().nullable(),
    name_hanja: z.string().nullable(),
    name_full: z.string().nullable(),
    /** 부역명 병기 정식 이름의 표시 이름("대사역(충남대병원)") */
    display_name_full: z.string().nullable(),
    kind: z.enum(codes.stationKind.values),
    status: pubStatus,
    opened: pubFuzzy,
    closed: pubFuzzy,
    target_open: pubFuzzy,
    region: z.object({ code: z.string(), name_ko: z.string(), slug: z.string() }).strict().nullable(),
    address_road: z.string().nullable(),
    address_jibun: z.string().nullable(),
    coord: coordSchema.nullable(),
    coord_source: z.string().nullable(),
    coord_basis: z.string().nullable(),
    approximate: z.boolean(),
    grade: z.string().nullable(),
    history_text: z.string().nullable(),
    intro_text: z.string().nullable(),
    areas: pubAreas,
    line_classes: z.array(z.string()),
    review_status: z.enum(codes.reviewStatus.values),
    /** 역코드(한국철도공사 전산 역 코드, 역 그룹 단위) — 노선별 역번호(lines[].station_code)와 다르다(0073) */
    stn_codes: z.array(z.string()),
    lines: z.array(publicStationLineSectionSchema),
    services: z.array(pubRefSchema.extend({ kind: z.string(), assumed: z.boolean() }).strict()),
    timetables: z.array(publicTimetableSummarySchema),
    /** 정거장별 시간표 출처 종류와 판(ST-21) */
    timetable_sources: z.array(publicTimetableSourceSchema),
    plans: z.array(publicPlanLinkSchema),
    transfer_centers: z.array(pubRefSchema.extend({ status: z.string() }).strict()),
    events: z.array(pubEventSchema),
    ...pubDetailTail,
  })
  .strict();
export type PublicStationDetail = z.infer<typeof publicStationDetailSchema>;

// ------------------------------------------------------------------ 운행 노선

const serviceCommon = {
  id: z.string(),
  name_ko: z.string(),
  name_en: z.string().nullable(),
  name_full: z.string().nullable(),
  kind: z.enum(codes.serviceKind.values),
  status: pubStatus,
  color: z.string().nullable(),
  train_class: pubRefSchema.nullable(),
  /** 운행 개시(지금 이름·형태로 다니기 시작한 날) */
  opened: pubFuzzy,
  /** 최초 구간 개통일(운행 개시와 다를 때만 값이 있다) */
  first_opened: pubFuzzy,
  closed: pubFuzzy,
  areas: pubAreas,
  line_ids: z.array(z.string()),
  review_status: z.enum(codes.reviewStatus.values),
};

export const publicServiceListItemSchema = z.object({ ...serviceCommon, stop_count: z.number().int() }).strict();
export const publicServiceListSchema = pubList(publicServiceListItemSchema);

export const publicStopPatternSchema = z
  .object({
    code: z.string(),
    name_ko: z.string(),
    name_en: z.string().nullable(),
    type: z.enum(codes.stopPatternType.values),
    is_loop: z.boolean(),
    direction: z.enum(codes.direction.values).nullable(),
    note: z.string().nullable(),
    stops: z.array(
      z
        .object({
          station_id: z.string(),
          name_ko: z.string(),
          line_id: z.string(),
          station_code: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();

export const publicServiceDetailSchema = z
  .object({
    ...serviceCommon,
    name_hanja: z.string().nullable(),
    description: z.string().nullable(),
    successor: pubRefSchema.nullable(),
    lines: z.array(pubRefSchema.extend({ color: z.string().nullable(), status: pubStatus }).strict()),
    stop_patterns: z.array(publicStopPatternSchema),
    /** 정차 패턴이 없어 소속 노선의 모든 역으로 본 경우 */
    stops_assumed: z.boolean(),
    train_number_ranges: z.array(
      z
        .object({
          id: z.string(),
          code_prefix: z.string().nullable(),
          range_from: z.number().int(),
          range_to: z.number().int(),
          group: z.string(),
          route_text: z.string().nullable(),
        })
        .strict(),
    ),
    ...publicServiceTimetableFields,
    events: z.array(pubEventSchema),
    ...pubDetailTail,
  })
  .strict();
export type PublicServiceDetail = z.infer<typeof publicServiceDetailSchema>;

// ------------------------------------------------------------------ 시간표

export const publicTimetableSchema = z
  .object({
    station: z.object({ id: z.string(), name_ko: z.string() }).strict(),
    sets: z.array(
      publicTimetableSummarySchema
        .omit({ by_hour: true, first_minute: true, last_minute: true, count: true, limited_count: true })
        .extend({
          entries: z.array(
            z
              .object({
                minute: z.number().int(),
                dest_name: z.string().nullable(),
                dest_station_id: z.string().nullable(),
                train_no: z.string().nullable(),
                note: z.string().nullable(),
                /** 열차 단위(kind trips)일 때만 — 옛 세트는 null */
                operator_id: z.string().nullable(),
                run_type: z.enum(codes.runType.values).nullable(),
                train_class: pubRefSchema.nullable(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
    timetable_sources: z.array(publicTimetableSourceSchema),
  })
  .strict();
export type PublicTimetable = z.infer<typeof publicTimetableSchema>;

// ------------------------------------------------------------------ 시설(0035)

/** 시설(차량기지 등) 상세: 기능·운영기관·담당 철도 노선·붙은 선로·위치 */
export const publicFacilityDetailSchema = z
  .object({
    id: z.string(),
    name_ko: z.string(),
    name_en: z.string().nullable(),
    name_full: z.string().nullable(),
    kind: z.enum(codes.facilityKind.values),
    functions: z.array(z.enum(codes.facilityFunction.values)),
    operator: pubRefSchema.nullable(),
    status: pubStatus,
    opened: pubFuzzy,
    closed: pubFuzzy,
    region: z.object({ code: z.string(), name_ko: z.string(), slug: z.string() }).strict().nullable(),
    address_road: z.string().nullable(),
    address_jibun: z.string().nullable(),
    coord: z.object({ lat: z.number(), lng: z.number() }).strict().nullable(),
    approximate: z.boolean(),
    description: z.string().nullable(),
    served_lines: z.array(pubRefSchema.extend({ color: z.string().nullable() }).strict()),
    connecting_lines: z.array(pubRefSchema.extend({ line_role: z.enum(codes.lineRole.values).nullable() }).strict()),
    review_status: z.enum(codes.reviewStatus.values),
    ...pubDetailTail,
  })
  .strict();
export type PublicFacilityDetail = z.infer<typeof publicFacilityDetailSchema>;
