/**
 * 지도 GeoJSON(docs/spec/03-data-model.md 6-1절, docs/spec/06-public-web.md 3절). 관리 앱 미리 보기와 공개 API 가 같이 쓴다.
 * - 시점별(미래) 지도: map_at_lines·map_at_stations(y, stage_min, include_undated). y = NULL 이면 "모든 예정 반영"(at=future)
 * - 현재 지도: mv_map_station·mv_map_line(물리화 뷰, worker 가 refresh_derived 로 갱신)
 * OSM 에서 온 선형(odbl)은 ODbL 표기 대상이다.
 */
import { codes, type Code } from '@k-raildex/contracts';
import type { Queryable } from './db';
import { DomainError } from './errors';

export const OSM_ATTRIBUTION = '© OpenStreetMap contributors, ODbL';

export interface Feature {
  type: 'Feature';
  id?: string;
  geometry: unknown;
  properties: Record<string, unknown>;
}

export interface FeatureCollection {
  type: 'FeatureCollection';
  features: Feature[];
  [extra: string]: unknown;
}

export interface MapAtQuery {
  /** 연도, null = 모든 예정(future) */
  year: number | null;
  stage_min: Code<'planStage'>;
  include_undated: boolean;
}

/** at 쿼리: 없으면 올해, 'future' 면 null, 그 밖은 연도(1900~2100) */
export function parseMapAt(raw: string | undefined, now = new Date()): number | null {
  if (raw === undefined || raw === '' || raw === 'now' || raw === 'current') return now.getFullYear();
  if (raw === 'future') return null;
  if (/^\d{4}$/.test(raw)) {
    const y = Number(raw);
    if (y >= 1900 && y <= 2100) return y;
  }
  throw new DomainError('validation', `at 값 오류: ${raw}`, {
    violations: [{ rule: 'schema', path: 'at', message: '연도(YYYY) 또는 future' }],
  });
}

export function parseStageMin(raw: string | undefined): Code<'planStage'> {
  const v = raw === undefined || raw === '' ? 'basic_plan' : raw;
  if (!(codes.planStage.values as readonly string[]).includes(v))
    throw new DomainError('validation', `stage_min 값 오류: ${v}`, {
      violations: [{ rule: 'schema', path: 'stage_min', message: codes.planStage.values.join('|') }],
    });
  return v as Code<'planStage'>;
}

function collect(rows: { id: string; geometry: unknown; properties: Record<string, unknown> }[]): Feature[] {
  return rows.map((r) => ({ type: 'Feature', id: r.id, geometry: r.geometry, properties: r.properties }));
}

export async function mapAtLines(db: Queryable, q: MapAtQuery): Promise<FeatureCollection> {
  const { rows } = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT m.feature_id AS id, ST_AsGeoJSON(m.geom, 6)::json AS geometry,
            json_build_object('feature_id', m.feature_id, 'line_id', m.line_id, 'plan_id', m.plan_id, 'name_ko', m.name_ko,
              'status', m.status, 'stage', m.stage, 'line_style', m.line_style, 'color', m.color, 'color_basis', m.color_basis,
              'quality', m.quality, 'odbl', m.odbl, 'delayed', m.delayed,
              'target_value', m.target_value, 'target_precision', m.target_precision, 'passenger', m.passenger,
              -- 연결된 계획(ML-3 #plan= 강조 · ML-8 패널 요약)
              'plan_ids', coalesce(to_json(lp.plan_ids), '[]'::json), 'plans', coalesce(lp.plans, '[]'::json)) AS properties
       FROM map_at_lines($1::int, $2, $3) m
       LEFT JOIN v_line_plan_summary lp ON lp.line_id = m.line_id
      ORDER BY m.plan_id NULLS FIRST, m.feature_id`,
    [q.year, q.stage_min, q.include_undated],
  );
  const features = collect(rows);
  return {
    type: 'FeatureCollection',
    at: q.year ?? 'future',
    stage_min: q.stage_min,
    include_undated: q.include_undated,
    ...(features.some((f) => f.properties.odbl) ? { attribution: OSM_ATTRIBUTION } : {}),
    features,
  };
}

export async function mapAtStations(db: Queryable, q: MapAtQuery): Promise<FeatureCollection> {
  const { rows } = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT m.station_id AS id, ST_AsGeoJSON(m.geom, 6)::json AS geometry,
            json_build_object('station_id', m.station_id, 'name_ko', m.name_ko, 'status', m.status, 'future', m.future,
              'plan_ids', m.plan_ids, 'approximate', m.approximate, 'snapped', m.snapped) AS properties
       FROM map_at_stations($1::int, $2, $3) m ORDER BY m.station_id`,
    [q.year, q.stage_min, q.include_undated],
  );
  const features = collect(rows);
  return {
    type: 'FeatureCollection',
    at: q.year ?? 'future',
    stage_min: q.stage_min,
    include_undated: q.include_undated,
    ...(features.some((f) => f.properties.snapped) ? { attribution: OSM_ATTRIBUTION } : {}),
    features,
  };
}

export async function currentMapStations(db: Queryable): Promise<FeatureCollection> {
  const { rows } = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT m.station_id AS id, ST_AsGeoJSON(m.geom, 6)::json AS geometry,
            json_build_object('station_id', m.station_id, 'name_ko', m.name_ko, 'status', m.status,
              'coord_basis', m.coord_basis, 'snapped', m.snapped, 'line_ids', m.line_ids, 'kind', m.kind, 'stop_class', m.stop_class,
              -- 선형에 스냅한 역은 자체 좌표도 준다(편집 도구가 OSM 유래 좌표를 저장하지 않도록, C-6)
              'own_coord', CASE WHEN m.snapped THEN json_build_array(round(ST_X(s.geom::geometry)::numeric, 6), round(ST_Y(s.geom::geometry)::numeric, 6)) END,
              -- 0072: 좌표를 고칠 정거장(역 그룹 대표 정거장)
              'line_station_id', s.line_station_id
            ) AS properties
       FROM (SELECT station_id, name_ko, status, coord_basis, snapped, line_ids, geom, 'station'::text AS kind, 'station'::text AS stop_class
               FROM mv_map_station
             UNION ALL
             -- 여객역 아닌 역 그룹(신호장·신호소·조차장·화물역, 폐지 포함 — 0046)
             SELECT station_id, name_ko, status, coord_basis, snapped, line_ids, geom, kind, stop_class FROM v_map_stop_point) m
       LEFT JOIN v_station_point s ON s.station_id = m.station_id ORDER BY m.station_id`,
  );
  return { type: 'FeatureCollection', features: collect(rows) };
}

/**
 * 관리 앱 공용 지도: OSM 선형이 없는 노선의 자체 선형(2026-11-29 사용자 지시 — 동탄도시철도처럼 계획·건설 중인데 OSM 에 없는 노선).
 * LG(0066): 노선 표시 선형(v_line_shape) 중 OSM 선형이 아닌 것(공식·도면 추출·OSM 계획 선로·개략). 상태는 가리지 않는다.
 */
export async function planOnlyMapLines(db: Queryable): Promise<FeatureCollection> {
  const { rows } = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT l.id, ST_AsGeoJSON(sh.geom, 6)::json AS geometry,
            json_build_object('line_id', l.id, 'name_ko', l.name_ko, 'status', coalesce(l.status, vs.status), 'color', l.color,
              'shape_plan_id', (SELECT pl.plan_id FROM plan_line pl JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
                                 WHERE pl.line_id = l.id AND pl.role IN ('new', 'extends') ORDER BY pl.plan_id LIMIT 1),
              'quality', sh.quality, 'plan_shape', true) AS properties
       FROM line l
       JOIN v_line_shape sh ON sh.line_id = l.id AND sh.geom IS NOT NULL
       LEFT JOIN v_line_status vs ON vs.line_id = l.id
      WHERE l.deleted_at IS NULL AND sh.quality NOT IN ('osm', 'osm_construction')
        AND NOT EXISTS (SELECT 1 FROM osm.v_line_geometry g WHERE g.line_id = l.id)
      ORDER BY l.id`,
  );
  return { type: 'FeatureCollection', features: collect(rows) };
}

export async function currentMapLines(db: Queryable): Promise<FeatureCollection> {
  const { rows } = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT m.line_id || CASE WHEN m.is_construction THEN ':construction' ELSE '' END AS id,
            ST_AsGeoJSON(m.geom, 6)::json AS geometry,
            json_build_object('line_id', m.line_id, 'name_ko', m.name_ko, 'status', m.status, 'rail_class', m.rail_class,
              'color', m.color, 'is_construction', m.is_construction) AS properties
       FROM mv_map_line m ORDER BY m.line_id, m.is_construction`,
  );
  return { type: 'FeatureCollection', attribution: OSM_ATTRIBUTION, features: collect(rows) };
}

/** 연도 슬라이더: 개통 예정 연도별 계획 수 + 목표 미정 수(map_at_plans(NULL, stage_min, true)) */
export async function mapTimeline(
  db: Queryable,
  stageMin: Code<'planStage'>,
): Promise<{ stage_min: string; years: { year: number; count: number }[]; undated: number }> {
  const { rows } = await db.query<{ year: number | null; n: number }>(
    `SELECT CASE WHEN undated THEN NULL ELSE extract(year FROM target_from)::int END AS year, count(*)::int AS n
       FROM map_at_plans(NULL, $1, true) GROUP BY 1 ORDER BY 1 NULLS LAST`,
    [stageMin],
  );
  return {
    stage_min: stageMin,
    years: rows.filter((r) => r.year != null).map((r) => ({ year: r.year!, count: r.n })),
    undated: rows.find((r) => r.year == null)?.n ?? 0,
  };
}

// ------------------------------------------------------------------ 관리 지도 도구(FR-ADM-073·074)
// OSM 좌표는 응답(표시)으로만 내보낸다. 자체 테이블에 쓰지 않는다(C-6)

/** OSM way 응답 상한(초과하면 truncated: true) */
export const OSM_WAYS_LIMIT = 3000;

export type MapBbox = [number, number, number, number];

/** bbox=w,s,e,n */
export function parseBbox(raw: string | undefined): MapBbox | null {
  if (raw === undefined || raw === '') return null;
  const parts = raw.split(',').map((s) => Number(s.trim()));
  const [w, s, e, n] = parts;
  const ok =
    parts.length === 4 &&
    parts.every((v) => Number.isFinite(v)) &&
    w! >= -180 &&
    e! <= 180 &&
    s! >= -90 &&
    n! <= 90 &&
    w! < e! &&
    s! < n!;
  if (!ok)
    throw new DomainError('validation', `bbox 값 오류: ${raw}`, {
      violations: [{ rule: 'schema', path: 'bbox', message: 'w,s,e,n (경도·위도, w<e, s<n)' }],
    });
  return parts as MapBbox;
}

export interface OsmWaysQuery {
  bbox: MapBbox | null;
  line_id: string | null;
  /** 어느 노선에도 배정되지 않은 way 만 */
  unassigned: boolean;
  limit?: number;
}

export interface OsmRelationInfo {
  id: number;
  name: string | null;
  ref: string | null;
  route: string | null;
}

/** OSM way GeoJSON(bbox·철도 노선·미배정 필터). 속성: way_id·name·ref·railway·is_construction·assigned_line_id·relation_ids */
export interface OsmFeaturesQuery {
  bbox: MapBbox | null;
  station_id: string | null;
  facility_id: string | null;
  /** 그 정거장에 대응한 객체(0072) */
  line_station_id?: string | null;
  limit?: number;
}

/**
 * OSM 역·시설 객체 GeoJSON(0058, 참고·검증용 ODbL): bbox · station_id(그 역 그룹에 대응한 객체) · facility_id.
 * 속성: ref·osm_type·osm_id·kind·name·tags·stations[{id, name_ko, source, distance_m}]·facilities[…]. 점(대표점)만 — 영역은 area 속성(GeoJSON)
 */
export async function osmFeatures(db: Queryable, q: OsmFeaturesQuery): Promise<FeatureCollection> {
  const limit = Math.min(q.limit ?? OSM_WAYS_LIMIT, OSM_WAYS_LIMIT);
  const { rows } = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `WITH f AS (
       SELECT f.* FROM osm.feature f
        WHERE ($1::float8 IS NULL OR f.geom && ST_MakeEnvelope($1, $2, $3, $4, 4326))
          AND ($5::text IS NULL OR EXISTS (SELECT 1 FROM osm.v_station_feature v
                                            WHERE v.station_id = $5 AND v.osm_type = f.osm_type AND v.osm_id = f.osm_id))
          AND ($6::text IS NULL OR EXISTS (SELECT 1 FROM osm.v_facility_feature v
                                            WHERE v.facility_id = $6 AND v.osm_type = f.osm_type AND v.osm_id = f.osm_id))
          AND ($8::text IS NULL OR EXISTS (SELECT 1 FROM osm.v_line_station_feature v
                                            WHERE v.line_station_id = $8 AND v.osm_type = f.osm_type AND v.osm_id = f.osm_id))
        ORDER BY f.osm_type, f.osm_id
        LIMIT $7
     )
     SELECT osm.feature_ref(f.osm_type, f.osm_id) AS id, ST_AsGeoJSON(f.geom, 6)::json AS geometry,
            json_build_object(
              'ref', osm.feature_ref(f.osm_type, f.osm_id), 'osm_type', f.osm_type, 'osm_id', f.osm_id, 'kind', f.kind,
              'name', coalesce(f.tags->>'name', f.tags->>'name:ko'), 'tags', f.tags,
              'area', CASE WHEN f.area IS NULL THEN NULL ELSE ST_AsGeoJSON(f.area, 6)::json END,
              'stations', coalesce((SELECT json_agg(json_build_object('id', v.station_id, 'name_ko', s.name_ko, 'source', v.source,
                                                                      'distance_m', v.distance_m) ORDER BY v.station_id)
                                      FROM osm.v_station_feature v JOIN station s ON s.id = v.station_id
                                     WHERE v.osm_type = f.osm_type AND v.osm_id = f.osm_id), '[]'::json),
              -- 0072: 정거장 대응(근거 route_stop·line_stop·stop_area·auto_name·map_ref)
              'stops', coalesce((SELECT json_agg(json_build_object('id', v.line_station_id, 'station_id', v.station_id,
                                                                   'line_id', x.line_id, 'name_ko', coalesce(x.name_ko, s.name_ko),
                                                                   'source', v.source, 'distance_m', v.distance_m) ORDER BY v.line_station_id)
                                   FROM osm.v_line_station_feature v JOIN line_station x ON x.id = v.line_station_id
                                   JOIN station s ON s.id = v.station_id
                                  WHERE v.osm_type = f.osm_type AND v.osm_id = f.osm_id), '[]'::json),
              'facilities', coalesce((SELECT json_agg(json_build_object('id', v.facility_id, 'name_ko', x.name_ko, 'source', v.source,
                                                                        'distance_m', v.distance_m) ORDER BY v.facility_id)
                                        FROM osm.v_facility_feature v JOIN facility x ON x.id = v.facility_id
                                       WHERE v.osm_type = f.osm_type AND v.osm_id = f.osm_id), '[]'::json)
            ) AS properties
       FROM f`,
    [
      q.bbox?.[0] ?? null,
      q.bbox?.[1] ?? null,
      q.bbox?.[2] ?? null,
      q.bbox?.[3] ?? null,
      q.station_id,
      q.facility_id,
      limit + 1,
      q.line_station_id ?? null,
    ],
  );
  const truncated = rows.length > limit;
  return {
    type: 'FeatureCollection',
    features: collect(truncated ? rows.slice(0, limit) : rows),
    ...(truncated ? { truncated: true } : {}),
  } as FeatureCollection;
}

export async function osmWays(db: Queryable, q: OsmWaysQuery): Promise<FeatureCollection> {
  const limit = Math.min(q.limit ?? OSM_WAYS_LIMIT, OSM_WAYS_LIMIT);
  const { rows } = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `WITH w AS (
       SELECT w.id, w.geom, w.tags, w.is_construction, lw.line_id
         FROM osm.way w
         LEFT JOIN osm.v_line_way lw ON lw.way_id = w.id
        WHERE ($1::float8 IS NULL OR w.geom && ST_MakeEnvelope($1, $2, $3, $4, 4326))
          AND ($5::text IS NULL OR lw.line_id = $5)
          AND (NOT $6 OR lw.line_id IS NULL)
          -- 미배정 보기에서 기지 안 선로(service=yard, 노선 relation 밖)는 빼다(시설 선로 — 0036)
          AND (NOT $6 OR coalesce(w.tags->>'service', '') <> 'yard'
               OR EXISTS (SELECT 1 FROM osm.relation_member rm WHERE rm.way_id = w.id))
        ORDER BY w.id
        LIMIT $7
     ), rel AS (
       SELECT rm.way_id, json_agg(DISTINCT rm.relation_id) AS ids
         FROM osm.relation_member rm WHERE rm.way_id IN (SELECT id FROM w) GROUP BY rm.way_id
     )
     SELECT w.id::text AS id, ST_AsGeoJSON(w.geom, 6)::json AS geometry,
            json_build_object('way_id', w.id, 'name', coalesce(w.tags->>'name', w.tags->>'name:ko'), 'ref', w.tags->>'ref',
              'railway', w.tags->>'railway', 'construction', w.tags->>'construction', 'is_construction', w.is_construction,
              'proposed', osm.is_proposed_way(w.tags), 'name_ko', w.tags->>'name:ko',
              'assigned_line_id', w.line_id,
              'relation_ids', coalesce(rel.ids, '[]'::json)
            ) AS properties
       FROM w LEFT JOIN rel ON rel.way_id = w.id ORDER BY w.id`,
    [
      q.bbox?.[0] ?? null,
      q.bbox?.[1] ?? null,
      q.bbox?.[2] ?? null,
      q.bbox?.[3] ?? null,
      q.line_id,
      q.unassigned,
      limit + 1,
    ],
  );
  const truncated = rows.length > limit;
  const features = collect(truncated ? rows.slice(0, limit) : rows);
  const relIds = [...new Set(features.flatMap((f) => (f.properties.relation_ids as number[] | null) ?? []))];
  const rels = relIds.length
    ? (
        await db.query<OsmRelationInfo>(
          `SELECT id::int8 AS id, coalesce(tags->>'name', tags->>'name:ko') AS name, tags->>'ref' AS ref, tags->>'route' AS route
             FROM osm.relation WHERE id = ANY ($1::bigint[]) ORDER BY id`,
          [relIds],
        )
      ).rows.map((r) => ({ ...r, id: Number(r.id) }))
    : [];
  return {
    type: 'FeatureCollection',
    attribution: OSM_ATTRIBUTION,
    bbox_query: q.bbox,
    line_id: q.line_id,
    unassigned: q.unassigned,
    limit,
    truncated,
    relations: rels,
    features,
  };
}

/** 노선 선형 점검: 배정된 OSM way(선) + 정거장(점, 자체 좌표) + 배정 설정 */
export async function lineGeometry(db: Queryable, lineId: string): Promise<FeatureCollection> {
  const line = await db.query<{
    id: string;
    name_ko: string;
    status: string;
    length_km: string | null;
    color: string | null;
  }>(`SELECT id, name_ko, status, length_km, color FROM line WHERE id = $1 AND deleted_at IS NULL`, [lineId]);
  if (!line.rows[0]) throw new DomainError('not_found', `노선 ${lineId} 가 없음`);
  const map = await db.query<Record<string, unknown>>(
    `SELECT relation_ids::float8[] AS relation_ids, way_names, bbox::float8[] AS bbox, priority, include_construction, way_ids::float8[] AS way_ids, share_with, connect_terminals, note
       FROM line_osm_map WHERE line_id = $1`,
    [lineId],
  );
  const ways = await osmWays(db, { bbox: null, line_id: lineId, unassigned: false });
  const stations = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT ls.id, ST_AsGeoJSON(p.geom::geometry, 6)::json AS geometry,
            json_build_object('kind', 'station', 'line_station_id', ls.id, 'station_id', s.id,
              'name_ko', coalesce(ls.name_ko, s.name_ko), 'seq', ls.seq, 'status', ls.status, 'coord_basis', p.coord_basis,
              'borrowed_from_id', p.borrowed_from_id) AS properties
       FROM line_station ls JOIN station s ON s.id = ls.station_id AND s.deleted_at IS NULL
       JOIN v_line_station_point p ON p.line_station_id = ls.id   -- 0072: 정거장 위치
      WHERE ls.line_id = $1 AND ls.deleted_at IS NULL AND p.geom IS NOT NULL
      ORDER BY ls.seq`,
    [lineId],
  );
  const len = await db.query<{ is_construction: boolean; km: number }>(
    `SELECT is_construction, round((ST_Length(geom::geography) / 1000)::numeric, 2)::float8 AS km
       FROM osm.v_line_geometry WHERE line_id = $1 ORDER BY is_construction`,
    [lineId],
  );
  const l = line.rows[0];
  return {
    type: 'FeatureCollection',
    attribution: OSM_ATTRIBUTION,
    line: { ...l, length_km: l.length_km == null ? null : Number(l.length_km) },
    osm_map: map.rows[0] ?? null,
    osm_length_km: Object.fromEntries(len.rows.map((r) => [r.is_construction ? 'construction' : 'operating', r.km])),
    truncated: ways.truncated,
    relations: ways.relations,
    features: [
      ...ways.features.map((f) => ({ ...f, properties: { kind: 'osm_way', ...f.properties } })),
      ...collect(stations.rows),
    ],
  };
}

/**
 * 미래 노선 편집 — 계획(LG, 0066): 계획 표시 선형(v_plan_shape = 대표·미탈락 신설·연장 노선 선형의 합 + 기존 노선 구간 + 공사 단계 개량)
 * + 계획 연장(plan_ref) + 기존 노선 구간(sections) + 계획의 신설·연장 노선 목록(lines — 선형은 노선마다 lineOwnGeometry 로 편집).
 * 계획은 선형을 갖지 않는다.
 */
export async function planGeometry(db: Queryable, planId: string): Promise<FeatureCollection> {
  const plan = await db.query<{ id: string; name_ko: string }>(
    `SELECT id, name_ko FROM plan WHERE id = $1 AND deleted_at IS NULL`,
    [planId],
  );
  if (!plan.rows[0]) throw new DomainError('not_found', `계획 ${planId} 가 없음`);
  const shape = await db.query<{
    geometry: unknown;
    quality: string;
    odbl: boolean;
    length_km: number | null;
  }>(
    `SELECT ST_AsGeoJSON(geom, 6)::json AS geometry, quality, odbl,
            round((ST_Length(geom::geography) / 1000)::numeric, 2)::float8 AS length_km
       FROM v_plan_shape WHERE plan_id = $1`,
    [planId],
  );
  const refs = await db.query<{ program_id: string; section: string | null; length_km: string | null }>(
    `SELECT program_id, section, length_km FROM plan_ref WHERE plan_id = $1 ORDER BY seq`,
    [planId],
  );
  // 기존 노선 구간(개량·선로 공용 + 시작·끝 정거장, 0052 v_plan_line_section)
  const sections = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT 'section-' || v.line_id || '-' || v.role AS id, ST_AsGeoJSON(v.geom, 6)::json AS geometry,
            json_build_object('kind', 'section', 'line_id', v.line_id, 'line_name_ko', l.name_ko, 'role', v.role,
              'from_line_station_id', v.from_line_station_id, 'to_line_station_id', v.to_line_station_id,
              'from_name', (SELECT coalesce(x.name_ko, st.name_ko) FROM line_station x JOIN station st ON st.id = x.station_id
                             WHERE x.id = v.from_line_station_id),
              'to_name', (SELECT coalesce(x.name_ko, st.name_ko) FROM line_station x JOIN station st ON st.id = x.station_id
                           WHERE x.id = v.to_line_station_id),
              'anchors', v.anchors, 'gaps', v.gaps, 'length_km', v.length_km::float8) AS properties
       FROM v_plan_line_section v JOIN line l ON l.id = v.line_id
      WHERE v.plan_id = $1 ORDER BY v.line_id, v.role`,
    [planId],
  );
  // 계획의 신설·연장 노선(안 포함): 대표 먼저
  const lines = await db.query<Record<string, unknown>>(
    `SELECT pl.line_id, l.name_ko, l.alternative_name, pl.role, pl.is_representative,
            pl.dropped_precision IS NOT NULL AS dropped, vs.status, sh.quality AS shape_quality, sh.manual AS shape_manual
       FROM plan_line pl
       JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
       LEFT JOIN v_line_status vs ON vs.line_id = l.id
       LEFT JOIN v_line_shape sh ON sh.line_id = l.id
      WHERE pl.plan_id = $1 AND pl.role IN ('new', 'extends')
      ORDER BY pl.is_representative DESC, pl.dropped_precision IS NOT NULL, pl.role = 'extends' DESC, pl.line_id`,
    [planId],
  );
  const s = shape.rows[0];
  return {
    type: 'FeatureCollection',
    plan: plan.rows[0],
    ...(s?.odbl || sections.rows.length ? { attribution: OSM_ATTRIBUTION } : {}),
    sections: collect(sections.rows),
    lines: lines.rows,
    shape: s
      ? {
          type: 'Feature',
          id: 'shape',
          geometry: s.geometry,
          properties: { kind: 'shape', quality: s.quality, odbl: s.odbl, length_km: s.length_km },
        }
      : null,
    refs: refs.rows.map((r) => ({ ...r, length_km: r.length_km == null ? null : Number(r.length_km) })),
    features: [],
  };
}

/** 노선 선형 후보 종류(LG-9 우선순위 순) */
const LINE_SHAPE_CANDIDATES_SQL = `
  SELECT 'osm' AS source, ST_Length(ST_Collect(g.geom)::geography) / 1000 AS km
    FROM osm.v_line_geometry g JOIN line l ON l.id = g.line_id
   WHERE g.line_id = $1 AND NOT g.is_construction AND l.status IN ('operating', 'suspended', 'closed')
  HAVING count(*) > 0
  UNION ALL
  SELECT 'osm_construction', ST_Length(ST_Collect(g.geom)::geography) / 1000
    FROM osm.v_line_geometry g JOIN line l ON l.id = g.line_id
   WHERE g.line_id = $1 AND (l.status IS NULL OR l.status = 'under_construction')
  HAVING count(*) > 0
  UNION ALL
  SELECT o.kind, ST_Length(o.geom::geography) / 1000 FROM v_line_own_geometry o WHERE o.line_id = $1
  UNION ALL
  SELECT 'osm_proposed', ST_Length(ST_Collect(p.geom)::geography) / 1000 FROM osm.v_line_proposed_way p WHERE p.line_id = $1
  HAVING count(*) > 0`;

/**
 * 미래 노선 편집 — 노선(LG, 0066): 노선 자체 선형 목록(line_geometry — kind·via_station_ids·accuracy) + 경유역 점
 * + 노선 표시 선형(v_line_shape — 기본 우선순위 또는 수동 지정) + 선형 후보 종류(candidates — 수동 지정 고르기)
 * + 연결된 OSM 계획 선로(osm_ways, osm.v_line_proposed_way — 참고 표시) + 이 노선을 잇는 계획(plans)
 */
export async function lineOwnGeometry(db: Queryable, lineId: string): Promise<FeatureCollection> {
  const line = await db.query<Record<string, unknown>>(
    `SELECT l.id, l.name_ko, l.alternative_name, l.status AS stored_status, vs.status, l.geometry_source, l.geometry_source_note,
            l.parent_line_id, l.color
       FROM line l LEFT JOIN v_line_status vs ON vs.line_id = l.id WHERE l.id = $1 AND l.deleted_at IS NULL`,
    [lineId],
  );
  if (!line.rows[0]) throw new DomainError('not_found', `노선 ${lineId} 가 없음`);
  const geoms = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT 'geometry-' || g.id AS id, ST_AsGeoJSON(g.geom, 6)::json AS geometry,
            json_build_object('kind', g.kind, 'index', row_number() OVER (ORDER BY g.id) - 1, 'via_station_ids', g.via_station_ids,
              'accuracy_m', g.accuracy_m, 'method_note', g.method_note, 'source_id', g.source_id, 'note', g.note,
              'length_km', round((ST_Length(g.geom::geography) / 1000)::numeric, 2)::float8) AS properties
       FROM line_geometry g WHERE g.line_id = $1 AND g.deleted_at IS NULL ORDER BY g.id`,
    [lineId],
  );
  const via = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT 'station-' || s.id AS id, ST_AsGeoJSON(p.geom::geometry, 6)::json AS geometry,
            json_build_object('kind', 'station', 'station_id', s.id, 'name_ko', s.name_ko, 'coord_basis', p.coord_basis) AS properties
       FROM station s JOIN v_station_point p ON p.station_id = s.id AND p.geom IS NOT NULL   -- 역 그룹 대표점(0072)
      WHERE s.id IN (SELECT unnest(via_station_ids) FROM line_geometry WHERE line_id = $1 AND deleted_at IS NULL)
      ORDER BY s.id`,
    [lineId],
  );
  const shape = await db.query<{
    geometry: unknown;
    quality: string;
    manual: boolean;
    odbl: boolean;
    accuracy_m: number | null;
    source_id: string | null;
    length_km: number | null;
  }>(
    `SELECT ST_AsGeoJSON(geom, 6)::json AS geometry, quality, manual, odbl, accuracy_m, source_id,
            round((ST_Length(geom::geography) / 1000)::numeric, 2)::float8 AS length_km
       FROM v_line_shape WHERE line_id = $1`,
    [lineId],
  );
  const cands = await db.query<{ source: string; km: number }>(
    `SELECT source, round(km::numeric, 2)::float8 AS km FROM (${LINE_SHAPE_CANDIDATES_SQL}) c
      ORDER BY array_position(ARRAY['osm', 'osm_construction', 'official', 'traced', 'osm_proposed', 'schematic'], c.source)`,
    [lineId],
  );
  const osmWays = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT 'osm-way-' || pv.way_id AS id, ST_AsGeoJSON(pv.geom, 6)::json AS geometry,
            json_build_object('kind', 'osm_way', 'way_id', pv.way_id, 'source', pv.source,
              'name', coalesce(w.tags->>'name:ko', w.tags->>'name'), 'is_construction', false,
              'length_km', round((ST_Length(pv.geom::geography) / 1000)::numeric, 2)::float8) AS properties
       FROM osm.v_line_proposed_way pv JOIN osm.way w ON w.id = pv.way_id
      WHERE pv.line_id = $1 ORDER BY pv.way_id`,
    [lineId],
  );
  const plans = await db.query<Record<string, unknown>>(
    `SELECT pl.plan_id, p.name_ko, pl.role, pl.is_representative, pl.dropped_precision IS NOT NULL AS dropped
       FROM plan_line pl JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
      WHERE pl.line_id = $1 ORDER BY pl.plan_id`,
    [lineId],
  );
  const s = shape.rows[0];
  return {
    type: 'FeatureCollection',
    line: line.rows[0],
    ...(s?.odbl || osmWays.rows.length ? { attribution: OSM_ATTRIBUTION } : {}),
    osm_ways: collect(osmWays.rows),
    candidates: cands.rows,
    plans: plans.rows,
    shape: s
      ? {
          type: 'Feature',
          id: 'shape',
          geometry: s.geometry,
          properties: {
            kind: 'shape',
            quality: s.quality,
            manual: s.manual,
            odbl: s.odbl,
            accuracy_m: s.accuracy_m,
            source_id: s.source_id,
            length_km: s.length_km,
          },
        }
      : null,
    features: [...collect(geoms.rows), ...collect(via.rows)],
  };
}

/**
 * 기존 노선 구간 미리 보기(0052 line_section_geom): 노선 OSM 선형을 두 정거장 사이에서 자른 선 + 기준 정거장 수·직선으로 이은 틈 수.
 * 관리 앱 [계획 선형 편집 → 기존 노선 구간]이 저장 전에 쓴다. OSM 좌표는 응답으로만 내보낸다(C-5).
 */
export async function lineSection(
  db: Queryable,
  q: { line_id: string; from_line_station_id: string; to_line_station_id: string },
): Promise<FeatureCollection> {
  const ends = await db.query<{ id: string; line_id: string }>(
    `SELECT id, line_id FROM line_station WHERE id = ANY($1) AND deleted_at IS NULL`,
    [[q.from_line_station_id, q.to_line_station_id]],
  );
  const bad = [q.from_line_station_id, q.to_line_station_id].filter(
    (id) => !ends.rows.some((r) => r.id === id && r.line_id === q.line_id),
  );
  if (bad.length || q.from_line_station_id === q.to_line_station_id)
    throw new DomainError('validation', `구간 정거장 오류: ${bad.join(', ') || '시작 = 끝'}`, {
      violations: [{ rule: 'V-H20', path: 'from_line_station_id', message: '그 노선의 서로 다른 정거장 두 개' }],
    });
  const { rows } = await db.query<{ geometry: unknown; anchors: number; gaps: number; length_km: number | null }>(
    `SELECT ST_AsGeoJSON(geom, 6)::json AS geometry, anchors, gaps,
            round((ST_Length(geom::geography) / 1000)::numeric, 2)::float8 AS length_km
       FROM line_section_geom($1, $2, $3)`,
    [q.line_id, q.from_line_station_id, q.to_line_station_id],
  );
  const r = rows[0];
  return {
    type: 'FeatureCollection',
    attribution: OSM_ATTRIBUTION,
    line_id: q.line_id,
    from_line_station_id: q.from_line_station_id,
    to_line_station_id: q.to_line_station_id,
    anchors: r?.anchors ?? 0,
    gaps: r?.gaps ?? 0,
    length_km: r?.length_km ?? null,
    features: r?.geometry
      ? [{ type: 'Feature', id: 'section', geometry: r.geometry, properties: { kind: 'section', line_id: q.line_id } }]
      : [],
  };
}

/** 시설 OSM 선로(osm.v_facility_way, 0036) — 지도 표시만(ODbL). 속성: facility_id·name_ko·source·way_id */
export async function facilityTracks(db: Queryable): Promise<FeatureCollection> {
  const { rows } = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT v.facility_id || ':' || v.way_id AS id, ST_AsGeoJSON(v.geom, 6)::json AS geometry,
            json_build_object('facility_id', v.facility_id, 'name_ko', f.name_ko, 'source', v.source, 'way_id', v.way_id) AS properties
       FROM osm.v_facility_way v JOIN facility f ON f.id = v.facility_id
      ORDER BY v.facility_id, v.way_id`,
  );
  return { type: 'FeatureCollection', attribution: OSM_ATTRIBUTION, features: collect(rows) };
}

/** 개체 지도 강조(2026-11-28): 상세 화면 지도에서 강조할 철도 노선·역 그룹·시설 id */
export const MAP_FOCUS_TYPES = ['station', 'line_station', 'line', 'service', 'facility'] as const;
export type MapFocusType = (typeof MAP_FOCUS_TYPES)[number];
export interface MapFocusSet {
  line_ids: string[];
  station_ids: string[];
  facility_ids: string[];
}
export interface MapFocus {
  type: MapFocusType;
  id: string;
  name_ko: string | null;
  /** 개체 자신(정거장이면 그 역 그룹, 운행 노선이면 지나는 노선) */
  primary: MapFocusSet;
  /** 둘레(역 그룹이 지나는 노선, 노선의 역 그룹·지선·시설, 시설이 담당하는 노선 등) */
  context: MapFocusSet;
  /** 이름표: id → 이름(목록·툴팁용) */
  names: Record<string, string>;
  /** 시설 점(자체 좌표 facility.geom — 차량기지 외 신호장·조차장도) */
  features: FeatureCollection['features'];
}

export async function mapFocus(db: Queryable, type: MapFocusType, id: string): Promise<MapFocus> {
  const ids = async (sql: string, args: unknown[] = [id]) =>
    (await db.query<{ id: string }>(sql, args)).rows.map((r) => r.id);
  const table = type === 'line_station' ? 'line_station' : type;
  const self = await db.query<{ name_ko: string | null }>(
    `SELECT name_ko FROM ${table} WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  if (!self.rows[0]) throw new DomainError('not_found', `${type} ${id} 가 없음`);
  const primary: MapFocusSet = { line_ids: [], station_ids: [], facility_ids: [] };
  const context: MapFocusSet = { line_ids: [], station_ids: [], facility_ids: [] };
  const LINE_STATIONS = `SELECT DISTINCT x.station_id AS id FROM line_station x JOIN station s ON s.id = x.station_id AND s.deleted_at IS NULL
                          WHERE x.line_id = ANY($1) AND x.deleted_at IS NULL ORDER BY 1`;
  const LINE_FACILITIES = `SELECT DISTINCT fl.facility_id AS id FROM facility_line fl JOIN facility f ON f.id = fl.facility_id AND f.deleted_at IS NULL
                            WHERE fl.line_id = ANY($1) ORDER BY 1`;
  switch (type) {
    case 'station':
      primary.station_ids = [id];
      context.line_ids = await ids(
        `SELECT DISTINCT x.line_id AS id FROM line_station x JOIN line l ON l.id = x.line_id AND l.deleted_at IS NULL
          WHERE x.station_id = $1 AND x.deleted_at IS NULL ORDER BY 1`,
      );
      break;
    case 'line_station': {
      const r = await db.query<{ station_id: string; line_id: string }>(
        `SELECT station_id, line_id FROM line_station WHERE id = $1`,
        [id],
      );
      primary.station_ids = [r.rows[0]!.station_id];
      context.line_ids = [r.rows[0]!.line_id];
      // 같은 노선의 앞뒤 정거장
      context.station_ids = await ids(
        `WITH me AS (SELECT line_id, seq FROM line_station WHERE id = $1)
         SELECT x.station_id AS id FROM line_station x, me
          WHERE x.line_id = me.line_id AND x.deleted_at IS NULL AND x.id <> $1 AND abs(x.seq - me.seq) = 1 ORDER BY x.seq`,
      );
      break;
    }
    case 'line':
      primary.line_ids = [id];
      context.station_ids = await ids(LINE_STATIONS, [[id]]);
      // 본선·지선(v_line_branch)·합칠 노선
      context.line_ids = await ids(
        `SELECT branch_of_line_id AS id FROM v_line_branch WHERE line_id = $1 AND branch_of_line_id IS NOT NULL
         UNION SELECT line_id FROM v_line_branch WHERE branch_of_line_id = $1
         UNION SELECT parent_line_id FROM line WHERE id = $1 AND parent_line_id IS NOT NULL
         UNION SELECT id FROM line WHERE parent_line_id = $1 AND deleted_at IS NULL ORDER BY 1`,
      );
      context.facility_ids = await ids(LINE_FACILITIES, [[id]]);
      break;
    case 'service':
      primary.line_ids = await ids(
        `SELECT x.line_id AS id FROM service_line x JOIN line l ON l.id = x.line_id AND l.deleted_at IS NULL
          WHERE x.service_id = $1 ORDER BY x.seq`,
      );
      context.station_ids = await ids(LINE_STATIONS, [primary.line_ids]);
      break;
    case 'facility':
      primary.facility_ids = [id];
      context.line_ids = await ids(
        `SELECT fl.line_id AS id FROM facility_line fl JOIN line l ON l.id = fl.line_id AND l.deleted_at IS NULL
          WHERE fl.facility_id = $1 ORDER BY fl.ord, fl.line_id`,
      );
      break;
  }
  const allLines = [...primary.line_ids, ...context.line_ids];
  const allStations = [...primary.station_ids, ...context.station_ids];
  const allFac = [...primary.facility_ids, ...context.facility_ids];
  const names: Record<string, string> = {};
  const nm = await db.query<{ id: string; name_ko: string }>(
    `SELECT id, name_ko FROM line WHERE id = ANY($1)
     UNION ALL SELECT id, name_ko FROM station WHERE id = ANY($2)
     UNION ALL SELECT id, name_ko FROM facility WHERE id = ANY($3)`,
    [allLines, allStations, allFac],
  );
  for (const r of nm.rows) names[r.id] = r.name_ko;
  const pts = await db.query<{ id: string; geometry: unknown; properties: Record<string, unknown> }>(
    `SELECT f.id, ST_AsGeoJSON(f.geom::geometry, 6)::json AS geometry,
            json_build_object('facility_id', f.id, 'name_ko', f.name_ko, 'kind', f.kind, 'status', f.status,
              'primary', f.id = ANY($2)) AS properties
       FROM facility f WHERE f.id = ANY($1) AND f.deleted_at IS NULL AND f.geom IS NOT NULL ORDER BY f.id`,
    [allFac, primary.facility_ids],
  );
  return { type, id, name_ko: self.rows[0].name_ko, primary, context, names, features: collect(pts.rows) };
}
