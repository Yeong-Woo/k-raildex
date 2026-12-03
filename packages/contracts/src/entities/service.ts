/** 운행 노선 service (docs/spec/03-data-model.md 4-9절) + service_line·stop_pattern·stop_pattern_stop */
import { z } from 'zod';
import { codes } from '../codes';
import { idSchema } from '../ids';
import {
  checkUnique,
  colorSchema,
  curatedFields,
  defineContract,
  keyBy,
  nameFields,
  nullish,
  optFuzzy,
  optText,
  recReadFields,
} from './common';

/** 정차 패턴. stops = 정차하는 정거장 id 순서(≥ 2, V-H05). 순환(0006)이면 시작과 같은 역 그룹의 정거장으로 끝나 닫는다(V-H05c — 역 그룹은 DB 검증) */
export const stopPatternSchema = z
  .object({
    code: z.string().min(1),
    name_ko: z.string().min(1),
    name_en: optText(),
    type: z.enum(codes.stopPatternType.values),
    is_loop: z.boolean().default(false),
    direction: z.enum(codes.direction.values).nullish(),
    note: optText(),
    stops: z.array(idSchema('line_station')).min(2, { message: '정차 패턴 역은 2개 이상(V-H05)' }),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.is_loop && p.stops.length < 3)
      ctx.addIssue({
        code: 'custom',
        path: ['stops'],
        message: '순환 정차 패턴은 정거장 3개 이상 — 끝은 시작과 같은 역 그룹(V-H05c)',
      });
  });
export type StopPattern = z.infer<typeof stopPatternSchema>;

/** 운행 노선 대응표 service_source_route(0075, ST-15): 자료의 노선코드·시트 → 이 운행 노선 */
export const serviceSourceRouteSchema = z
  .object({
    dataset_key: z.string().min(1),
    source_code: z.string().min(1),
    label: optText(),
    note: optText(),
  })
  .strict();
export type ServiceSourceRoute = z.infer<typeof serviceSourceRouteSchema>;

/** 운행구간 이름 보정 service_route_label(0075, ST-2·ST-16): 계산 운행구간 키 → 이름("광운대행 급행") */
export const serviceRouteLabelSchema = z
  .object({
    direction: z.enum(codes.direction.values),
    origin_station_id: idSchema('station'),
    dest_station_id: idSchema('station'),
    run_type: z.enum(codes.runType.values),
    path_key: z.string().default(''),
    name_ko: z.string().min(1),
    name_en: optText(),
    note: optText(),
  })
  .strict();
export type ServiceRouteLabel = z.infer<typeof serviceRouteLabelSchema>;

const shape = {
  id: idSchema('service'),
  ...nameFields,
  kind: z.enum(codes.serviceKind.values),
  train_class_id: nullish(idSchema('train_class')),
  status: z.enum(codes.status.values),
  color: nullish(colorSchema),
  /** 운행 개시 — 지금 이름·형태로 다니기 시작한 날(직결 운행 개시 등) */
  opened: optFuzzy(),
  /** 최초 구간 개통일(0090) — 이 운행 노선에 속하는 구간 가운데 가장 먼저 열차가 다닌 날. opened 와 같으면 비운다 */
  first_opened: optFuzzy(),
  closed: optFuzzy(),
  successor_id: nullish(idSchema('service')),
  description: optText(),
  /** 상행 방면 정거장(0075, ST-26): 이 운행 노선의 "상행"이 향하는 끝. 비면 자료의 방향 */
  up_line_station_id: nullish(idSchema('line_station')),
  ...curatedFields,
  /** 소속 노선 id 순서(service_line.seq = 순서) */
  lines: z.array(idSchema('line')).default([]),
  stop_patterns: z.array(stopPatternSchema).default([]),
  source_routes: z.array(serviceSourceRouteSchema).default([]),
  route_labels: z.array(serviceRouteLabelSchema).default([]),
};

const contract = defineContract(shape, recReadFields, (row, ctx) => {
  checkUnique(row, ctx, 'lines');
  checkUnique(row, ctx, 'stop_patterns', keyBy('code'));
  checkUnique(row, ctx, 'source_routes', (r) => {
    const x = r as ServiceSourceRoute;
    return `${x.dataset_key}|${x.source_code}`;
  });
  checkUnique(row, ctx, 'route_labels', (r) => {
    const x = r as ServiceRouteLabel;
    return [x.direction, x.origin_station_id, x.dest_station_id, x.run_type, x.path_key].join('|');
  });
});

export const ServiceCreateSchema = contract.create;
export const ServiceUpdateSchema = contract.update;
export const ServiceReadSchema = contract.read;
export type ServiceCreate = z.infer<typeof ServiceCreateSchema>;
export type ServiceUpdate = z.infer<typeof ServiceUpdateSchema>;
export type ServiceRead = z.infer<typeof ServiceReadSchema>;
