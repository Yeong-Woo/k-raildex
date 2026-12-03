/** 공개 API — 지도 GeoJSON(docs/spec/04-api.md 5절, docs/spec/03-data-model.md 6-1절). OSM 선형을 쓰면 attribution(ODbL) */
import { z } from 'zod';
import { codes } from '../codes';

const featureSchema = <P extends z.ZodType>(props: P) =>
  z
    .object({
      type: z.literal('Feature'),
      id: z.string().optional(),
      geometry: z.object({ type: z.string(), coordinates: z.array(z.unknown()) }).nullable(),
      properties: props,
    })
    .strict();

const collection = <P extends z.ZodType>(props: P) =>
  z
    .object({
      type: z.literal('FeatureCollection'),
      /** 'current' = 현재 지도, 연도 또는 'future' = 시점별 지도 */
      at: z.union([z.literal('current'), z.literal('future'), z.number().int()]),
      stage_min: z.enum(codes.planStage.values).nullable(),
      include_undated: z.boolean(),
      attribution: z.string().optional(),
      features: z.array(featureSchema(props)),
    })
    .strict();

export const publicMapStationsSchema = collection(
  z
    .object({
      station_id: z.string(),
      name_ko: z.string(),
      /** 표시 이름(저장 이름 + 정거장 접미사, 0069) — 지도 이름표 */
      display_name: z.string(),
      status: z.string(),
      approximate: z.boolean(),
      /** 시점별 지도: 그 시점에 새로 생기는 역 */
      future: z.boolean(),
      plan_ids: z.array(z.string()),
      line_ids: z.array(z.string()),
    })
    .strict(),
);

/** 정거장 점(0072 — 확대 지도): 자기 좌표가 있는 정거장, line_ids = 그 좌표를 쓰는 노선(빌린 정거장 포함) */
export const publicMapStopsSchema = collection(
  z
    .object({
      line_station_id: z.string(),
      station_id: z.string(),
      name_ko: z.string(),
      display_name: z.string(),
      status: z.string(),
      approximate: z.boolean(),
      line_ids: z.array(z.string()),
    })
    .strict(),
);

export const publicMapLinesSchema = collection(
  z
    .object({
      feature_id: z.string(),
      line_id: z.string().nullable(),
      plan_id: z.string().nullable(),
      name_ko: z.string(),
      status: z.string().nullable(),
      stage: z.string().nullable(),
      line_style: z.string(),
      color: z.string().nullable(),
      color_basis: z.string(),
      quality: z.string(),
      odbl: z.boolean(),
      delayed: z.boolean(),
      target_value: z.string().nullable(),
      target_precision: z.string().nullable(),
      /** false = 여객 미취급(화물 전용) 노선 — 지도는 회색 가는 선(Q115 A) */
      passenger: z.boolean(),
      /** 이 철도 노선에 연결된 계획 전부(#plan= 강조, ML-3). plan_id 는 선 모양·색을 준 계획 하나 */
      plan_ids: z.array(z.string()),
      /** 패널의 계획 한 줄 요약(ML-8): 신설·연장이 먼저, 개통 목표가 이른 순 */
      plans: z.array(
        z
          .object({
            plan_id: z.string(),
            name_ko: z.string(),
            role: z.string(),
            stage: z.string().nullable(),
            target_value: z.string().nullable(),
            target_precision: z.string().nullable(),
            delayed: z.boolean(),
          })
          .strict(),
      ),
    })
    .strict(),
);

export const publicMapPlansSchema = collection(
  z
    .object({
      plan_id: z.string(),
      name_ko: z.string(),
      stage: z.string(),
      line_style: z.string(),
      color: z.string().nullable(),
      quality: z.string().nullable(),
      odbl: z.boolean(),
      delayed: z.boolean(),
      undated: z.boolean(),
      target_value: z.string().nullable(),
      target_precision: z.string().nullable(),
    })
    .strict(),
);

/** 운행 노선 선형(지도 "운행 노선" 강조, FR-WEB-029). 운행 노선이 다니는 구간을 노선 선형에서 자른 파생 값 */
export const publicMapServiceSchema = z
  .object({
    type: z.literal('FeatureCollection'),
    service_id: z.string(),
    attribution: z.string().optional(),
    features: z.array(
      featureSchema(
        z
          .object({
            service_id: z.string(),
            name_ko: z.string(),
            kind: z.string(),
            /** 운행 노선 색, 없으면 대표 노선 색(Q127 A, v_service_color). 둘 다 없으면 null */
            color: z.string().nullable(),
            color_basis: z.enum(['service', 'line']).nullable(),
            /** operating = 정차 구간, under_construction·planned = 운행 예정 노선(정차역 없음) */
            status: z.string(),
            /** true = 선형이 없어 역 사이 직선 */
            approximate: z.boolean(),
          })
          .strict(),
      ),
    ),
  })
  .strict();
