/**
 * 공개 API — 열차 단위 시간표(0075·0076, docs/03-data-model.md 4-17-1절, docs/design/service-timetable-redesign.md ST-1~ST-36):
 * 시간표 판·운행구간(운행 노선 상세)·열차(운영기관 + 열차번호)·역 시간표의 출처 종류.
 * 시각은 초로 저장하고(ST-17) 응답은 "HH:MM:SS"(열차 정차)·"HH:MM"(운행구간 첫차·막차)·분(화면용)으로 준다.
 */
import { z } from 'zod';
import { codes } from '../codes';
import { pubDate, pubFuzzy, pubRefSchema, pubSourceRefSchema } from './common';

const hm = z.string().regex(/^\d{2}:\d{2}$/);
const hms = z.string().regex(/^\d{2}:\d{2}:\d{2}$/);

/** 시간표 판(ST-6·ST-19) */
export const publicTimetableEditionSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    scope: z.string(),
    operator: pubRefSchema,
    valid_from: pubDate,
    valid_to: pubDate.nullable(),
    /** revision = 개정일, data_as_of = 데이터 기준일("기준일 기준") */
    valid_basis: z.enum(codes.editionValidBasis.values),
    data_as_of: pubDate.nullable(),
    source_id: z.string(),
  })
  .strict();
export type PublicTimetableEdition = z.infer<typeof publicTimetableEditionSchema>;

const lineRefSchema = pubRefSchema.extend({ color: z.string().nullable() }).strict();

/** 운행구간(v_service_route 한 행, ST-2·ST-16·ST-32) */
export const publicServiceRouteSchema = z
  .object({
    direction: z.enum(codes.direction.values),
    origin: pubRefSchema,
    /** 기점 목록(열차 많은 순). 광역·도시 운행 노선은 방향·종점·운행유형으로 묶어 기점이 여럿일 수 있다(2026-12-02) — origin 은 그 첫째 */
    origins: z.array(pubRefSchema),
    dest: pubRefSchema,
    run_type: z.enum(codes.runType.values),
    /** 경로 키(노선>접속역>노선…, ST-31). 빈 값 = 경로 미계산 */
    path_key: z.string(),
    /** 같은 운행 노선·방향·기점·종점·유형에서 열차가 가장 많은 경로 */
    is_major_path: z.boolean(),
    via_name: z.string().nullable(),
    via_kind: z.enum(['station', 'line']).nullable(),
    origin_qualify: z.boolean(),
    /** 표시 이름(contracts serviceRouteName — 수기 이름이 있으면 그것) */
    label: z.string(),
    /** 열차 운행 수(같은 번호의 요일별 운행을 따로 센 값 — 하루 횟수는 아래 요일 구분별 수) */
    trip_count: z.number().int(),
    weekday_trip_count: z.number().int(),
    saturday_trip_count: z.number().int(),
    /** 일요일·공휴일 */
    holiday_trip_count: z.number().int(),
    /** 첫차·막차 기점 출발 시각(자정 넘으면 24시 이상) */
    first_time: hm.nullable(),
    last_time: hm.nullable(),
    train_classes: z.array(pubRefSchema),
    /** 경로 노선(mv_trip_path 의 대표 열차) */
    lines: z.array(lineRefSchema),
    /** 간선 운행 노선이고 운행구간이 적을 때만: 출발 시각 순 열차(최대 60) — 아니면 null */
    trains: z
      .array(z.object({ operator_id: z.string(), train_no: z.string(), first_time: hm.nullable() }).strict())
      .nullable(),
  })
  .strict();
export type PublicServiceRoute = z.infer<typeof publicServiceRouteSchema>;

/** 이 운행 노선을 경유하는 다른 운행 노선의 열차(ST-23 — 통계는 주 운행 노선만) */
export const publicViaTrainSchema = z
  .object({
    operator: pubRefSchema,
    train_no: z.string(),
    service: pubRefSchema.nullable(),
    origin: pubRefSchema.nullable(),
    dest: pubRefSchema.nullable(),
    first_time: hm.nullable(),
  })
  .strict();

/** 운행 노선 상세에 붙는 열차 단위 시간표 부분 */
export const publicServiceTimetableFields = {
  /** 이 운행 노선 열차(주·경유)가 있는 오늘 유효한 판 */
  timetable_editions: z.array(publicTimetableEditionSchema),
  routes: z.array(publicServiceRouteSchema),
  via_trains: z.array(publicViaTrainSchema),
};

// ------------------------------------------------------------------ 열차(운영기관 + 열차번호, ST-10·ST-14·ST-36)

export const publicTrainStopSchema = z
  .object({
    seq: z.number().int(),
    line_station_id: z.string().nullable(),
    station_id: z.string().nullable(),
    line_id: z.string().nullable(),
    /** 역 그룹 이름(해석 못 한 정차는 자료 역명) */
    name_ko: z.string(),
    raw_name: z.string(),
    arr_time: hms.nullable(),
    dep_time: hms.nullable(),
    arr_minute: z.number().int().nullable(),
    dep_minute: z.number().int().nullable(),
    /** false = 자료가 통과를 밝힌 정거장 */
    stops: z.boolean(),
  })
  .strict();

export const publicTrainTripSchema = z
  .object({
    edition: publicTimetableEditionSchema,
    /** 운행일(요일 + 공휴일, 0077) */
    days: z.array(z.enum(codes.runDay.values)),
    days_raw: z.string(),
    special_days: z.array(z.enum(codes.specialDay.values)),
    run_type: z.enum(codes.runType.values),
    /** 운행 노선 기준 방향(v_train_trip.service_direction) */
    direction: z.enum(codes.direction.values),
    /** 등급(ITX-새마을) — 차량 형식과 다르다(C-3) */
    train_class: pubRefSchema.nullable(),
    /** 차량 형식(원문 "편성", ST-8) */
    rolling_stock_model: pubRefSchema.nullable(),
    service: pubRefSchema.nullable(),
    via_services: z.array(pubRefSchema),
    origin: pubRefSchema.nullable(),
    dest: pubRefSchema.nullable(),
    first_time: hm.nullable(),
    last_time: hm.nullable(),
    note: z.string().nullable(),
    stops: z.array(publicTrainStopSchema),
    path: z
      .object({
        path_key: z.string(),
        lines: z.array(lineRefSchema),
        /** 노선이 바뀌는 자리: 앞 노선의 마지막 정차 역 그룹 ~ 뒤 노선의 첫 정차 역 그룹(0078 — 분기점 위치는 계산하지 않음) */
        changes: z.array(z.object({ from: pubRefSchema, to: pubRefSchema }).strict()),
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
          group: z.string(),
          route_text: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type PublicTrainTrip = z.infer<typeof publicTrainTripSchema>;

/** 지난(또는 다음) 판의 같은 열차 — 개정 이력 */
export const publicTrainHistorySchema = z
  .object({
    edition: publicTimetableEditionSchema,
    days: z.array(z.enum(codes.runDay.values)),
    days_raw: z.string(),
    run_type: z.enum(codes.runType.values),
    service: pubRefSchema.nullable(),
    origin: pubRefSchema.nullable(),
    dest: pubRefSchema.nullable(),
    first_time: hm.nullable(),
    stop_count: z.number().int(),
  })
  .strict();

export const publicTrainSchema = z
  .object({
    operator: pubRefSchema,
    train_no: z.string(),
    /** 오늘 유효한 판의 운행(같은 번호가 요일마다 다르면 여럿) */
    trips: z.array(publicTrainTripSchema),
    history: z.array(publicTrainHistorySchema),
    notes: z.array(
      z
        .object({
          kind: z.enum(codes.trainNoteKind.values),
          date: pubFuzzy,
          text: z.string(),
          source_id: z.string(),
        })
        .strict(),
    ),
    relations: z.array(
      z
        .object({
          related_train_no: z.string(),
          kind: z.enum(codes.trainRelationKind.values),
          valid_from: pubFuzzy,
          valid_to: pubFuzzy,
          note: z.string().nullable(),
          source_id: z.string(),
        })
        .strict(),
    ),
    /** 판·메모·관계의 출처 */
    sources: z.array(pubSourceRefSchema),
  })
  .strict();
export type PublicTrain = z.infer<typeof publicTrainSchema>;

// ------------------------------------------------------------------ 역 시간표 출처 종류(ST-21)

/** 정거장마다 하나: 현재 판 열차 자료가 있으면 trips(열차 단위 계산), 없으면 legacy_sets(옛 역별 시간표 세트) */
export const publicTimetableSourceSchema = z
  .object({
    /** null = 정거장 미정 세트(legacy_sets 만) */
    line_station_id: z.string().nullable(),
    line_id: z.string().nullable(),
    kind: z.enum(['trips', 'legacy_sets']),
    editions: z.array(publicTimetableEditionSchema),
  })
  .strict();
