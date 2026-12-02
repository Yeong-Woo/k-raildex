/**
 * 관리 API — 열차 탭(ST-37)·역 그룹 시간표 탭(ST-38) 응답 계약(docs/04-api.md 4-5절, docs/05-admin-app.md 6-2절).
 * 열차 운행·정차는 기계적 데이터(읽기 전용, Q98 A). 열차 = 운영기관 + 열차번호 키(ST-14) — 관리 응답에는 원문(days_raw·
 * origin_raw·source_ref)과 문제 표시를 싣는다. 시각은 0시 기준 초로 저장하고(ST-17) 응답은 "HH:MM:SS"·"HH:MM"·분으로 준다.
 */
import { z } from 'zod';
import { codes } from '../codes';

const ref = z.object({ id: z.string(), name_ko: z.string() }).strict();
const hm = z.string().regex(/^\d{2}:\d{2}$/);
const hms = z.string().regex(/^\d{2}:\d{2}:\d{2}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** 판 상태: 오늘 유효(v_timetable_edition_current) · 지난 판 · 다음 판(시작 전) */
export const adminEditionStateValues = ['current', 'past', 'future'] as const;
export type AdminEditionState = (typeof adminEditionStateValues)[number];

/** 시간표 판(관리 — 상태·운행 수 포함) */
export const adminTimetableEditionSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    scope: z.string(),
    operator: ref,
    valid_from: date,
    valid_to: date.nullable(),
    valid_basis: z.enum(codes.editionValidBasis.values),
    data_as_of: date.nullable(),
    source_id: z.string(),
    import_run_id: z.number().int().nullable(),
    state: z.enum(adminEditionStateValues),
    trip_count: z.number().int(),
  })
  .strict();
export type AdminTimetableEdition = z.infer<typeof adminTimetableEditionSchema>;

/** 열차 문제(품질 X-trip-* 와 같은 조건): 미해석 정차 수 · 운행 노선 미배정 · 열차번호대 없음 · 중련 후보(상대 열차번호) */
export const adminTrainProblemsSchema = z
  .object({
    unresolved_stops: z.number().int(),
    no_service: z.boolean(),
    no_number_range: z.boolean(),
    coupling_with: z.array(z.string()),
  })
  .strict();
export type AdminTrainProblems = z.infer<typeof adminTrainProblemsSchema>;

/** 문제 필터 값(목록 `problem=`) */
export const adminTrainProblemValues = ['any', 'unresolved_stop', 'no_service', 'no_number_range', 'coupling'] as const;
export type AdminTrainProblem = (typeof adminTrainProblemValues)[number];

/** 운행 요약(목록 행 안 — 같은 번호가 요일마다 다르면 여럿) */
export const adminTrainTripSummarySchema = z
  .object({
    trip_id: z.string(),
    edition_id: z.string(),
    days: z.number().int(),
    /** contracts daysLabel(평일·토·일·공휴일) */
    days_label: z.string(),
    days_raw: z.string(),
    run_type: z.enum(codes.runType.values),
    direction: z.enum(codes.direction.values),
    service: ref.nullable(),
    via_services: z.array(ref),
    train_class: ref.nullable(),
    rolling_stock_model: ref.nullable(),
    /** 기점·종점 역 그룹(해석 못 하면 null — 이름은 origin_name 의 원문) */
    origin: ref.nullable(),
    dest: ref.nullable(),
    origin_name: z.string().nullable(),
    dest_name: z.string().nullable(),
    first_time: hm.nullable(),
    last_time: hm.nullable(),
    stop_count: z.number().int(),
    problems: adminTrainProblemsSchema,
  })
  .strict();
export type AdminTrainTripSummary = z.infer<typeof adminTrainTripSummarySchema>;

/** 열차 목록 행(운영기관 + 열차번호) */
export const adminTrainListItemSchema = z
  .object({
    operator: ref,
    train_no: z.string(),
    trip_count: z.number().int(),
    first_time: hm.nullable(),
    problems: adminTrainProblemsSchema,
    trips: z.array(adminTrainTripSummarySchema),
  })
  .strict();
export type AdminTrainListItem = z.infer<typeof adminTrainListItemSchema>;

export const adminTrainListSchema = z
  .object({
    /** 고른 판(기본 = 오늘 유효한 판 전부) */
    edition_ids: z.array(z.string()),
    items: z.array(adminTrainListItemSchema),
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
  })
  .strict();
export type AdminTrainList = z.infer<typeof adminTrainListSchema>;

/** 정차(원문 역명 · 해석된 정거장) */
export const adminTrainStopSchema = z
  .object({
    seq: z.number().int(),
    raw_name: z.string(),
    line_station_id: z.string().nullable(),
    station: ref.nullable(),
    line: ref.nullable(),
    arr_time: hms.nullable(),
    dep_time: hms.nullable(),
    stops: z.boolean(),
    /** 미해석 정차: 같은 원문 역명으로 낸 검수 대기 별칭 제안(변경 묶음 id·정거장) */
    pending_aliases: z.array(z.object({ changeset_id: z.string(), line_station_id: z.string() }).strict()),
  })
  .strict();
export type AdminTrainStop = z.infer<typeof adminTrainStopSchema>;

export const adminTrainTripSchema = adminTrainTripSummarySchema
  .extend({
    special_days: z.array(z.enum(codes.specialDay.values)),
    origin_raw: z.string().nullable(),
    dest_raw: z.string().nullable(),
    note: z.string().nullable(),
    source_ref: z.string().nullable(),
    stops: z.array(adminTrainStopSchema),
    /** 운행 경로(mv_trip_path — 노선이 바뀌는 자리 = 앞 노선 마지막 정차 ~ 뒤 노선 첫 정차, 0078) */
    path: z
      .object({
        path_key: z.string(),
        lines: z.array(ref),
        changes: z.array(z.object({ from: ref, to: ref }).strict()),
      })
      .strict()
      .nullable(),
    number_ranges: z.array(
      z
        .object({
          id: z.string(),
          code_prefix: z.string().nullable(),
          range_from: z.number().int(),
          range_to: z.number().int(),
          group: z.string().nullable(),
          route_text: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type AdminTrainTrip = z.infer<typeof adminTrainTripSchema>;

/** 열차 상세: 판별 운행(최신 판 먼저) */
export const adminTrainDetailSchema = z
  .object({
    operator: ref,
    train_no: z.string(),
    editions: z.array(
      z.object({ edition: adminTimetableEditionSchema, trips: z.array(adminTrainTripSchema) }).strict(),
    ),
  })
  .strict();
export type AdminTrainDetail = z.infer<typeof adminTrainDetailSchema>;

/** 미해석 정차의 정거장 후보(그 운행 노선의 철도 노선 위 정거장, 이름 유사순) */
export const adminStopCandidatesSchema = z
  .object({
    trip_id: z.string(),
    seq: z.number().int(),
    raw_name: z.string(),
    /** 판의 출처 — 별칭 제안의 source_id */
    source_id: z.string(),
    edition_id: z.string(),
    items: z.array(
      z
        .object({
          line_station_id: z.string(),
          station: ref,
          line: ref,
          /** 정거장의 별칭(이름 비교에 쓴 것) */
          aliases: z.array(z.string()),
          score: z.number(),
        })
        .strict(),
    ),
  })
  .strict();
export type AdminStopCandidates = z.infer<typeof adminStopCandidatesSchema>;

// ------------------------------------------------------------------ 역 그룹 시간표 탭(ST-38)

export const adminDepartureSchema = z
  .object({
    minute: z.number().int(),
    train_no: z.string(),
    operator_id: z.string(),
    dest: ref.nullable(),
    run_type: z.enum(codes.runType.values),
    train_class: ref.nullable(),
    /** 요일 묶음 일부만 다니면 그 요일("월·금만") */
    days_note: z.string().nullable(),
    edition_id: z.string(),
  })
  .strict();
export type AdminDeparture = z.infer<typeof adminDepartureSchema>;

/** 열차 단위 발차 묶음: 정거장 × 운행 노선 × 운행 노선 방향 × 요일 구분 */
export const adminDepartureGroupSchema = z
  .object({
    line_station_id: z.string(),
    service: ref.nullable(),
    direction: z.enum(codes.direction.values),
    day_type: z.enum(codes.dayType.values),
    departures: z.array(adminDepartureSchema),
  })
  .strict();
export type AdminDepartureGroup = z.infer<typeof adminDepartureGroupSchema>;

/** 옛 역별 시간표 세트(timetable_set/entry, ST-21 대조 기준) */
export const adminLegacySetSchema = z
  .object({
    set_id: z.string(),
    line_station_id: z.string().nullable(),
    service_id: z.string().nullable(),
    route_code: z.string(),
    direction: z.enum(codes.direction.values),
    direction_label: z.string().nullable(),
    day_type: z.enum(codes.dayType.values),
    day_note: z.string().nullable(),
    data_as_of: z.string().nullable(),
    source_id: z.string(),
    entries: z.array(
      z.object({ minute: z.number().int(), dest_name: z.string().nullable(), train_no: z.string() }).strict(),
    ),
  })
  .strict();
export type AdminLegacySet = z.infer<typeof adminLegacySetSchema>;

/**
 * 새(열차 단위) ↔ 옛(역별 세트) 대조 한 줄: 정거장 · 요일 구분 · 방향 짝.
 * match = direction(방향 코드가 같음) · minutes(방향 코드는 다르지만 발차 분이 가장 많이 겹침) · new_only · legacy_only(짝 없음)
 */
export const adminTimetableCompareSchema = z
  .object({
    line_station_id: z.string().nullable(),
    day_type: z.enum(codes.dayType.values),
    new_direction: z.enum(codes.direction.values).nullable(),
    legacy_direction: z.enum(codes.direction.values).nullable(),
    legacy_set_ids: z.array(z.string()),
    match: z.enum(['direction', 'minutes', 'new_only', 'legacy_only']),
    new_count: z.number().int(),
    legacy_count: z.number().int(),
    /** 옛 세트에만 있는 분 · 새 자료에만 있는 분(같은 분이 여럿이면 남는 만큼 되풀이) */
    legacy_only_minutes: z.array(z.number().int()),
    new_only_minutes: z.array(z.number().int()),
  })
  .strict();
export type AdminTimetableCompare = z.infer<typeof adminTimetableCompareSchema>;

export const adminStationTimetableSchema = z
  .object({
    station: ref,
    /** 이 역 그룹에 서는 열차가 있는 판(모든 상태) */
    editions: z.array(adminTimetableEditionSchema),
    /** 고른 판(기본 = 오늘 유효한 판 전부) */
    edition_ids: z.array(z.string()),
    line_stations: z.array(z.object({ id: z.string(), line: ref, name_ko: z.string() }).strict()),
    groups: z.array(adminDepartureGroupSchema),
    legacy_sets: z.array(adminLegacySetSchema),
    compare: z.array(adminTimetableCompareSchema),
  })
  .strict();
export type AdminStationTimetable = z.infer<typeof adminStationTimetableSchema>;

/** 원문 역명 별칭 제안(draft) 본문·응답 */
export const adminStopAliasProposalSchema = z
  .object({
    trip_id: z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String),
    seq: z.number().int().min(1),
    line_station_id: z.string().min(1),
  })
  .strict();
export type AdminStopAliasProposal = z.input<typeof adminStopAliasProposalSchema>;
