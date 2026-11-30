/**
 * 관리 앱 [OSM 수집] → [OSM 객체](2026-11-30 사용자 지시 — "역·노선·시설별로 객체 목록과 세부 정보, 클릭하면 지도에서 어떻게 보이는지"):
 * osm 스키마에 받아 둔 OSM 객체를 분류별로 둘러본다. 읽기 전용 — 대응을 고치는 것은 각 개체의 [OSM] 탭·노선 OSM 대응에서 한다.
 * - 역: osm.feature 중 역 종류(station·halt·tram_stop·station_construction·station_proposed·station_disused)
 * - 시설: osm.feature 의 나머지(rail_area·yard·signal_box·other)
 * - 노선: osm.relation(route=train·subway·light_rail·tracks) — 구성 선로(way)·대응 노선(지정 relation 또는 선로 공유)
 * OSM(ODbL) 모양은 응답에서 표시용으로만 내보내고 자체 테이블에 쓰지 않는다(C-5).
 */
import type { Queryable } from './db';
import { DomainError } from './errors';
import type { FeatureCollection } from './map';

export const OSM_OBJECT_CATEGORIES = ['station', 'line', 'facility'] as const;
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

export interface OsmObjectsQuery {
  category: OsmObjectCategory;
  /** 이름(name·name:ko·name:en)·ref 태그·OSM id */
  q?: string | null;
  /** 객체 종류(역·시설 = osm.feature.kind, 노선 = route 태그) */
  kind?: string | null;
  /** matched = 자체 개체와 대응됨, unmatched = 대응 없음 */
  match?: 'matched' | 'unmatched' | null;
  limit?: number;
  offset?: number;
}

/** 대응한 자체 개체. source: 역·시설 = map_ref(지정)·auto_name(이름)·area(영역 안) 등, 노선 = relation(지정)·way(선로 공유) */
export interface OsmObjectMatch {
  type: 'station' | 'facility' | 'line';
  id: string;
  name_ko: string;
  source: string;
  distance_m: number | null;
  /** 노선: 이 relation 의 선로 중 그 노선에 배정된 수 */
  ways?: number | null;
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
  length_km?: number | null;
}

export interface OsmObjectsResult {
  items: OsmObjectItem[];
  total: number;
  limit: number;
  offset: number;
  /** 분류 안 종류별 건수(필터 선택지) */
  kinds: Record<string, number>;
}

export interface OsmObjectMember {
  way_id: number;
  role: string | null;
  name: string | null;
  is_construction: boolean;
  /** 이 선로가 배정된 자체 노선들 */
  line_ids: string[];
  length_km: number | null;
}

export interface OsmObjectDetail {
  category: OsmObjectCategory;
  item: OsmObjectItem;
  tags: Record<string, string>;
  /** 노선: 구성 선로(relation 순서) */
  members?: OsmObjectMember[];
  /**
   * 지도: role = osm_point·osm_area(역·시설 객체) · osm_way·osm_way_construction(노선 구성 선로)
   * · entity(대응한 자체 역 그룹·시설의 자체 좌표 — OSM 아님). OSM 모양은 ODbL
   */
  geojson: FeatureCollection;
}

const FEATURE_KIND_COND = (category: OsmObjectCategory) =>
  category === 'station' ? 'f.kind = ANY ($1::text[])' : 'NOT (f.kind = ANY ($1::text[]))';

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
    FROM (SELECT v.osm_type, v.osm_id, 'station' AS type, s.id, s.name_ko, v.source, v.distance_m
            FROM osm.v_station_feature v JOIN station s ON s.id = v.station_id AND s.deleted_at IS NULL
          UNION ALL
          SELECT v.osm_type, v.osm_id, 'facility', x.id, x.name_ko, v.source, v.distance_m
            FROM osm.v_facility_feature v JOIN facility x ON x.id = v.facility_id AND x.deleted_at IS NULL) x
   GROUP BY x.osm_type, x.osm_id)`;

/** relation ↔ 자체 노선: 지정(line_osm_map.relation_ids) 또는 선로 공유(osm.v_line_way) */
const RELATION_MATCHES_CTE = `lm AS (
  SELECT y.relation_id,
         json_agg(json_build_object('type', 'line', 'id', l.id, 'name_ko', l.name_ko, 'source', y.source,
                                    'distance_m', NULL, 'ways', y.ways) ORDER BY y.source DESC, y.ways DESC NULLS LAST, l.name_ko) AS matches
    FROM (SELECT x.relation_id, x.line_id,
                 CASE WHEN bool_or(x.designated) THEN 'relation' ELSE 'way' END AS source, max(x.ways)::int AS ways
            FROM (SELECT rid AS relation_id, mm.line_id, true AS designated, NULL::bigint AS ways
                    FROM line_osm_map mm, unnest(mm.relation_ids) rid
                  UNION ALL
                  SELECT rm.relation_id, lw.line_id, false, count(DISTINCT rm.way_id)
                    FROM osm.relation_member rm JOIN osm.v_line_way lw ON lw.way_id = rm.way_id
                   GROUP BY rm.relation_id, lw.line_id) x
           GROUP BY x.relation_id, x.line_id) y
    JOIN line l ON l.id = y.line_id AND l.deleted_at IS NULL
   GROUP BY y.relation_id)`;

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
  length_km?: number | null;
  total?: number;
}

function toItem(r: Row): OsmObjectItem {
  const t = r.tags ?? {};
  const name = t.name ?? t['name:ko'] ?? null;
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
  if (r.osm_type === 'r' && r.ways !== undefined && r.has_area === undefined) {
    item.ways = r.ways ?? 0;
    item.ways_construction = r.ways_construction ?? 0;
    item.length_km = r.length_km ?? null;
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
    const params = [like, idTerm, q.kind || null, q.match || null, limit, offset];
    const { rows } = await db.query<Row>(
      `WITH ${RELATION_MATCHES_CTE},
       mem AS (
         SELECT rm.relation_id, count(DISTINCT w.id)::int AS ways,
                count(DISTINCT w.id) FILTER (WHERE w.is_construction)::int AS ways_construction,
                round((sum(ST_Length(w.geom::geography)) / 1000)::numeric, 1)::float8 AS length_km
           FROM osm.relation_member rm JOIN osm.way w ON w.id = rm.way_id GROUP BY rm.relation_id)
       SELECT 'r' AS osm_type, r.id::text AS osm_id, coalesce(r.tags->>'route', r.tags->>'type', 'relation') AS kind, r.tags,
              lm.matches, NULL::float8 AS lng, NULL::float8 AS lat,
              coalesce(mem.ways, 0) AS ways, coalesce(mem.ways_construction, 0) AS ways_construction, mem.length_km,
              count(*) OVER ()::int AS total
         FROM osm.relation r
         LEFT JOIN lm ON lm.relation_id = r.id
         LEFT JOIN mem ON mem.relation_id = r.id
        WHERE ($1::text IS NULL OR r.tags->>'name' ILIKE $1 OR r.tags->>'name:ko' ILIKE $1 OR r.tags->>'name:en' ILIKE $1
               OR r.tags->>'ref' ILIKE $1 OR r.id::text = $2)
          AND ($3::text IS NULL OR coalesce(r.tags->>'route', r.tags->>'type', 'relation') = $3)
          AND ($4::text IS NULL OR ($4 = 'matched') = (lm.matches IS NOT NULL))
        ORDER BY coalesce(r.tags->>'name:ko', r.tags->>'name') NULLS LAST, r.id
        LIMIT $5 OFFSET $6`,
      params,
    );
    const k = await db.query<{ kind: string; n: number }>(
      `SELECT coalesce(tags->>'route', tags->>'type', 'relation') AS kind, count(*)::int AS n FROM osm.relation GROUP BY 1`,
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
      `WITH ${RELATION_MATCHES_CTE}
       SELECT 'r' AS osm_type, r.id::text AS osm_id, coalesce(r.tags->>'route', r.tags->>'type', 'relation') AS kind, r.tags,
              lm.matches, NULL::float8 AS lng, NULL::float8 AS lat,
              (SELECT count(DISTINCT rm.way_id)::int FROM osm.relation_member rm WHERE rm.relation_id = r.id) AS ways,
              (SELECT count(DISTINCT rm.way_id)::int FROM osm.relation_member rm JOIN osm.way w ON w.id = rm.way_id
                WHERE rm.relation_id = r.id AND w.is_construction) AS ways_construction,
              (SELECT round((sum(ST_Length(w.geom::geography)) / 1000)::numeric, 1)::float8
                 FROM (SELECT DISTINCT rm.way_id FROM osm.relation_member rm WHERE rm.relation_id = r.id) d
                 JOIN osm.way w ON w.id = d.way_id) AS length_km
         FROM osm.relation r LEFT JOIN lm ON lm.relation_id = r.id
        WHERE r.id = $1::bigint`,
      [osmId],
    );
    const row = rows[0];
    if (!row) throw new DomainError('not_found', `OSM relation ${ref} 가 없음`);
    const mem = await db.query<{
      way_id: string;
      role: string | null;
      name: string | null;
      is_construction: boolean;
      line_ids: string[] | null;
      length_km: number | null;
      geometry: unknown;
    }>(
      `WITH rm AS (SELECT * FROM osm.relation_member WHERE relation_id = $1::bigint),
       lw AS MATERIALIZED (   -- 배정 뷰는 한 번만(선로마다 다시 계산하면 수 초)
         SELECT lw.way_id, array_agg(DISTINCT lw.line_id ORDER BY lw.line_id) AS line_ids
           FROM osm.v_line_way lw JOIN line l ON l.id = lw.line_id AND l.deleted_at IS NULL
          GROUP BY lw.way_id)
       SELECT w.id::text AS way_id, rm.role, w.tags->>'name' AS name, w.is_construction, lw.line_ids,
              round((ST_Length(w.geom::geography) / 1000)::numeric, 2)::float8 AS length_km,
              ST_AsGeoJSON(w.geom, 6)::json AS geometry
         FROM rm JOIN osm.way w ON w.id = rm.way_id LEFT JOIN lw ON lw.way_id = w.id
        ORDER BY rm.seq`,
      [osmId],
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
        line_ids: w.line_ids ?? [],
        length_km: w.length_km,
      });
      if (seen.has(w.way_id)) continue;
      seen.add(w.way_id);
      features.push({
        type: 'Feature',
        geometry: w.geometry,
        properties: {
          role: w.is_construction ? 'osm_way_construction' : 'osm_way',
          way_id: Number(w.way_id),
          name: w.name,
          line_ids: w.line_ids ?? [],
        },
      });
    }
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
  const st = item.matches.filter((x) => x.type === 'station').map((x) => x.id);
  const fa = item.matches.filter((x) => x.type === 'facility').map((x) => x.id);
  if (st.length || fa.length) {
    const own = await db.query<{ type: string; id: string; name_ko: string; geometry: unknown }>(
      `SELECT 'station' AS type, s.id, s.name_ko, ST_AsGeoJSON(s.geom, 6)::json AS geometry
         FROM station s WHERE s.id = ANY ($1::text[]) AND s.geom IS NOT NULL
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

const ODBL = '© OpenStreetMap contributors (ODbL)';
