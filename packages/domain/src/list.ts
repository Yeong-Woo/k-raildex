/**
 * 개체 목록·검색·참조 선택기(docs/spec/04-api.md 4절 `GET /v1/admin/{type}`, `/lookup`).
 * 목록 항목은 가벼운 요약(id·이름·상태·검수·갱신 시각)이고 전체 Read 는 readEntity 로 따로 읽는다.
 * 정렬·필터 열은 DB 열 정보(schemaInfo)로 고른 스칼라 열만 허용한다(SQL 주입 방지).
 */
import { codeLabel, isCode, type EntityType } from '@k-raildex/contracts';
import type { Queryable } from './db';
import { DomainError } from './errors';
import { ENTITY_SPECS } from './mapping';
import { schemaInfo, tableColumns, type ColumnInfo } from './schema-info';

export const LIST_MAX_LIMIT = 500;
export const LIST_DEFAULT_LIMIT = 50;

export interface ListQuery {
  /** 이름·별칭·id(그리고 역은 역번호) 검색 */
  q?: string;
  /** 역은 v_station_status, 계획은 v_plan_stage 의 현재 단계, 나머지는 status 열 */
  status?: string;
  review_status?: string;
  /** 시·도 코드(region_code 열·line_region·plan_region) */
  region?: string;
  /** 권역 코드(파생 뷰) */
  area?: string;
  /** 노선 id — 역 그룹(정거장 소속)·정거장·운행 노선(지나는 노선)·시설(시설 노선)·철도 노선(본선) */
  line?: string;
  /** 운영기관 id — 노선(line_operator)·정거장(지정 또는 노선 운영기관)·역 그룹·운행 노선(노선 경유)·시설 */
  operator?: string;
  /** 계획·반영 항목(2026-11-29·12-04): 상위 계획 id(계획 = plan_ref 반영 내역, 반영 항목 = program_id).
   *  쉼표로 여러 개 — 고른 상위 계획 가운데 하나 이상(합집합, 사용자 결정 2026-12-04) */
  program?: string;
  /** 반영 항목만: 가리키는 계획 사업 id */
  plan?: string;
  /** 반영 항목만: 계보 구분(v_plan_item_lineage.lineage) */
  lineage?: string;
  /** 계획만: 사업 유형 = 노선 연결 역할(plan_line.role — new 신설·extends 연장·upgrades 개량·shares·replaces) */
  plan_role?: string;
  /** 계획만: 표시 선형 품질(v_plan_shape.quality — 목록은 요약 물리화 mv_plan_shape_quality), 'none' = 표시 선형 없음 */
  shape?: string;
  /** 좌표 상태(역 그룹·시설·정거장의 역 그룹): exact·approx·borrowed·none */
  coord?: string;
  /** 주소 상태(역 그룹·시설): both·road·jibun·none, partial = 하나만 */
  address?: string;
  /** 선형(노선: osm·osm_construction·plan·none, 운행 노선: osm·approx·none) */
  geometry?: string;
  /** OSM 객체 대응(역 그룹·시설, 0058): matched·far·none */
  osm?: string;
  include_deleted?: boolean;
  /** 휴지통: 삭제된 것만 */
  deleted_only?: boolean;
  /** ISO 날짜·시각. updated_at >= 이 값 */
  updated_since?: string;
  /** 열 이름 또는 -열 이름(내림차순). 스칼라 열만 */
  sort?: string;
  limit?: number;
  offset?: number;
  /** 개체별 필터: 스칼라 열 = 값(예: line_station 의 line_id, line 의 category) */
  filters?: Record<string, string>;
  /** false = 한눈에 보기 열(info)을 만들지 않는다(필터 드롭다운처럼 id·이름만 필요할 때). 기본 true */
  info?: boolean;
}

export interface ListItem {
  id: string;
  type: EntityType;
  name_ko: string | null;
  name_en: string | null;
  /** 상태(역: 계산된 상태). 상태가 없는 개체는 null */
  status: string | null;
  /** 계획의 현재 단계(그 외 null) */
  stage: string | null;
  review_status: string | null;
  version: number;
  updated_at: string;
  deleted_at: string | null;
  /**
   * 한눈에 보기 열(2026-11-29) — 개체 종류별 요약(역 그룹·정거장·철도 노선·운행 노선·시설·계획). 그 밖의 종류는 없음.
   * 모양은 LIST_INFO_SQL 의 json_build_object 그대로(관리 앱 EntityList 가 종류별로 그린다).
   */
  info?: Record<string, unknown>;
}

/** 좌표 상태: exact 기관·수기 좌표 / approx 추정·대표점 / borrowed 다른 역 좌표 / none 없음 */
const COORD_STATE = (t: string, borrow: boolean) => `CASE
  WHEN ${t}.geom IS NULL ${borrow ? `AND ${t}.coord_same_as_id IS NULL` : ''} THEN 'none'
  ${borrow ? `WHEN ${t}.geom IS NULL THEN 'borrowed'` : ''}
  WHEN ${t}.coord_basis IS NOT NULL OR ${t}.coord_source = 'derived' THEN 'approx' ELSE 'exact' END`;

/** 주소 상태: both 도로명·지번 / road 도로명만 / jibun 지번만 / none 없음 */
const ADDRESS_STATE = (t: string) => `CASE
  WHEN ${t}.address_road IS NOT NULL AND ${t}.address_jibun IS NOT NULL THEN 'both'
  WHEN ${t}.address_road IS NOT NULL THEN 'road' WHEN ${t}.address_jibun IS NOT NULL THEN 'jibun' ELSE 'none' END`;

/** OSM 객체 대응 상태(0058): matched(가장 가까운 객체 300m 이내 또는 좌표 없음) · far(300m 넘음) · none */
const OSM_FAR_M = 300;
const OSM_VIEW: Partial<Record<EntityType, [string, string]>> = {
  station: ['osm.v_station_feature', 'station_id'],
  line_station: ['osm.v_line_station_feature', 'line_station_id'],
  facility: ['osm.v_facility_feature', 'facility_id'],
};
const OSM_STATE = (type: EntityType) => {
  const [view, col] = OSM_VIEW[type]!;
  return `(SELECT CASE WHEN count(*) = 0 THEN 'none' WHEN min(o.distance_m) > ${OSM_FAR_M} THEN 'far' ELSE 'matched' END
             FROM ${view} o WHERE o.${col} = t.id)`;
};
const OSM_REFS = (type: EntityType) => {
  const [view, col] = OSM_VIEW[type]!;
  return `coalesce((SELECT json_agg(json_build_object('ref', o.ref, 'name', o.name, 'kind', o.kind, 'source', o.source,
                                     'distance_m', o.distance_m) ORDER BY o.distance_m NULLS LAST, o.ref)
                      FROM ${view} o WHERE o.${col} = t.id), '[]'::json)`;
};

const NAMES = (sql: string) => `coalesce((${sql}), '[]'::json)`;

export interface ListResult<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface LookupItem {
  id: string;
  label: string;
  sublabel: string | null;
  deleted: boolean;
}

// ---------------------------------------------------------------------------
// 개체별 표현식
// ---------------------------------------------------------------------------

interface TypeExprs {
  /** 대표 이름(SQL, 별칭 t) */
  label: string;
  labelEn: string;
  /** 추가 JOIN */
  joins: string[];
  status: string;
  stage: string;
}

const SCALAR_TYPES = new Set([
  'text',
  'character varying',
  'integer',
  'bigint',
  'smallint',
  'numeric',
  'boolean',
  'date',
  'timestamp with time zone',
  'uuid',
]);

function scalarColumns(cols: Map<string, ColumnInfo>): Set<string> {
  return new Set([...cols.values()].filter((c) => SCALAR_TYPES.has(c.dataType)).map((c) => c.name));
}

function exprsFor(type: EntityType, cols: Map<string, ColumnInfo>): TypeExprs {
  const joins: string[] = [];
  let label = 't.name_ko';
  let labelEn = cols.has('name_en') ? 't.name_en' : 'NULL::text';
  switch (type) {
    case 'source':
    case 'event':
      label = 't.title';
      break;
    case 'route_map':
      label = 't.title_ko';
      labelEn = 't.title_en';
      break;
    case 'glossary_term':
      label = 't.term_ko';
      labelEn = 't.term_en';
      break;
    case 'train_number_range':
      label = `coalesce(t.code_prefix, '') || t.range_from::text || '~' || t.range_to::text`;
      break;
    case 'rolling_stock_range':
      label = `t.series || ' ' || coalesce(t.number_prefix, '') || t.number_from::text || '~' || t.number_to::text`;
      break;
    case 'plan_item':
      // 0009 PL: 반영 항목 — 이름 = 문서의 사업명 또는 구간, 상위 계획·분류는 따로 열
      joins.push('LEFT JOIN plan_program pi_pp ON pi_pp.id = t.program_id');
      joins.push('LEFT JOIN v_plan_item_lineage pi_l ON pi_l.item_id = t.id');
      label = `coalesce(t.title, t.section, t.id)`;
      break;
    case 'line_station':
      joins.push('LEFT JOIN station ls_s ON ls_s.id = t.station_id');
      // 0072: 정거장 위치·주소(빌린 정거장의 값 포함)
      joins.push('LEFT JOIN v_line_station_point t_lp ON t_lp.line_station_id = t.id');
      label = 'coalesce(t.name_ko, ls_s.name_ko)';
      labelEn = 'coalesce(t.name_en, ls_s.name_en)';
      break;
    default:
      break;
  }
  let status = cols.has('status') ? 't.status' : 'NULL::text';
  let stage = 'NULL::text';
  if (type === 'station') {
    joins.push('LEFT JOIN v_station_status vss ON vss.station_id = t.id');
    // 0072: 역 그룹 대표점·주소(대표 정거장의 값)
    joins.push('LEFT JOIN v_station_point t_sp ON t_sp.station_id = t.id');
    status = 'coalesce(vss.status, t.own_status)';
  }
  if (type === 'plan') {
    joins.push('LEFT JOIN v_plan_stage vps ON vps.plan_id = t.id');
    stage = 'vps.stage';
  }
  // 반영 항목의 "상태" 자리 = 분류(planItemGroup — 필터·정렬·열이 같은 값을 쓴다)
  if (type === 'plan_item') status = PLAN_ITEM_GROUP;
  // LG-2: 착공 전 노선은 상태를 저장하지 않고 계획에서 계산(v_line_status) — 비었을 때만 계산한다
  if (type === 'line') status = '(coalesce(t.status, (SELECT v.status FROM v_line_status v WHERE v.line_id = t.id)))';
  return { label, labelEn, joins, status, stage };
}

/** 반영 항목 분류(codes.planItemGroup) = 문서 표기(class) — 0011 부터 이월은 원문 "*"(사용자 결정 2026-12-04) */
const PLAN_ITEM_GROUP = `t.class`;

/** program 필터 값(쉼표로 여러 개) */
export function programIds(v: string): string[] {
  return [
    ...new Set(
      v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

function badQuery(path: string, message: string): DomainError {
  return new DomainError('validation', message, { violations: [{ rule: 'query', path, message }] });
}

class Params {
  readonly values: unknown[] = [];
  add(v: unknown): string {
    this.values.push(v);
    return `$${this.values.length}`;
  }
}

/** q 검색 조건(이름·영문 이름·id·별칭, 역은 역번호) */
function searchCond(type: EntityType, ex: TypeExprs, q: string, p: Params): string {
  const like = p.add(`%${escapeLike(q)}%`);
  const conds = [
    `t.id ILIKE ${like}`,
    `${ex.label} ILIKE ${like}`,
    `${ex.labelEn} ILIKE ${like}`,
    `EXISTS (SELECT 1 FROM entity_name n WHERE n.entity_id = t.id AND n.name ILIKE ${like})`,
  ];
  if (type === 'station') {
    conds.push(
      `EXISTS (SELECT 1 FROM line_station x WHERE x.station_id = t.id AND x.deleted_at IS NULL AND x.station_code ILIKE ${like})`,
      // 표시 이름(모량신호장)으로도 — 저장 이름은 접미사 없이(0069)
      `EXISTS (SELECT 1 FROM v_station_display d WHERE d.station_id = t.id AND d.display_name ILIKE ${like})`,
    );
  }
  if (type === 'line_station') {
    conds.push(
      `t.station_code ILIKE ${like}`,
      `EXISTS (SELECT 1 FROM v_line_station_display d WHERE d.line_station_id = t.id AND d.display_name ILIKE ${like})`,
    );
  }
  return `(${conds.join(' OR ')})`;
}

function regionCond(type: EntityType, cols: Map<string, ColumnInfo>, region: string, p: Params): string {
  const v = p.add(region);
  if (cols.has('region_code')) return `t.region_code = ${v}`;
  if (type === 'line') return `EXISTS (SELECT 1 FROM line_region r WHERE r.line_id = t.id AND r.region_code = ${v})`;
  if (type === 'plan') return `EXISTS (SELECT 1 FROM plan_region r WHERE r.plan_id = t.id AND r.region_code = ${v})`;
  if (type === 'line_station') return `ls_s.region_code = ${v}`;
  throw badQuery('region', `${type} 는 region 필터를 지원하지 않음`);
}

function areaCond(type: EntityType, cols: Map<string, ColumnInfo>, area: string, p: Params): string {
  const v = p.add(area);
  const view: Partial<Record<EntityType, [string, string]>> = {
    station: ['v_station_area', 'station_id'],
    line: ['v_line_area', 'line_id'],
    plan: ['v_plan_area', 'plan_id'],
    service: ['v_service_area', 'service_id'],
  };
  const vw = view[type];
  if (vw) return `EXISTS (SELECT 1 FROM ${vw[0]} a WHERE a.${vw[1]} = t.id AND ${v} = ANY (a.areas))`;
  if (cols.has('area_code')) return `t.area_code = ${v}`;
  if (type === 'event') return `EXISTS (SELECT 1 FROM event_area a WHERE a.event_id = t.id AND a.area_code = ${v})`;
  throw badQuery('area', `${type} 는 area 필터를 지원하지 않음`);
}

function lineCond(type: EntityType, line: string, p: Params): string {
  const v = p.add(line);
  switch (type) {
    case 'station':
      return `EXISTS (SELECT 1 FROM line_station x WHERE x.station_id = t.id AND x.deleted_at IS NULL AND x.line_id = ${v})`;
    case 'line_station':
      return `t.line_id = ${v}`;
    case 'service':
      return `EXISTS (SELECT 1 FROM service_line x WHERE x.service_id = t.id AND x.line_id = ${v})`;
    case 'facility':
      return `EXISTS (SELECT 1 FROM facility_line x WHERE x.facility_id = t.id AND x.line_id = ${v})`;
    case 'line':
      // 본선(v_line_branch: 고시 노선번호 앞 세 자리 또는 수동 branch_of_id) 또는 합칠 노선
      return `(EXISTS (SELECT 1 FROM v_line_branch x WHERE x.line_id = t.id AND x.branch_of_line_id = ${v}) OR t.parent_line_id = ${v})`;
    default:
      throw badQuery('line', `${type} 는 line 필터를 지원하지 않음`);
  }
}

/** 정거장의 실제 운영기관: 지정값, 없으면 노선 운영기관 */
const LS_OPERATOR = (ls: string, v: string) =>
  `(${ls}.operator_id = ${v} OR (${ls}.operator_id IS NULL AND EXISTS (SELECT 1 FROM line_operator lo WHERE lo.line_id = ${ls}.line_id AND lo.operator_id = ${v})))`;

function operatorCond(type: EntityType, cols: Map<string, ColumnInfo>, operator: string, p: Params): string {
  const v = p.add(operator);
  switch (type) {
    case 'line':
      return `EXISTS (SELECT 1 FROM line_operator lo WHERE lo.line_id = t.id AND lo.operator_id = ${v})`;
    case 'line_station':
      return LS_OPERATOR('t', v);
    case 'station':
      return `EXISTS (SELECT 1 FROM line_station x WHERE x.station_id = t.id AND x.deleted_at IS NULL AND ${LS_OPERATOR('x', v)})`;
    case 'service':
      return `EXISTS (SELECT 1 FROM service_line x JOIN line_operator lo ON lo.line_id = x.line_id WHERE x.service_id = t.id AND lo.operator_id = ${v})`;
    default:
      if (cols.has('operator_id')) return `t.operator_id = ${v}`;
      throw badQuery('operator', `${type} 는 operator 필터를 지원하지 않음`);
  }
}

// ---------------------------------------------------------------------------
// 목록
// ---------------------------------------------------------------------------

/**
 * 노선 선형 상태: osm(OSM 선형) · osm_construction(OSM 공사 선형만) · plan(OSM 이 아닌 노선 자체 선형 — 공식·도면 추출·OSM 계획 선로·개략,
 * LG 0066 부터 노선이 갖는다) · none. 행마다 선형 뷰를 계산하면 느려서(0062) 요약 물리화 뷰를 읽는다 — refresh_derived 뒤 반영.
 */
const LINE_GEOMETRY_STATE = `CASE
  WHEN EXISTS (SELECT 1 FROM osm.mv_line_geometry_kind g WHERE g.line_id = t.id AND g.has_osm) THEN 'osm'
  WHEN EXISTS (SELECT 1 FROM osm.mv_line_geometry_kind g WHERE g.line_id = t.id) THEN 'osm_construction'
  WHEN EXISTS (SELECT 1 FROM mv_line_shape_quality sh WHERE sh.line_id = t.id) THEN 'plan'
  ELSE 'none' END`;

/** 한눈에 보기 열(별칭 t). 노선 목록은 {id, name_ko, status?} */
const LIST_INFO_SQL: Partial<Record<EntityType, string>> = {
  station: `json_build_object(
    'kind', t.kind, 'region', (SELECT r.short_ko FROM ref_region r WHERE r.code = t.region_code),
    'address', ${ADDRESS_STATE('t_sp')}, 'address_road', t_sp.address_road, 'address_jibun', t_sp.address_jibun,
    'coord', ${COORD_STATE('t_sp', false)}, 'coord_source', t_sp.coord_source, 'coord_basis', t_sp.coord_basis,
    'rep_line_station_id', t_sp.line_station_id,
    'name_hanja', t.name_hanja IS NOT NULL, 'name_en', t.name_en IS NOT NULL,
    'lines', ${NAMES(`SELECT json_agg(json_build_object('id', l.id, 'name_ko', l.name_ko, 'status', x.status) ORDER BY l.name_ko, x.id)
                FROM line_station x JOIN line l ON l.id = x.line_id AND l.deleted_at IS NULL WHERE x.station_id = t.id AND x.deleted_at IS NULL`)},
    'operators', ${NAMES(`SELECT json_agg(DISTINCT o.name_ko) FROM v_line_station_operator vo JOIN operator o ON o.id = vo.operator_id
                    WHERE vo.station_id = t.id`)},
    'osm', ${OSM_STATE('station')}, 'osm_refs', ${OSM_REFS('station')})`,
  line_station: `json_build_object(
    'line', (SELECT json_build_object('id', l.id, 'name_ko', l.name_ko) FROM line l WHERE l.id = t.line_id),
    'station', json_build_object('id', ls_s.id, 'name_ko', ls_s.name_ko, 'kind', ls_s.kind),
    'station_code', t.station_code, 'km', t.km, 'branch', t.branch, 'korail_class', t.korail_class,
    'order_confirmed', t.order_confirmed, 'opened', t.opened_value, 'closed', t.closed_value,
    'coord', ${COORD_STATE('t', true)}, 'coord_source', t_lp.coord_source, 'coord_basis', t_lp.coord_basis,
    'coord_same_as_id', t.coord_same_as_id,
    'address', ${ADDRESS_STATE('t_lp')}, 'address_road', t_lp.address_road, 'address_jibun', t_lp.address_jibun,
    'osm', ${OSM_STATE('line_station')}, 'osm_refs', ${OSM_REFS('line_station')},
    'operators', ${NAMES(`SELECT json_agg(DISTINCT o.name_ko) FROM v_line_station_operator vo JOIN operator o ON o.id = vo.operator_id
                    WHERE vo.line_station_id = t.id`)})`,
  line: `json_build_object(
    'category', t.category, 'length_km', t.length_km, 'color', t.color, 'passenger_service', t.passenger_service,
    'regions', ${NAMES(`SELECT json_agg(r.short_ko ORDER BY r.ord) FROM line_region lr JOIN ref_region r ON r.code = lr.region_code WHERE lr.line_id = t.id`)},
    'operators', ${NAMES(`SELECT json_agg(o.name_ko ORDER BY lo.ord, o.id) FROM line_operator lo JOIN operator o ON o.id = lo.operator_id WHERE lo.line_id = t.id`)},
    'station_count', (SELECT count(*)::int FROM line_station x WHERE x.line_id = t.id AND x.deleted_at IS NULL),
    'stations_no_coord', (SELECT count(*)::int FROM v_line_station_point p WHERE p.line_id = t.id AND p.geom IS NULL),
    'km_missing', (SELECT count(*)::int FROM line_station x WHERE x.line_id = t.id AND x.deleted_at IS NULL AND x.km IS NULL),
    'geometry', ${LINE_GEOMETRY_STATE})`,
  service: `json_build_object(
    'kind', t.kind, 'color', t.color,
    'train_class', (SELECT c.name_ko FROM train_class c WHERE c.id = t.train_class_id),
    'lines', ${NAMES(`SELECT json_agg(json_build_object('id', l.id, 'name_ko', l.name_ko) ORDER BY sl.seq) FROM service_line sl
                JOIN line l ON l.id = sl.line_id AND l.deleted_at IS NULL WHERE sl.service_id = t.id`)},
    'operators', ${NAMES(`SELECT json_agg(DISTINCT o.name_ko) FROM service_line sl JOIN line_operator lo ON lo.line_id = sl.line_id
                    JOIN operator o ON o.id = lo.operator_id WHERE sl.service_id = t.id`)},
    'patterns', (SELECT count(*)::int FROM stop_pattern sp WHERE sp.service_id = t.id),
    'stops', (SELECT count(DISTINCT sps.line_station_id)::int FROM stop_pattern sp JOIN stop_pattern_stop sps ON sps.pattern_id = sp.id WHERE sp.service_id = t.id),
    'geometry', CASE WHEN EXISTS (SELECT 1 FROM mv_service_geometry g WHERE g.service_id = t.id AND NOT g.approximate) THEN 'osm'
                     WHEN EXISTS (SELECT 1 FROM mv_service_geometry g WHERE g.service_id = t.id) THEN 'approx' ELSE 'none' END)`,
  facility: `json_build_object(
    'kind', t.kind, 'functions', t.functions, 'region', (SELECT r.short_ko FROM ref_region r WHERE r.code = t.region_code),
    'address', ${ADDRESS_STATE('t')}, 'address_road', t.address_road, 'address_jibun', t.address_jibun,
    'coord', ${COORD_STATE('t', false)}, 'coord_source', t.coord_source, 'coord_basis', t.coord_basis,
    'lines', ${NAMES(`SELECT json_agg(json_build_object('id', l.id, 'name_ko', l.name_ko, 'role', fl.role) ORDER BY fl.role DESC, fl.ord, l.id)
                FROM facility_line fl JOIN line l ON l.id = fl.line_id AND l.deleted_at IS NULL WHERE fl.facility_id = t.id`)},
    'operators', ${NAMES(`SELECT json_agg(o.name_ko) FROM operator o WHERE o.id = t.operator_id`)},
    'osm', ${OSM_STATE('facility')}, 'osm_refs', ${OSM_REFS('facility')})`,
  plan_item: `json_build_object(
  'program', (SELECT json_build_object('id', pp.id, 'name_ko', pp.name_ko, 'short', pp.short, 'round', pp.round)
                FROM plan_program pp WHERE pp.id = t.program_id),
  'class', t.class, 'lineage', pi_l.lineage, 'section', t.section, 'content', t.content, 'title', t.title, 'line_name', t.line_name, 'timing', t.timing,
  'direction_no', t.direction_no, 'direction_name', (SELECT d.name FROM plan_program_direction d WHERE d.program_id = t.program_id AND d.no = t.direction_no),
  'length_km', t.length_km, 'cost_100m_krw', t.cost_100m_krw, 'locator', t.locator,
  'from', coalesce((SELECT json_agg(json_build_object('id', a.id, 'short', apg.short, 'section', coalesce(a.title, a.section))
                             ORDER BY apg.round DESC, a.id)
                      FROM v_plan_item_edge e JOIN plan_item a ON a.id = e.from_item_id JOIN plan_program apg ON apg.id = a.program_id
                     WHERE e.to_item_id = t.id), '[]'),
  'plans', coalesce((SELECT json_agg(json_build_object('id', q.id, 'name_ko', q.name_ko, 'part', ip.part) ORDER BY ip.ord, q.id)
                       FROM plan_item_plan ip JOIN plan q ON q.id = ip.plan_id AND q.deleted_at IS NULL WHERE ip.item_id = t.id), '[]'))`,
  plan: `json_build_object(
  'roles', coalesce((SELECT array_agg(DISTINCT pl.role ORDER BY pl.role) FROM plan_line pl WHERE pl.plan_id = t.id), '{}'),
  'lines', coalesce((SELECT json_agg(json_build_object('id', l.id, 'name_ko', l.name_ko, 'role', pl.role) ORDER BY pl.role, l.name_ko)
                       FROM plan_line pl JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL WHERE pl.plan_id = t.id), '[]'),
  'programs', coalesce((SELECT json_agg(json_build_object('id', pp.id, 'name_ko', pp.name_ko) ORDER BY x.seq, pp.id)
                          FROM (SELECT r.program_id, min(r.seq) AS seq FROM plan_ref r WHERE r.plan_id = t.id GROUP BY r.program_id) x
                          JOIN plan_program pp ON pp.id = x.program_id AND pp.deleted_at IS NULL), '[]'),
  'shape', (SELECT sh.quality FROM mv_plan_shape_quality sh WHERE sh.plan_id = t.id))`,
};

export async function listEntities(
  db: Queryable,
  type: EntityType,
  query: ListQuery = {},
): Promise<ListResult<ListItem>> {
  const spec = ENTITY_SPECS[type];
  const cols = tableColumns(await schemaInfo(db), spec.table);
  const scalars = scalarColumns(cols);
  const ex = exprsFor(type, cols);
  const limit = query.limit ?? LIST_DEFAULT_LIMIT;
  const offset = query.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > LIST_MAX_LIMIT)
    throw badQuery('limit', `limit 는 1~${LIST_MAX_LIMIT}`);
  if (!Number.isInteger(offset) || offset < 0) throw badQuery('offset', 'offset 는 0 이상');

  const p = new Params();
  const where: string[] = [];
  if (query.deleted_only) where.push('t.deleted_at IS NOT NULL');
  else if (!query.include_deleted) where.push('t.deleted_at IS NULL');

  const q = query.q?.trim();
  if (q) where.push(searchCond(type, ex, q, p));
  if (query.status) {
    if (type === 'plan') where.push(`vps.stage = ${p.add(query.status)}`);
    else if (ex.status === 'NULL::text') throw badQuery('status', `${type} 에는 상태가 없음`);
    else where.push(`${ex.status} = ${p.add(query.status)}`);
  }
  if (query.review_status) {
    if (!cols.has('review_status')) throw badQuery('review_status', `${type} 에는 검수 상태가 없음`);
    where.push(`t.review_status = ${p.add(query.review_status)}`);
  }
  if (query.region) where.push(regionCond(type, cols, query.region, p));
  if (query.area) where.push(areaCond(type, cols, query.area, p));
  if (query.line) where.push(lineCond(type, query.line, p));
  if (query.operator) where.push(operatorCond(type, cols, query.operator, p));
  if (type === 'plan_item') {
    if (query.program) where.push(`t.program_id = ANY(${p.add(programIds(query.program))})`);
    if (query.plan)
      where.push(
        `EXISTS (SELECT 1 FROM plan_item_plan ip WHERE ip.item_id = t.id AND ip.plan_id = ${p.add(query.plan)})`,
      );
    if (query.lineage) where.push(`coalesce(pi_l.lineage, 'first') = ${p.add(query.lineage)}`);
  } else if (query.plan || query.lineage) throw badQuery('plan', 'plan·lineage 필터는 반영 항목(plan_item)만');
  if (type !== 'plan_item' && (query.program || query.plan_role || query.shape)) {
    if (type !== 'plan') throw badQuery('program', 'program·plan_role·shape 필터는 계획(plan)만');
    if (query.program)
      where.push(
        `EXISTS (SELECT 1 FROM plan_ref r WHERE r.plan_id = t.id AND r.program_id = ANY(${p.add(programIds(query.program))}))`,
      );
    if (query.plan_role)
      where.push(`EXISTS (SELECT 1 FROM plan_line pl WHERE pl.plan_id = t.id AND pl.role = ${p.add(query.plan_role)})`);
    if (query.shape === 'none')
      where.push('NOT EXISTS (SELECT 1 FROM mv_plan_shape_quality sh WHERE sh.plan_id = t.id)');
    else if (query.shape)
      where.push(
        `EXISTS (SELECT 1 FROM mv_plan_shape_quality sh WHERE sh.plan_id = t.id AND sh.quality = ${p.add(query.shape)})`,
      );
  }
  if (query.coord) {
    const ok = ['exact', 'approx', 'borrowed', 'none'];
    if (!ok.includes(query.coord)) throw badQuery('coord', `coord 는 ${ok.join('·')}`);
    const expr =
      type === 'station'
        ? COORD_STATE('t_sp', false)
        : type === 'facility'
          ? COORD_STATE('t', false)
          : type === 'line_station'
            ? COORD_STATE('t', true)
            : null;
    if (!expr) throw badQuery('coord', `${type} 는 coord 필터를 지원하지 않음`);
    where.push(`(${expr}) = ${p.add(query.coord)}`);
  }
  if (query.address) {
    if (type !== 'station' && type !== 'facility' && type !== 'line_station')
      throw badQuery('address', `${type} 는 address 필터를 지원하지 않음`);
    const at = type === 'station' ? 't_sp' : type === 'line_station' ? 't_lp' : 't';
    if (query.address === 'partial') where.push(`(${ADDRESS_STATE(at)}) IN ('road', 'jibun')`);
    else where.push(`(${ADDRESS_STATE(at)}) = ${p.add(query.address)}`);
  }
  if (query.geometry) {
    if (type !== 'line' && type !== 'service') throw badQuery('geometry', `${type} 는 geometry 필터를 지원하지 않음`);
    // 노선은 info 전체를 만들지 않고 상태 식만 비교한다
    const expr = type === 'line' ? LINE_GEOMETRY_STATE : `(${LIST_INFO_SQL[type]})->>'geometry'`;
    where.push(`(${expr}) = ${p.add(query.geometry)}`);
  }
  if (query.osm) {
    if (!OSM_VIEW[type]) throw badQuery('osm', `${type} 는 osm 필터를 지원하지 않음`);
    const ok = ['matched', 'far', 'none'];
    if (!ok.includes(query.osm)) throw badQuery('osm', `osm 은 ${ok.join('·')}`);
    where.push(`${OSM_STATE(type)} = ${p.add(query.osm)}`);
  }
  if (query.updated_since) {
    const d = new Date(query.updated_since);
    if (Number.isNaN(d.getTime())) throw badQuery('updated_since', 'ISO 날짜·시각이 아님');
    where.push(`t.updated_at >= ${p.add(d.toISOString())}`);
  }
  for (const [k, v] of Object.entries(query.filters ?? {})) {
    if (!scalars.has(k)) throw badQuery(k, `알 수 없는 필터: ${k}`);
    where.push(`t."${k}"::text = ${p.add(v)}`);
  }

  // count 는 WHERE 매개변수만 쓴다(정렬·쪽 매개변수는 뒤에 붙는다)
  const whereValues = [...p.values];

  // 정렬
  let order: string;
  if (query.sort) {
    const desc = query.sort.startsWith('-');
    const field = desc ? query.sort.slice(1) : query.sort;
    let expr: string;
    if (field === 'name_ko' || field === 'label') expr = ex.label;
    else if (field === 'status') expr = ex.status;
    else if (field === 'stage' && type === 'plan') expr = 'vps.stage';
    else if (scalars.has(field)) expr = `t."${field}"`;
    else throw badQuery('sort', `정렬할 수 없는 필드: ${field}`);
    order = `${expr} ${desc ? 'DESC NULLS LAST' : 'ASC NULLS LAST'}, t.id`;
  } else if (q) {
    const qv = p.add(q);
    order = `(t.id = ${qv} OR ${ex.label} = ${qv}) DESC, similarity(${ex.label}, ${qv}) DESC, t.id`;
  } else if (type === 'plan_program') {
    // 상위 계획: 표시 순서(국가철도망 → 시·도 도시철도망 → 나머지, 2026-12-04)
    order = 't.ord, t.id';
  } else if (type === 'plan_item') {
    // 반영 항목: 상위 계획 표시 순서 → 문서 순서
    order = '(SELECT pp.ord FROM plan_program pp WHERE pp.id = t.program_id), t.program_id, t.ord, t.id';
  } else {
    order = 't.id';
  }

  const from = `FROM "${spec.table}" t ${ex.joins.join(' ')}`;
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ n: number }>(`SELECT count(*)::int AS n ${from} ${whereSql}`, whereValues);
  const lim = p.add(limit);
  const off = p.add(offset);
  const { rows } = await db.query<{
    id: string;
    name_ko: string | null;
    name_en: string | null;
    status: string | null;
    stage: string | null;
    review_status: string | null;
    version: number;
    updated_at: Date;
    deleted_at: Date | null;
    info: Record<string, unknown> | null;
  }>(
    `SELECT t.id, ${ex.label} AS name_ko, ${ex.labelEn} AS name_en, ${ex.status} AS status, ${ex.stage} AS stage,
            ${cols.has('review_status') ? 't.review_status' : 'NULL::text'} AS review_status,
            t.version, t.updated_at, t.deleted_at, ${(query.info !== false && LIST_INFO_SQL[type]) || 'NULL::json'} AS info
       ${from} ${whereSql} ORDER BY ${order} LIMIT ${lim} OFFSET ${off}`,
    p.values,
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      type,
      name_ko: r.name_ko,
      name_en: r.name_en,
      status: r.status,
      stage: r.stage,
      review_status: r.review_status,
      version: r.version,
      updated_at: new Date(r.updated_at).toISOString(),
      deleted_at: r.deleted_at ? new Date(r.deleted_at).toISOString() : null,
      ...(r.info ? { info: r.info } : {}),
    })),
    total: total.rows[0]?.n ?? 0,
    limit,
    offset,
  };
}

/** 휴지통: 삭제된 개체(영구 삭제된 묘비는 제외). type 이 없으면 모든 종류를 삭제 시각 역순으로 */
export async function listTrash(
  db: Queryable,
  opts: { type?: EntityType; limit?: number; offset?: number } = {},
): Promise<ListResult<ListItem>> {
  const limit = opts.limit ?? LIST_DEFAULT_LIMIT;
  const offset = opts.offset ?? 0;
  if (opts.type) return listEntities(db, opts.type, { deleted_only: true, sort: '-deleted_at', limit, offset });
  const all: ListItem[] = [];
  for (const type of Object.keys(ENTITY_SPECS) as EntityType[]) {
    let off = 0;
    for (;;) {
      const r = await listEntities(db, type, { deleted_only: true, limit: LIST_MAX_LIMIT, offset: off });
      all.push(...r.items);
      off += r.items.length;
      if (off >= r.total || r.items.length === 0) break;
    }
  }
  all.sort((a, b) => (b.deleted_at ?? '').localeCompare(a.deleted_at ?? '') || a.id.localeCompare(b.id));
  return { items: all.slice(offset, offset + limit), total: all.length, limit, offset };
}

// ---------------------------------------------------------------------------
// 참조 선택기
// ---------------------------------------------------------------------------

function sublabelExpr(type: EntityType): string {
  switch (type) {
    case 'station':
      return `concat_ws(' · ',
        (SELECT string_agg(DISTINCT l.name_ko, '·') FROM line_station x JOIN line l ON l.id = x.line_id AND l.deleted_at IS NULL
          WHERE x.station_id = t.id AND x.deleted_at IS NULL),
        (SELECT r.short_ko FROM ref_region r WHERE r.code = t.region_code))`;
    case 'line_station':
      return `concat_ws(' · ', (SELECT l.name_ko FROM line l WHERE l.id = t.line_id), t.station_code)`;
    case 'line':
      return `(SELECT string_agg(r.short_ko, '·' ORDER BY r.ord) FROM line_region lr JOIN ref_region r ON r.code = lr.region_code WHERE lr.line_id = t.id)`;
    case 'source':
      return `concat_ws(' · ', (SELECT g.name_ko FROM source_group g WHERE g.id = t.group_id), t.publisher)`;
    case 'source_group':
      return `t.issuer`;
    case 'plan':
      return `vps.stage`;
    case 'service':
      return `t.kind`;
    case 'glossary_term':
      return `t.section`;
    case 'train_number_range':
    case 'rolling_stock_range':
      return `(SELECT o.name_ko FROM operator o WHERE o.id = t.operator_id)`;
    default:
      return 'NULL::text';
  }
}

/** 참조 선택기: 활성 개체만. 결과는 id·라벨·보조 라벨(역: 노선들·시·도) */
export async function lookup(db: Queryable, type: EntityType, q: string, limit = 20): Promise<LookupItem[]> {
  const spec = ENTITY_SPECS[type];
  const cols = tableColumns(await schemaInfo(db), spec.table);
  const ex = exprsFor(type, cols);
  const p = new Params();
  const lim = Math.min(Math.max(1, Math.trunc(limit) || 20), 100);
  const where = ['t.deleted_at IS NULL'];
  const term = q.trim();
  let order = `${ex.label}, t.id`;
  if (term) {
    where.push(searchCond(type, ex, term, p));
    const qv = p.add(term);
    order = `(t.id = ${qv} OR ${ex.label} = ${qv}) DESC, similarity(${ex.label}, ${qv}) DESC, ${ex.label}, t.id`;
  }
  const { rows } = await db.query<{ id: string; label: string | null; sublabel: string | null; status: string | null }>(
    `SELECT t.id, ${ex.label} AS label, ${sublabelExpr(type)} AS sublabel, ${ex.status} AS status
       FROM "${spec.table}" t ${ex.joins.join(' ')}
      WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${p.add(lim)}`,
    p.values,
  );
  return rows.map((r) => {
    let sub = r.sublabel && r.sublabel.length ? r.sublabel : null;
    if (type === 'plan' && sub && isCode('planStage', sub)) sub = codeLabel('planStage', sub);
    if (type === 'service' && sub && isCode('serviceKind', sub)) sub = codeLabel('serviceKind', sub);
    return { id: r.id, label: r.label ?? r.id, sublabel: sub, deleted: false };
  });
}

/** 여러 id 의 종류·라벨(참조 목록 표시용). 영구 삭제된 묘비는 라벨 없이 id 로 */
export async function entityLabels(
  db: Queryable,
  ids: string[],
): Promise<Map<string, { type: EntityType; label: string; deleted: boolean }>> {
  const out = new Map<string, { type: EntityType; label: string; deleted: boolean }>();
  const uniq = [...new Set(ids)];
  if (!uniq.length) return out;
  const { rows } = await db.query<{ id: string; type: EntityType }>(`SELECT id, type FROM entity WHERE id = ANY ($1)`, [
    uniq,
  ]);
  const byType = new Map<EntityType, string[]>();
  for (const r of rows) {
    byType.set(r.type, [...(byType.get(r.type) ?? []), r.id]);
    out.set(r.id, { type: r.type, label: r.id, deleted: true });
  }
  for (const [type, list] of byType) {
    const spec = ENTITY_SPECS[type];
    const cols = tableColumns(await schemaInfo(db), spec.table);
    const ex = exprsFor(type, cols);
    const res = await db.query<{ id: string; label: string | null; deleted_at: Date | null }>(
      `SELECT t.id, ${ex.label} AS label, t.deleted_at FROM "${spec.table}" t ${ex.joins.join(' ')} WHERE t.id = ANY ($1)`,
      [list],
    );
    for (const r of res.rows) out.set(r.id, { type, label: r.label ?? r.id, deleted: r.deleted_at != null });
  }
  return out;
}
