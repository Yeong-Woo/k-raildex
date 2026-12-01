/**
 * 관리 앱 [OSM 수집] → [OSM 객체](2026-11-30 사용자 지시 — "역·노선·시설별로 객체 목록과 세부 정보, 클릭하면 지도에서 어떻게 보이는지"):
 * osm 스키마에 받아 둔 OSM 객체를 분류별로 둘러본다. 읽기 전용 — 대응을 고치는 것은 각 개체의 [OSM] 탭·노선 OSM 대응에서 한다.
 * - 역: osm.feature 중 역 종류(station·halt·tram_stop·station_construction·station_proposed·station_disused)
 * - 시설: osm.feature 의 나머지(rail_area·yard·signal_box·other)
 * - 노선: osm.relation(route=train·subway·light_rail·tracks) — 구성 선로(way)·연결된 노선·계획 사업(지정 relation 또는 선로 공유)
 * - 계획 선로: OSM 계획 선로(railway=proposed, osm.is_proposed_way — 대부분 relation 밖)를 이름별로 묶은 것 —
 *   연결된 노선(osm.v_line_way · 계획 선로는 착공 전 노선의 osm.v_line_proposed_way: 지정 relation·선로 이름·선로 id·노선 이름 자동, LG-5)
 * OSM(ODbL) 모양은 응답에서 표시용으로만 내보내고 자체 테이블에 쓰지 않는다(C-5).
 */
import type { Queryable } from './db';
import { DomainError } from './errors';
import type { FeatureCollection } from './map';

/**
 * feature = 역·시설(2026-11-30 사용자 지시 — 신호소·신호장도 우리 분류로는 역이라 OSM 역·시설 객체를 한 분류로 보고 역 그룹·시설 어느 쪽으로도 잇는다).
 * station·facility 는 옛 주소·API 호환으로 남긴다(같은 객체를 종류로 나눠 본다)
 */
export const OSM_OBJECT_CATEGORIES = ['feature', 'station', 'line', 'way', 'proposed', 'facility'] as const;
export type OsmObjectCategory = (typeof OSM_OBJECT_CATEGORIES)[number];

/** 역 그룹 대응(osm.v_station_feature_calc)이 보는 역 종류와 같다 */
export const OSM_STATION_KINDS = [
  'station',
  'halt',
  'tram_stop',
  'station_construction',
  'station_proposed',
  'station_disused',
] as const;

export const OSM_OBJECTS_MAX_LIMIT = 200;

/** 노선(relation) 대표 상태: 운영 선로가 하나라도 있으면 operating, 없으면 공사 중 → 계획 → 폐선 순. none = 구성 선로 없음 */
export type OsmRelationState = 'operating' | 'construction' | 'proposed' | 'disused' | 'none';
export const OSM_RELATION_STATE_FILTERS = ['operating', 'construction', 'proposed', 'disused'] as const;
export type OsmRelationStateFilter = (typeof OSM_RELATION_STATE_FILTERS)[number];

export interface OsmObjectsQuery {
  category: OsmObjectCategory;
  /** 이름(name·name:ko·name:en)·ref 태그·OSM id */
  q?: string | null;
  /** 객체 종류(역·시설 = osm.feature.kind, 노선 = route 태그, 계획 선로 = proposed:railway 태그) */
  kind?: string | null;
  /** matched = 자체 개체와 대응됨, unmatched = 대응 없음 */
  match?: 'matched' | 'unmatched' | null;
  /**
   * 노선만: OSM 구성 선로 상태. operating = 운영 선로가 있음 · construction = 공사 중 선로가 있음(일부 구간 포함) ·
   * proposed = 계획(proposed) 선로가 있음 · disused = 폐선 선로뿐
   */
  state?: OsmRelationStateFilter | null;
  limit?: number;
  offset?: number;
}

/**
 * 연결된 자체 개체. source(연결 방식)는 type 마다:
 * - station·facility: map_ref(개체 [OSM] 탭에서 지정)·auto_name(이름 자동)·auto_area(시설 — 영역 안 자동)
 * - line: relation(노선 OSM 대응에 relation 지정)·way(구성 선로가 그 노선에 배정됨)
 * - plan: relation(계획 OSM 대응에 relation 지정)·way(구성 선로가 그 계획 선형에 쓰임) ·
 *   계획 선로 분류에서는 osm.v_line_proposed_way 의 map_relation·map_name·map_way·auto_name
 */
export interface OsmObjectMatch {
  /** 0072: 역 그룹 대신 정거장(line_station) */
  type: 'line_station' | 'facility' | 'line' | 'plan';
  id: string;
  name_ko: string;
  source: string;
  distance_m: number | null;
  /** 노선·계획: 이 OSM 객체의 선로 중 그 개체에 쓰인 수 */
  ways?: number | null;
  /** 노선 = 상태(status), 계획 = 현재 단계(v_plan_stage), 역 그룹·시설 = 없음 */
  status?: string | null;
}

export interface OsmObjectItem {
  /** n123·w123·r123 */
  ref: string;
  osm_type: 'n' | 'w' | 'r';
  osm_id: number;
  kind: string;
  name: string | null;
  /** name 과 다를 때의 한국어·영어 이름 */
  name_ko: string | null;
  name_en: string | null;
  /** OSM ref 태그(노선 번호·역 번호) */
  ref_tag: string | null;
  operator: string | null;
  matches: OsmObjectMatch[];
  /** 역·시설: 대표점 [lng, lat](목록 지도의 맥락 점) · 노선: null */
  point: [number, number] | null;
  /** 역·시설: 영역(다각형) 있음 */
  has_area?: boolean;
  /** 노선: 구성 선로 수·공사 중 선로 수·길이(km) */
  ways?: number;
  ways_construction?: number;
  /** 노선: 계획(proposed)·폐선 선로 수와 대표 상태 */
  ways_proposed?: number;
  ways_old?: number;
  state?: OsmRelationState;
  length_km?: number | null;
  /** 선로 묶음: relation 에 들지 않은 선로 수(relation 없이 way 몇 개로 된 노선 찾기) */
  ways_free?: number;
}

export interface OsmObjectsResult {
  items: OsmObjectItem[];
  total: number;
  limit: number;
  offset: number;
  /** 분류 안 종류별 건수(필터 선택지) */
  kinds: Record<string, number>;
  /** 노선만: 상태 필터별 건수(construction·proposed 는 일부 구간 포함이라 합이 전체보다 클 수 있다) */
  states?: Record<OsmRelationStateFilter, number>;
}

export interface OsmObjectMember {
  way_id: number;
  role: string | null;
  name: string | null;
  is_construction: boolean;
  /** 선로 상태: active 운영 · construction 공사 중 · proposed 계획 · old 폐선(disused·abandoned 등) */
  state: 'active' | 'construction' | 'proposed' | 'old';
  /** 이 선로가 배정된 자체 노선들 */
  line_ids: string[];
  /** 이 선로를 쓰는 노선을 신설·연장하는 계획 사업들 */
  plan_ids: string[];
  length_km: number | null;
}

export interface OsmObjectDetail {
  category: OsmObjectCategory;
  item: OsmObjectItem;
  tags: Record<string, string>;
  /** 노선: 구성 선로(relation 순서) · 계획 선로: 묶음의 선로(id 순) */
  members?: OsmObjectMember[];
  /**
   * 지도: role = osm_point·osm_area(역·시설 객체) · osm_way·osm_way_construction·osm_way_proposed·osm_way_old(노선 구성 선로)
   * · entity(대응한 자체 역 그룹·시설의 자체 좌표 — OSM 아님). OSM 모양은 ODbL
   */
  geojson: FeatureCollection;
}

const FEATURE_KIND_COND = (category: OsmObjectCategory) =>
  category === 'feature'
    ? '($1::text[] IS NOT NULL)'
    : category === 'station'
      ? 'f.kind = ANY ($1::text[])'
      : 'NOT (f.kind = ANY ($1::text[]))';
/** 정거장 쪽 OSM 객체 종류(0072): 역 종류 + 신호소 + 승강장·정차 위치·역 묶음·역사 건물 */
const OSM_STOP_KINDS = [
  ...OSM_STATION_KINDS,
  'signal_box',
  'platform',
  'stop_position',
  'stop_area',
  'station_building',
];
/** 역·시설 객체를 기본으로 이을 우리 개체: 정거장 쪽 객체(신호소 — 우리 분류로는 신호장·신호소 = 정거장) → 정거장(0072), 그 밖 → 시설 */
export const osmFeatureDefaultTarget = (kind: string): 'line_station' | 'facility' =>
  OSM_STOP_KINDS.includes(kind) ? 'line_station' : 'facility';

function badQuery(message: string): DomainError {
  return new DomainError('validation', message, { violations: [{ rule: 'query', path: 'query', message }] });
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** 역·시설 객체 ↔ 자체 개체 대응(전체 한 번 계산 — 행마다 뷰를 다시 계산하지 않는다, 0062 참고) */
const FEATURE_MATCHES_CTE = `m AS (
  SELECT x.osm_type, x.osm_id,
         json_agg(json_build_object('type', x.type, 'id', x.id, 'name_ko', x.name_ko, 'source', x.source, 'distance_m', x.distance_m)
                  ORDER BY x.distance_m NULLS LAST, x.id) AS matches
    -- 0072: 정거장 대응(노선별) — 이름은 "표시 이름 · 노선"
    FROM (SELECT v.osm_type, v.osm_id, 'line_station' AS type, v.line_station_id AS id,
                 d.display_name || ' · ' || l.name_ko AS name_ko, v.source, v.distance_m
            FROM osm.v_line_station_feature v
            JOIN v_line_station_display d ON d.line_station_id = v.line_station_id
            JOIN line_station x ON x.id = v.line_station_id
            JOIN line l ON l.id = x.line_id AND l.deleted_at IS NULL
          UNION ALL
          SELECT v.osm_type, v.osm_id, 'facility', x.id, x.name_ko, v.source, v.distance_m
            FROM osm.v_facility_feature v JOIN facility x ON x.id = v.facility_id AND x.deleted_at IS NULL) x
   GROUP BY x.osm_type, x.osm_id)`;

/**
 * 연결 묶음(키·종류·id·지정 여부·선로 수) → 이름·상태를 붙여 키별 JSON 배열로. 삭제된 개체는 뺀다.
 * src: (k, type, id, source, designated, ways) 를 내는 SELECT
 */
const LINKS_AGG = (cte: string, src: string) => `${cte} AS (
  SELECT g.k,
         json_agg(json_build_object('type', g.type, 'id', g.id, 'name_ko', coalesce(l.name_ko, p.name_ko), 'source', g.source,
                                    'distance_m', NULL, 'ways', g.ways, 'status', coalesce(l.status, ps.stage))
                  ORDER BY g.type, g.designated DESC, g.ways DESC NULLS LAST, coalesce(l.name_ko, p.name_ko)) AS matches
    FROM (SELECT x.k, x.type, x.id, bool_or(x.designated) AS designated,
                 CASE WHEN count(DISTINCT x.source) = 1 THEN min(x.source)
                      WHEN bool_or(x.designated) THEN min(x.source) FILTER (WHERE x.designated) ELSE min(x.source) END AS source,
                 max(x.ways)::int AS ways
            FROM (${src}) x GROUP BY x.k, x.type, x.id) g
    LEFT JOIN line l ON g.type = 'line' AND l.id = g.id AND l.deleted_at IS NULL
    LEFT JOIN plan p ON g.type = 'plan' AND p.id = g.id AND p.deleted_at IS NULL
    LEFT JOIN v_plan_stage ps ON ps.plan_id = p.id
   WHERE l.id IS NOT NULL OR p.id IS NOT NULL
   GROUP BY g.k)`;

/** relation ↔ 노선: 지정(line_osm_map 의 relation_ids) 또는 선로 공유(osm.v_line_way · 착공 전 노선의 계획 선로 osm.v_line_proposed_way, LG-5) */
const RELATION_MATCHES_CTE = LINKS_AGG(
  'lm',
  `SELECT rid AS k, 'line' AS type, mm.line_id AS id, 'relation' AS source, true AS designated, NULL::bigint AS ways
     FROM line_osm_map mm, unnest(mm.relation_ids) rid
   UNION ALL
   SELECT rm.relation_id, 'line', lw.line_id, 'way', false, count(DISTINCT rm.way_id)
     FROM osm.relation_member rm JOIN osm.v_line_way lw ON lw.way_id = rm.way_id GROUP BY rm.relation_id, lw.line_id
   UNION ALL
   SELECT rm.relation_id, 'line', pv.line_id, 'way', false, count(DISTINCT rm.way_id)
     FROM osm.relation_member rm JOIN osm.v_line_proposed_way pv ON pv.way_id = rm.way_id GROUP BY rm.relation_id, pv.line_id`,
);

/**
 * 계획 선로 묶음: OSM 계획 선로(osm.is_proposed_way)를 이름(name:ko → name)별로 묶는다. 이름 없는 선로는 하나씩.
 * 묶음 id = 가장 작은 way id(w…). kind = proposed:railway·proposed 태그(rail·subway·light_rail·tram…)
 */
const PROPOSED_CTE = `pw AS (
  SELECT w.id, w.tags, w.geom, coalesce(w.tags->>'name:ko', w.tags->>'name') AS gname,
         coalesce(w.tags->>'name:ko', w.tags->>'name', 'w' || w.id::text) AS gkey
    FROM osm.way w WHERE osm.is_proposed_way(w.tags)
), pg AS (
  SELECT pw.gkey, min(pw.id) AS gid, array_agg(pw.id ORDER BY pw.id) AS way_ids, count(*)::int AS ways,
         round((sum(ST_Length(pw.geom::geography)) / 1000)::numeric, 1)::float8 AS length_km,
         (array_agg(pw.tags ORDER BY pw.id))[1] AS tags,
         ST_X(ST_Centroid(ST_Collect(pw.geom))) AS lng, ST_Y(ST_Centroid(ST_Collect(pw.geom))) AS lat
    FROM pw GROUP BY pw.gkey
), ${LINKS_AGG(
  'pm',
  `SELECT pw.gkey AS k, 'line' AS type, pv.line_id AS id, pv.source, pv.source <> 'auto_name' AS designated,
          count(DISTINCT pv.way_id) AS ways
     FROM osm.v_line_proposed_way pv JOIN pw ON pw.id = pv.way_id GROUP BY pw.gkey, pv.line_id, pv.source
   UNION ALL
   SELECT pw.gkey, 'line', lw.line_id, 'way', false, count(DISTINCT lw.way_id)
     FROM osm.v_line_way lw JOIN pw ON pw.id = lw.way_id GROUP BY pw.gkey, lw.line_id`,
)}`;
const PROPOSED_KIND = `coalesce(pg.tags->>'proposed:railway', pg.tags->>'proposed', 'rail')`;
const PROPOSED_SELECT = `SELECT 'w' AS osm_type, pg.gid::text AS osm_id, ${PROPOSED_KIND} AS kind,
       pg.tags, pg.gkey AS gname, pm.matches, pg.lng, pg.lat, pg.ways, 0 AS ways_construction, pg.ways AS ways_proposed, 0 AS ways_old,
       pg.length_km, 'proposed' AS state, pg.way_ids::text[] AS way_ids`;

/**
 * 선로 묶음(2026-11-30 사용자 지시 — relation 없이 way 몇 개로 된 노선을 찾고 잇기): 이름 있는 OSM 선로(계획 선로 제외)를
 * 이름(name:ko → name)별로 묶는다. 묶음 id = 가장 작은 way id(w…). 이름 없는 선로(측선 등)는 너무 많아 뺀다(노선 relation·지도에서).
 * kind = 선로 종류(construction:railway → construction → railway 태그). ways_free = relation 에 들지 않은 선로 수.
 * 연결 = 그 선로가 배정된 노선(osm.v_line_way): 노선 OSM 대응의 way_ids 에 있으면 map_way, way_names 이면 map_name, 그 밖 way
 */
const WAY_GROUP_CTE = `rw AS MATERIALIZED (SELECT DISTINCT way_id FROM osm.relation_member),
tw AS MATERIALIZED (
  SELECT w.id, w.tags, w.geom, w.is_construction, osm.is_old_way(w.tags) AS old, (rw.way_id IS NOT NULL) AS in_rel,
         coalesce(w.tags->>'name:ko', w.tags->>'name') AS gkey
    FROM osm.way w LEFT JOIN rw ON rw.way_id = w.id
   WHERE NOT osm.is_proposed_way(w.tags) AND coalesce(w.tags->>'name:ko', w.tags->>'name') IS NOT NULL
), tg AS (
  SELECT tw.gkey, min(tw.id) AS gid, array_agg(tw.id ORDER BY tw.id) AS way_ids, count(*)::int AS ways,
         count(*) FILTER (WHERE tw.is_construction)::int AS ways_construction,
         count(*) FILTER (WHERE tw.old)::int AS ways_old,
         count(*) FILTER (WHERE NOT tw.is_construction AND NOT tw.old)::int AS ways_active,
         count(*) FILTER (WHERE NOT tw.in_rel)::int AS ways_free,
         round((sum(ST_Length(tw.geom::geography)) / 1000)::numeric, 1)::float8 AS length_km,
         (array_agg(tw.tags ORDER BY tw.id))[1] AS tags,
         ST_X(ST_Centroid(ST_Collect(tw.geom))) AS lng, ST_Y(ST_Centroid(ST_Collect(tw.geom))) AS lat
    FROM tw GROUP BY tw.gkey
), lwx AS MATERIALIZED (
  SELECT lw.line_id, lw.way_id FROM osm.v_line_way lw WHERE lw.way_id IN (SELECT id FROM tw)
), ${LINKS_AGG(
  'tm',
  `SELECT tw.gkey AS k, 'line' AS type, lwx.line_id AS id,
          CASE WHEN lwx.way_id = ANY (m.way_ids) THEN 'map_way' WHEN tw.gkey = ANY (m.way_names) THEN 'map_name' ELSE 'way' END AS source,
          (lwx.way_id = ANY (m.way_ids) OR tw.gkey = ANY (m.way_names)) AS designated, count(DISTINCT lwx.way_id) AS ways
     FROM lwx JOIN tw ON tw.id = lwx.way_id LEFT JOIN line_osm_map m ON m.line_id = lwx.line_id
    GROUP BY tw.gkey, lwx.line_id, 4, 5`,
)}`;
const WAY_KIND = `coalesce(tg.tags->>'construction:railway', tg.tags->>'construction', tg.tags->>'railway', 'rail')`;
const WAY_STATE = `CASE WHEN tg.ways_active > 0 THEN 'operating' WHEN tg.ways_construction > 0 THEN 'construction'
  WHEN tg.ways_old > 0 THEN 'disused' ELSE 'none' END`;
const WAY_SELECT = `SELECT 'w' AS osm_type, tg.gid::text AS osm_id, ${WAY_KIND} AS kind,
       tg.tags, tg.gkey AS gname, tm.matches, tg.lng, tg.lat, tg.ways, tg.ways_construction, 0 AS ways_proposed, tg.ways_old,
       tg.length_km, ${WAY_STATE} AS state, tg.way_ids::text[] AS way_ids, tg.ways_free`;

/** relation 구성 선로 집계(상태별 선로 수·길이). 상태는 osm.way.is_construction·osm.is_proposed_way·osm.is_old_way */
const RELATION_MEMBERS_CTE = `mem AS (
  SELECT rm.relation_id, count(DISTINCT w.id)::int AS ways,
         count(DISTINCT w.id) FILTER (WHERE w.is_construction)::int AS ways_construction,
         count(DISTINCT w.id) FILTER (WHERE osm.is_proposed_way(w.tags))::int AS ways_proposed,
         count(DISTINCT w.id) FILTER (WHERE osm.is_old_way(w.tags))::int AS ways_old,
         count(DISTINCT w.id) FILTER (WHERE NOT w.is_construction AND NOT osm.is_proposed_way(w.tags)
                                        AND NOT osm.is_old_way(w.tags))::int AS ways_active,
         round((sum(ST_Length(w.geom::geography)) / 1000)::numeric, 1)::float8 AS length_km
    FROM (SELECT DISTINCT relation_id, way_id FROM osm.relation_member) rm JOIN osm.way w ON w.id = rm.way_id
   GROUP BY rm.relation_id)`;
const RELATION_STATE = `CASE WHEN coalesce(mem.ways_active, 0) > 0 THEN 'operating' WHEN mem.ways_construction > 0 THEN 'construction'
  WHEN mem.ways_proposed > 0 THEN 'proposed' WHEN mem.ways_old > 0 THEN 'disused' ELSE 'none' END`;
const RELATION_COLS = `coalesce(mem.ways, 0) AS ways, coalesce(mem.ways_construction, 0) AS ways_construction,
  coalesce(mem.ways_proposed, 0) AS ways_proposed, coalesce(mem.ways_old, 0) AS ways_old, mem.length_km,
  ${RELATION_STATE} AS state`;

interface Row {
  osm_type: 'n' | 'w' | 'r';
  osm_id: string;
  kind: string;
  tags: Record<string, string>;
  matches: OsmObjectMatch[] | null;
  lng: number | null;
  lat: number | null;
  has_area?: boolean;
  ways?: number;
  ways_construction?: number;
  ways_proposed?: number;
  ways_old?: number;
  state?: OsmRelationState;
  length_km?: number | null;
  /** 계획 선로·선로 묶음: 묶음 이름(name:ko → name, 이름 없으면 w…)·선로 id */
  gname?: string;
  ways_free?: number;
  way_ids?: string[];
  total?: number;
}

function toItem(r: Row): OsmObjectItem {
  const t = r.tags ?? {};
  const name = r.gname && !/^w\d+$/.test(r.gname) ? r.gname : r.gname ? null : (t.name ?? t['name:ko'] ?? null);
  const item: OsmObjectItem = {
    ref: `${r.osm_type}${r.osm_id}`,
    osm_type: r.osm_type,
    osm_id: Number(r.osm_id),
    kind: r.kind,
    name,
    name_ko: t['name:ko'] && t['name:ko'] !== name ? t['name:ko'] : null,
    name_en: t['name:en'] ?? null,
    ref_tag: t.ref ?? null,
    operator: t.operator ?? null,
    matches: r.matches ?? [],
    point: r.lng != null && r.lat != null ? [r.lng, r.lat] : null,
  };
  if (r.state !== undefined) {
    item.ways = r.ways ?? 0;
    item.ways_construction = r.ways_construction ?? 0;
    item.ways_proposed = r.ways_proposed ?? 0;
    item.ways_old = r.ways_old ?? 0;
    item.state = r.state ?? 'none';
    item.length_km = r.length_km ?? null;
    if (r.ways_free !== undefined) item.ways_free = r.ways_free;
  } else if (r.has_area !== undefined) {
    item.has_area = r.has_area;
  }
  return item;
}

/** 분류별 OSM 객체 목록(이름순) */
export async function osmObjects(db: Queryable, q: OsmObjectsQuery): Promise<OsmObjectsResult> {
  if (!(OSM_OBJECT_CATEGORIES as readonly string[]).includes(q.category))
    throw badQuery(`category 는 ${OSM_OBJECT_CATEGORIES.join('·')}`);
  if (q.match && q.match !== 'matched' && q.match !== 'unmatched') throw badQuery('match 는 matched·unmatched');
  const limit = q.limit ?? 100;
  const offset = q.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > OSM_OBJECTS_MAX_LIMIT)
    throw badQuery(`limit 는 1~${OSM_OBJECTS_MAX_LIMIT}`);
  if (!Number.isInteger(offset) || offset < 0) throw badQuery('offset 는 0 이상');
  const term = q.q?.trim() || null;
  const like = term ? `%${escapeLike(term)}%` : null;
  // 숫자만이면 OSM id, n/w/r + 숫자면 ref
  const idTerm = term && /^[nwr]?\d+$/i.test(term) ? term.replace(/^[nwr]/i, '') : null;
  const kinds = [...OSM_STATION_KINDS];

  if (q.category === 'line') {
    if (q.state && !(OSM_RELATION_STATE_FILTERS as readonly string[]).includes(q.state))
      throw badQuery(`state 는 ${OSM_RELATION_STATE_FILTERS.join('·')}`);
    const params = [like, idTerm, q.kind || null, q.match || null, limit, offset, q.state || null];
    const { rows } = await db.query<Row>(
      `WITH ${RELATION_MATCHES_CTE}, ${RELATION_MEMBERS_CTE}
       SELECT 'r' AS osm_type, r.id::text AS osm_id, coalesce(r.tags->>'route', r.tags->>'type', 'relation') AS kind, r.tags,
              lm.matches, NULL::float8 AS lng, NULL::float8 AS lat, ${RELATION_COLS},
              count(*) OVER ()::int AS total
         FROM osm.relation r
         LEFT JOIN lm ON lm.k = r.id
         LEFT JOIN mem ON mem.relation_id = r.id
        WHERE ($1::text IS NULL OR r.tags->>'name' ILIKE $1 OR r.tags->>'name:ko' ILIKE $1 OR r.tags->>'name:en' ILIKE $1
               OR r.tags->>'ref' ILIKE $1 OR r.id::text = $2)
          AND ($3::text IS NULL OR coalesce(r.tags->>'route', r.tags->>'type', 'relation') = $3)
          AND ($4::text IS NULL OR ($4 = 'matched') = (lm.matches IS NOT NULL))
          AND ($7::text IS NULL
               OR ($7 IN ('operating', 'disused') AND ${RELATION_STATE} = $7)
               OR ($7 = 'construction' AND mem.ways_construction > 0)
               OR ($7 = 'proposed' AND mem.ways_proposed > 0))
        ORDER BY coalesce(r.tags->>'name:ko', r.tags->>'name') NULLS LAST, r.id
        LIMIT $5 OFFSET $6`,
      params,
    );
    const k = await db.query<{ kind: string; n: number }>(
      `SELECT coalesce(tags->>'route', tags->>'type', 'relation') AS kind, count(*)::int AS n FROM osm.relation GROUP BY 1`,
    );
    const st = await db.query<Record<OsmRelationStateFilter, number>>(
      `WITH ${RELATION_MEMBERS_CTE}
       SELECT count(*) FILTER (WHERE ${RELATION_STATE} = 'operating')::int AS operating,
              count(*) FILTER (WHERE mem.ways_construction > 0)::int AS construction,
              count(*) FILTER (WHERE mem.ways_proposed > 0)::int AS proposed,
              count(*) FILTER (WHERE ${RELATION_STATE} = 'disused')::int AS disused
         FROM osm.relation r LEFT JOIN mem ON mem.relation_id = r.id`,
    );
    return { ...result(rows, limit, offset, k.rows), states: st.rows[0]! };
  }

  if (q.category === 'way') {
    if (q.state && !['operating', 'construction', 'disused'].includes(q.state))
      throw badQuery('선로 묶음 state 는 operating·construction·disused');
    const params = [like, idTerm, q.kind || null, q.match || null, limit, offset, q.state || null];
    const { rows } = await db.query<Row>(
      `WITH ${WAY_GROUP_CTE}
       ${WAY_SELECT}, count(*) OVER ()::int AS total
         FROM tg LEFT JOIN tm ON tm.k = tg.gkey
        WHERE ($1::text IS NULL OR tg.gkey ILIKE $1 OR tg.tags->>'name' ILIKE $1 OR tg.tags->>'name:en' ILIKE $1
               OR tg.tags->>'ref' ILIKE $1 OR $2::text = ANY (tg.way_ids::text[]))
          AND ($3::text IS NULL OR ${WAY_KIND} = $3)
          AND ($4::text IS NULL OR ($4 = 'matched') = (tm.matches IS NOT NULL))
          AND ($7::text IS NULL OR ($7 = 'construction' AND tg.ways_construction > 0)
               OR ($7 <> 'construction' AND ${WAY_STATE} = $7))
        ORDER BY tg.gkey, tg.gid
        LIMIT $5 OFFSET $6`,
      params,
    );
    const k = await db.query<{ kind: string; n: number }>(
      `WITH ${WAY_GROUP_CTE} SELECT ${WAY_KIND} AS kind, count(*)::int AS n FROM tg GROUP BY 1`,
    );
    const st = await db.query<Record<OsmRelationStateFilter, number>>(
      `WITH ${WAY_GROUP_CTE}
       SELECT count(*) FILTER (WHERE ${WAY_STATE} = 'operating')::int AS operating,
              count(*) FILTER (WHERE tg.ways_construction > 0)::int AS construction,
              0 AS proposed,
              count(*) FILTER (WHERE ${WAY_STATE} = 'disused')::int AS disused
         FROM tg`,
    );
    return { ...result(rows, limit, offset, k.rows), states: st.rows[0]! };
  }

  if (q.category === 'proposed') {
    const params = [like, idTerm, q.kind || null, q.match || null, limit, offset];
    const { rows } = await db.query<Row>(
      `WITH ${PROPOSED_CTE}
       ${PROPOSED_SELECT}, count(*) OVER ()::int AS total
         FROM pg LEFT JOIN pm ON pm.k = pg.gkey
        WHERE ($1::text IS NULL OR pg.gkey ILIKE $1 OR pg.tags->>'name' ILIKE $1 OR pg.tags->>'name:en' ILIKE $1
               OR pg.tags->>'ref' ILIKE $1 OR $2::text = ANY (pg.way_ids::text[]))
          AND ($3::text IS NULL OR ${PROPOSED_KIND} = $3)
          AND ($4::text IS NULL OR ($4 = 'matched') = (pm.matches IS NOT NULL))
        ORDER BY (pg.gkey ~ '^w[0-9]+$'), pg.gkey, pg.gid
        LIMIT $5 OFFSET $6`,
      params,
    );
    const k = await db.query<{ kind: string; n: number }>(
      `WITH ${PROPOSED_CTE} SELECT ${PROPOSED_KIND} AS kind, count(*)::int AS n FROM pg GROUP BY 1`,
    );
    return result(rows, limit, offset, k.rows);
  }

  const params = [kinds, like, idTerm, q.kind || null, q.match || null, limit, offset];
  const { rows } = await db.query<Row>(
    `WITH ${FEATURE_MATCHES_CTE}
     SELECT f.osm_type, f.osm_id::text AS osm_id, f.kind, f.tags, m.matches,
            ST_X(f.geom) AS lng, ST_Y(f.geom) AS lat, f.area IS NOT NULL AS has_area,
            count(*) OVER ()::int AS total
       FROM osm.feature f
       LEFT JOIN m ON m.osm_type = f.osm_type AND m.osm_id = f.osm_id
      WHERE ${FEATURE_KIND_COND(q.category)}
        AND ($2::text IS NULL OR f.tags->>'name' ILIKE $2 OR f.tags->>'name:ko' ILIKE $2 OR f.tags->>'name:en' ILIKE $2
             OR f.tags->>'old_name' ILIKE $2 OR f.tags->>'ref' ILIKE $2 OR f.osm_id::text = $3)
        AND ($4::text IS NULL OR f.kind = $4)
        AND ($5::text IS NULL OR ($5 = 'matched') = (m.matches IS NOT NULL))
      ORDER BY coalesce(f.tags->>'name:ko', f.tags->>'name') NULLS LAST, f.osm_type, f.osm_id
      LIMIT $6 OFFSET $7`,
    params,
  );
  const k = await db.query<{ kind: string; n: number }>(
    `SELECT f.kind, count(*)::int AS n FROM osm.feature f WHERE ${FEATURE_KIND_COND(q.category)} GROUP BY 1`,
    [kinds],
  );
  return result(rows, limit, offset, k.rows);
}

function result(rows: Row[], limit: number, offset: number, kinds: { kind: string; n: number }[]): OsmObjectsResult {
  return {
    items: rows.map(toItem),
    total: rows[0]?.total ?? 0,
    limit,
    offset,
    kinds: Object.fromEntries(kinds.sort((a, b) => b.n - a.n).map((k) => [k.kind, k.n])),
  };
}

/** OSM 객체 하나의 세부 정보(태그·대응·노선 구성 선로) + 지도 GeoJSON */
export async function osmObject(db: Queryable, category: OsmObjectCategory, ref: string): Promise<OsmObjectDetail> {
  if (!(OSM_OBJECT_CATEGORIES as readonly string[]).includes(category))
    throw badQuery(`category 는 ${OSM_OBJECT_CATEGORIES.join('·')}`);
  const m = /^([nwr])(\d{1,19})$/.exec(ref);
  if (!m) throw badQuery(`OSM ref 형식은 n123·w123·r123: ${ref}`);
  const osmType = m[1] as 'n' | 'w' | 'r';
  const osmId = m[2]!;

  if (category === 'line') {
    if (osmType !== 'r') throw new DomainError('not_found', `노선 OSM 객체는 relation(r…)만: ${ref}`);
    const { rows } = await db.query<Row>(
      `WITH ${RELATION_MATCHES_CTE}, ${RELATION_MEMBERS_CTE}
       SELECT 'r' AS osm_type, r.id::text AS osm_id, coalesce(r.tags->>'route', r.tags->>'type', 'relation') AS kind, r.tags,
              lm.matches, NULL::float8 AS lng, NULL::float8 AS lat, ${RELATION_COLS}
         FROM osm.relation r LEFT JOIN lm ON lm.k = r.id LEFT JOIN mem ON mem.relation_id = r.id
        WHERE r.id = $1::bigint`,
      [osmId],
    );
    const row = rows[0];
    if (!row) throw new DomainError('not_found', `OSM relation ${ref} 가 없음`);
    const { members, features } = await wayMembers(
      db,
      `SELECT way_id, role, seq FROM osm.relation_member WHERE relation_id = $1::bigint`,
      [osmId],
    );
    return {
      category,
      item: toItem(row),
      tags: row.tags ?? {},
      members,
      geojson: { type: 'FeatureCollection', features, attribution: ODBL },
    };
  }

  if (category === 'way') {
    if (osmType !== 'w') throw new DomainError('not_found', `선로 묶음은 way(w…)만: ${ref}`);
    const { rows } = await db.query<Row>(
      `WITH ${WAY_GROUP_CTE}
       ${WAY_SELECT}
         FROM tg LEFT JOIN tm ON tm.k = tg.gkey
        WHERE tg.gkey = (SELECT gkey FROM tw WHERE id = $1::bigint)`,
      [osmId],
    );
    const row = rows[0];
    if (!row) throw new DomainError('not_found', `OSM 선로 묶음 ${ref} 가 없음(이름 없는 선로·계획 선로는 묶지 않음)`);
    const { members, features } = await wayMembers(
      db,
      `SELECT id AS way_id, NULL::text AS role, ord::int AS seq FROM unnest($1::bigint[]) WITH ORDINALITY AS u(id, ord)`,
      [row.way_ids ?? []],
    );
    return {
      category,
      item: toItem(row),
      tags: row.tags ?? {},
      members,
      geojson: { type: 'FeatureCollection', features, attribution: ODBL },
    };
  }

  if (category === 'proposed') {
    if (osmType !== 'w') throw new DomainError('not_found', `계획 선로는 way(w…)만: ${ref}`);
    const { rows } = await db.query<Row>(
      `WITH ${PROPOSED_CTE}
       ${PROPOSED_SELECT}
         FROM pg LEFT JOIN pm ON pm.k = pg.gkey
        WHERE pg.gkey = (SELECT gkey FROM pw WHERE id = $1::bigint)`,
      [osmId],
    );
    const row = rows[0];
    if (!row) throw new DomainError('not_found', `OSM 계획 선로 ${ref} 가 없음`);
    const { members, features } = await wayMembers(
      db,
      `SELECT id AS way_id, NULL::text AS role, ord::int AS seq FROM unnest($1::bigint[]) WITH ORDINALITY AS u(id, ord)`,
      [row.way_ids ?? []],
    );
    return {
      category,
      item: toItem(row),
      tags: row.tags ?? {},
      members,
      geojson: { type: 'FeatureCollection', features, attribution: ODBL },
    };
  }

  const { rows } = await db.query<Row & { geometry: unknown; area: unknown }>(
    `WITH ${FEATURE_MATCHES_CTE}
     SELECT f.osm_type, f.osm_id::text AS osm_id, f.kind, f.tags, m.matches,
            ST_X(f.geom) AS lng, ST_Y(f.geom) AS lat, f.area IS NOT NULL AS has_area,
            ST_AsGeoJSON(f.geom, 6)::json AS geometry,
            CASE WHEN f.area IS NULL THEN NULL ELSE ST_AsGeoJSON(f.area, 6)::json END AS area
       FROM osm.feature f LEFT JOIN m ON m.osm_type = f.osm_type AND m.osm_id = f.osm_id
      WHERE f.osm_type = $1 AND f.osm_id = $2::bigint`,
    [osmType, osmId],
  );
  const row = rows[0];
  if (!row) throw new DomainError('not_found', `OSM 객체 ${ref} 가 없음`);
  const item = toItem(row);
  const features: FeatureCollection['features'] = [];
  if (row.area) features.push({ type: 'Feature', geometry: row.area, properties: { role: 'osm_area', ref } });
  features.push({
    type: 'Feature',
    geometry: row.geometry,
    properties: { role: 'osm_point', ref, name: item.name, kind: item.kind },
  });
  // 대응한 자체 개체의 자체 좌표(비교용 — OSM 좌표가 아님)
  const st = item.matches.filter((x) => x.type === 'line_station').map((x) => x.id);
  const fa = item.matches.filter((x) => x.type === 'facility').map((x) => x.id);
  if (st.length || fa.length) {
    const own = await db.query<{ type: string; id: string; name_ko: string; geometry: unknown }>(
      `SELECT 'line_station' AS type, p.line_station_id AS id, d.display_name AS name_ko, ST_AsGeoJSON(p.geom, 6)::json AS geometry
         FROM v_line_station_point p JOIN v_line_station_display d ON d.line_station_id = p.line_station_id
        WHERE p.line_station_id = ANY ($1::text[]) AND p.geom IS NOT NULL
       UNION ALL
       SELECT 'facility', x.id, x.name_ko, ST_AsGeoJSON(x.geom, 6)::json
         FROM facility x WHERE x.id = ANY ($2::text[]) AND x.geom IS NOT NULL`,
      [st, fa],
    );
    for (const o of own.rows)
      features.push({
        type: 'Feature',
        geometry: o.geometry,
        properties: { role: 'entity', entity_type: o.type, id: o.id, name: o.name_ko },
      });
  }
  return {
    category,
    item,
    tags: row.tags ?? {},
    geojson: { type: 'FeatureCollection', features, attribution: ODBL },
  };
}

/**
 * 선로 목록(memberSql = way_id·role·seq 를 내는 SELECT) → 구성 선로 표 + 지도 GeoJSON.
 * 선로별 배정 노선(osm.v_line_way · 계획 선로는 착공 전 노선 osm.v_line_proposed_way)과 그 노선을 신설·연장하는 계획 사업은
 * 한 번씩만 계산한다(선로마다 다시 계산하면 수 초)
 */
async function wayMembers(
  db: Queryable,
  memberSql: string,
  params: unknown[],
): Promise<{ members: OsmObjectMember[]; features: FeatureCollection['features'] }> {
  const mem = await db.query<{
    way_id: string;
    role: string | null;
    name: string | null;
    is_construction: boolean;
    state: OsmObjectMember['state'];
    line_ids: string[] | null;
    plan_ids: string[] | null;
    length_km: number | null;
    geometry: unknown;
  }>(
    `WITH rm AS (${memberSql}),
     wl AS MATERIALIZED (
       SELECT lw.way_id, lw.line_id FROM osm.v_line_way lw WHERE lw.way_id IN (SELECT way_id FROM rm)
       UNION
       SELECT pv.way_id, pv.line_id FROM osm.v_line_proposed_way pv WHERE pv.way_id IN (SELECT way_id FROM rm)),
     lw AS MATERIALIZED (
       SELECT wl.way_id, array_agg(DISTINCT wl.line_id ORDER BY wl.line_id) AS line_ids
         FROM wl JOIN line l ON l.id = wl.line_id AND l.deleted_at IS NULL GROUP BY wl.way_id),
     pv AS MATERIALIZED (
       SELECT wl.way_id, array_agg(DISTINCT pl.plan_id ORDER BY pl.plan_id) AS plan_ids
         FROM wl JOIN plan_line pl ON pl.line_id = wl.line_id AND pl.role IN ('new', 'extends')
         JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
        GROUP BY wl.way_id)
     SELECT w.id::text AS way_id, rm.role, coalesce(w.tags->>'name:ko', w.tags->>'name') AS name, w.is_construction,
            lw.line_ids, pv.plan_ids,
            CASE WHEN w.is_construction THEN 'construction' WHEN osm.is_proposed_way(w.tags) THEN 'proposed'
                 WHEN osm.is_old_way(w.tags) THEN 'old' ELSE 'active' END AS state,
            round((ST_Length(w.geom::geography) / 1000)::numeric, 2)::float8 AS length_km,
            ST_AsGeoJSON(w.geom, 6)::json AS geometry
       FROM rm JOIN osm.way w ON w.id = rm.way_id
       LEFT JOIN lw ON lw.way_id = w.id LEFT JOIN pv ON pv.way_id = w.id
      ORDER BY rm.seq`,
    params,
  );
  const seen = new Set<string>();
  const members: OsmObjectMember[] = [];
  const features: FeatureCollection['features'] = [];
  for (const w of mem.rows) {
    members.push({
      way_id: Number(w.way_id),
      role: w.role || null,
      name: w.name,
      is_construction: w.is_construction,
      state: w.state,
      line_ids: w.line_ids ?? [],
      plan_ids: w.plan_ids ?? [],
      length_km: w.length_km,
    });
    if (seen.has(w.way_id)) continue;
    seen.add(w.way_id);
    features.push({
      type: 'Feature',
      geometry: w.geometry,
      properties: {
        role: WAY_ROLE[w.state],
        way_id: Number(w.way_id),
        name: w.name,
        line_ids: w.line_ids ?? [],
        plan_ids: w.plan_ids ?? [],
      },
    });
  }
  return { members, features };
}

const ODBL = '© OpenStreetMap contributors (ODbL)';
const WAY_ROLE: Record<OsmObjectMember['state'], string> = {
  active: 'osm_way',
  construction: 'osm_way_construction',
  proposed: 'osm_way_proposed',
  old: 'osm_way_old',
};

// ---------------------------------------------------------------------------
// 연결 후보(2026-11-30 사용자 지시 — OSM 객체 쪽에서 우리 개체와 잇기). 쓰기는 관리 앱이 개체 PATCH { osm_map } 로 한다
// (도메인 적용기·변경 이력). 여기는 추천만: 역·시설 = 객체 둘레(5km) 이름 같은 것 먼저 → 가까운 순,
// 노선·계획 사업 = 이름 유사도(pg_trgm, 별칭 포함) 순. q 가 있으면 이름 검색(역·시설은 거리순).
// ---------------------------------------------------------------------------

export type OsmLinkTargetType = 'line_station' | 'facility' | 'line' | 'plan';

export interface OsmLinkCandidate {
  type: OsmLinkTargetType;
  id: string;
  name_ko: string;
  /** 정거장: 노선·시·도 · 시설: 종류·시·도 · 노선: 상태 · 계획: 현재 단계 */
  sublabel: string | null;
  status: string | null;
  /** 역·시설: OSM 객체와의 거리(m), 좌표 없으면 null */
  distance_m: number | null;
  /** 역·시설: 이름이 같음(정규화) · 노선·계획: 이름 유사도 0~1 */
  name_match: boolean;
  score: number | null;
  /** 이미 이 OSM 객체와 연결됨 */
  linked: boolean;
}

/** 분류별 연결할 수 있는 우리 개체 종류(첫째가 기본) */
export const OSM_LINK_TARGETS: Record<OsmObjectCategory, OsmLinkTargetType[]> = {
  // 역·시설: 정거장·시설 어느 쪽으로도(기본은 객체 종류로 — osmFeatureDefaultTarget). 0072: 역 그룹 → 정거장
  feature: ['line_station', 'facility'],
  station: ['line_station'],
  facility: ['facility'],
  line: ['line'],
  // 선로 묶음: 노선 OSM 대응의 way_ids 에(relation 없이 way 몇 개로 된 노선)
  way: ['line'],
  // LG-5: 계획 선로는 착공 전 노선(계획·계획안)의 OSM 대응에
  proposed: ['line'],
};

const CANDIDATE_RADIUS_M = 5000;

export async function osmLinkCandidates(
  db: Queryable,
  category: OsmObjectCategory,
  ref: string,
  opts: { type?: OsmLinkTargetType | null; q?: string | null; limit?: number } = {},
): Promise<{ items: OsmLinkCandidate[] }> {
  const detail = await osmObject(db, category, ref);
  const type =
    opts.type ?? (category === 'feature' ? osmFeatureDefaultTarget(detail.item.kind) : OSM_LINK_TARGETS[category][0]!);
  if (!OSM_LINK_TARGETS[category].includes(type))
    throw badQuery(`${category} 는 ${OSM_LINK_TARGETS[category].join('·')} 와만 연결`);
  const limit = Math.min(Math.max(1, opts.limit ?? 10), 30);
  const term = opts.q?.trim() || null;
  // 띄어쓰기를 무시하고 찾는다(2026-11-30 — OSM 이름 "가천 차량기지"·우리 이름 "가천차량기지"처럼 띄어쓰기가 달라 못 찾던 것)
  const like = term ? `%${escapeLike(term.replace(/\s+/g, ''))}%` : null;
  const linked = new Set(detail.item.matches.filter((m) => m.type === type).map((m) => m.id));
  const name = detail.item.name ?? detail.tags['name:ko'] ?? detail.tags.name ?? '';

  type R = Omit<OsmLinkCandidate, 'linked' | 'type'>;
  let rows: R[];
  if (type === 'line_station') {
    // 0072: 정거장 — 위치(자기·빌린 좌표)로 거리, 이름은 표시 이름(역 그룹 이름·정거장 이름·별칭으로 찾음), 부제 = 노선·시·도
    const [lng, lat] = detail.item.point ?? [null, null];
    ({ rows } = await db.query<R>(
      `WITH o AS (SELECT ST_SetSRID(ST_MakePoint($1::float8, $2::float8), 4326) AS geom)
       SELECT x.id, d.display_name AS name_ko,
              concat_ws(' · ', l.name_ko, (SELECT r.short_ko FROM ref_region r WHERE r.code = s.region_code)) AS sublabel,
              x.status,
              CASE WHEN p.geom IS NULL OR $1::float8 IS NULL THEN NULL
                   ELSE round(ST_Distance(p.geom::geography, o.geom::geography))::int END AS distance_m,
              coalesce(osm.norm_station_name(d.name_ko) = osm.norm_station_name($3), false) AS name_match, NULL::float8 AS score
         FROM line_station x CROSS JOIN o
         JOIN station s ON s.id = x.station_id AND s.deleted_at IS NULL
         JOIN line l ON l.id = x.line_id AND l.deleted_at IS NULL
         JOIN v_line_station_display d ON d.line_station_id = x.id
         LEFT JOIN v_line_station_point p ON p.line_station_id = x.id
        WHERE x.deleted_at IS NULL
          AND (CASE WHEN $4::text IS NULL
                    THEN p.geom IS NOT NULL AND $1::float8 IS NOT NULL
                         AND ST_DWithin(p.geom::geography, o.geom::geography, ${CANDIDATE_RADIUS_M})
                    ELSE regexp_replace(d.name_ko, '\\s', '', 'g') ILIKE $4 OR regexp_replace(d.display_name, '\\s', '', 'g') ILIKE $4
                         OR x.id ILIKE $4 OR s.id ILIKE $4
                         OR EXISTS (SELECT 1 FROM entity_name n WHERE n.entity_id IN (s.id, x.id)
                                                                   AND regexp_replace(n.name, '\\s', '', 'g') ILIKE $4) END)
        ORDER BY name_match DESC, distance_m NULLS LAST, d.name_ko, l.name_ko, x.id
        LIMIT $5`,
      [lng, lat, name, like, limit],
    ));
  } else if (type === 'facility') {
    const [lng, lat] = detail.item.point ?? [null, null];
    const t = 'facility';
    const norm = 'osm.norm_name';
    const sub = `concat_ws(' · ', t.kind, (SELECT r.short_ko FROM ref_region r WHERE r.code = t.region_code))`;
    ({ rows } = await db.query<R>(
      `WITH o AS (SELECT ST_SetSRID(ST_MakePoint($1::float8, $2::float8), 4326) AS geom)
       SELECT t.id, t.name_ko, ${sub} AS sublabel, t.status,
              CASE WHEN t.geom IS NULL OR $1::float8 IS NULL THEN NULL
                   ELSE round(ST_Distance(t.geom::geography, o.geom::geography))::int END AS distance_m,
              coalesce(${norm}(t.name_ko) = ${norm}($3), false) AS name_match, NULL::float8 AS score
         FROM ${t} t CROSS JOIN o
        WHERE t.deleted_at IS NULL
          AND (CASE WHEN $4::text IS NULL
                    THEN t.geom IS NOT NULL AND $1::float8 IS NOT NULL
                         AND ST_DWithin(t.geom::geography, o.geom::geography, ${CANDIDATE_RADIUS_M})
                    ELSE regexp_replace(t.name_ko, '\\s', '', 'g') ILIKE $4 OR t.id ILIKE $4
                         OR EXISTS (SELECT 1 FROM entity_name n WHERE n.entity_id = t.id AND regexp_replace(n.name, '\\s', '', 'g') ILIKE $4) END)
        ORDER BY name_match DESC, distance_m NULLS LAST, t.name_ko, t.id
        LIMIT $5`,
      [lng, lat, name, like, limit],
    ));
  } else {
    const isLine = type === 'line';
    const t = isLine ? 'line' : 'plan';
    // 계획 선로는 착공 전 노선(상태 비움·공사 중)을 먼저
    const preFirst =
      isLine && category === 'proposed' ? `(t.status IS NULL OR t.status = 'under_construction') DESC, ` : '';
    ({ rows } = await db.query<R>(
      `SELECT t.id, concat_ws(' · ', t.name_ko, ${isLine ? 't.alternative_name' : 'NULL'}) AS name_ko,
              ${isLine ? 'coalesce(t.status, vs.status)' : 'st.stage'} AS sublabel, ${isLine ? 'coalesce(t.status, vs.status)' : 'st.stage'} AS status,
              NULL::int AS distance_m,
              greatest(similarity(t.name_ko, $1),
                       coalesce((SELECT max(similarity(n.name, $1)) FROM entity_name n WHERE n.entity_id = t.id), 0))::float8 AS score,
              false AS name_match
         FROM ${t} t ${isLine ? 'LEFT JOIN v_line_status vs ON vs.line_id = t.id' : 'LEFT JOIN v_plan_stage st ON st.plan_id = t.id'}
        WHERE t.deleted_at IS NULL
          AND ($2::text IS NULL OR regexp_replace(t.name_ko, '\\s', '', 'g') ILIKE $2 OR t.id ILIKE $2
               OR EXISTS (SELECT 1 FROM entity_name n WHERE n.entity_id = t.id AND regexp_replace(n.name, '\\s', '', 'g') ILIKE $2))
        ORDER BY ${preFirst}score DESC, t.name_ko, t.id
        LIMIT $3`,
      [name, like, limit],
    ));
    for (const r of rows) {
      r.score = r.score == null ? null : Math.round(r.score * 100) / 100;
      r.name_match = (r.score ?? 0) >= 0.99;
    }
  }
  return { items: rows.map((r) => ({ ...r, type, sublabel: r.sublabel || null, linked: linked.has(r.id) })) };
}
