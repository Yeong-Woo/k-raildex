-- 0056 OSM 계획 선로(2026-11-29 사용자 지시 — "수집 범위에 계획 선형도 가져와보자").
-- 수집기 osm-rail 이 railway=proposed(또는 railway 없이 proposed:railway)인 way 도 받는다(ways_proposed_kr).
-- OSM 기여자가 그린 계획 선형이라 정확도가 낮고 노선이 아직 없다 → 노선·시설 선형 배정에는 절대 쓰지 않고(같은 이름의
-- 운영 노선에 섞이지 않게), 계획 사업의 표시 선형(v_plan_shape)에만 쓴다. OSM 좌표는 osm 스키마·뷰에만 둔다(C-5, ODbL).
-- 계획 ↔ OSM 계획 선로 대응:
--   (1) plan_osm_map(계획별 way 이름·id — 관리 앱에서 지정)
--   (2) 자동: 아직 개통·폐지 전인 계획의 이름이 OSM way 이름과 같으면(괄호 꼬리 "(예정)"·띄어쓰기·~∼-· 무시)
-- 선형 우선순위: OSM 공사 선형 > 공식 도면(official) > 도면 추출(traced) > OSM 계획 선형(osm_proposed) > 개략(schematic).

CREATE TABLE plan_osm_map (
  plan_id text PRIMARY KEY REFERENCES plan(id) ON DELETE CASCADE ON UPDATE CASCADE,
  way_names text[] NOT NULL DEFAULT '{}',
  way_ids bigint[] NOT NULL DEFAULT '{}',
  note text
);

CREATE OR REPLACE FUNCTION osm.is_proposed_way(tags jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(tags->>'railway' = 'proposed', tags ? 'proposed:railway')
$$;

-- 이름 비교용 정규화(괄호 꼬리·공백·구분 기호 제거)
CREATE OR REPLACE FUNCTION osm.norm_name(t text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT nullif(regexp_replace(regexp_replace(lower(t), '\s*\([^)]*\)\s*$', ''), '[[:space:]~∼〜·ㆍ-]', '', 'g'), '')
$$;

-- 노선 배정(0048 과 같고, 계획 선로를 뺀다)
CREATE OR REPLACE VIEW osm.v_line_way AS
WITH names AS (
  SELECT m.line_id, m.priority, m.bbox, m.include_construction, n.name
    FROM line_osm_map m CROSS JOIN LATERAL unnest(m.way_names) AS n(name)
), yard AS (
  -- 노선 relation 에 들지 않은 기지 안 선로
  SELECT w.id FROM osm.way w
   WHERE w.tags->>'service' = 'yard' AND NOT EXISTS (SELECT 1 FROM osm.relation_member rm WHERE rm.way_id = w.id)
), cand AS (
  SELECT m.line_id, m.priority, m.bbox, m.include_construction, rm.way_id
    FROM line_osm_map m JOIN osm.relation_member rm ON rm.relation_id = ANY (m.relation_ids)
  UNION
  SELECT n.line_id, n.priority, n.bbox, n.include_construction, w.id
    FROM names n JOIN osm.way w ON w.tags->>'name' = n.name WHERE w.id NOT IN (SELECT id FROM yard)
  UNION
  SELECT n.line_id, n.priority, n.bbox, n.include_construction, w.id
    FROM names n JOIN osm.way w ON w.tags->>'name:ko' = n.name WHERE w.id NOT IN (SELECT id FROM yard)
  UNION
  -- 옛 선로는 옛 이름(old_name)으로도 찾는다(자전거길이 된 옛 선로는 name 이 길 이름 — 예: old_name=중앙본선)
  SELECT n.line_id, n.priority, n.bbox, n.include_construction, w.id
    FROM names n JOIN osm.way w ON w.tags->>'old_name' = n.name AND osm.is_old_way(w.tags)
  UNION
  -- 개별 지정 way(기존 규칙대로 bbox 도 적용)
  SELECT m.line_id, m.priority, m.bbox, m.include_construction, u.way_id
    FROM line_osm_map m CROSS JOIN LATERAL unnest(m.way_ids) AS u(way_id)
), ok AS (
  SELECT c.line_id, c.priority, c.way_id, w.is_construction, w.geom
    FROM cand c
    JOIN osm.way w ON w.id = c.way_id
    JOIN line l ON l.id = c.line_id
   WHERE (c.include_construction OR NOT w.is_construction)
     -- 계획 선로는 노선에 배정하지 않는다(0055 — 계획 사업 선형에만)
     AND NOT osm.is_proposed_way(w.tags)
     -- 폐지 노선 = 옛 선로만, 운행 중지 = 옛 선로·운영 선로 모두(쓰지 않는 선로가 disused 로 남는다), 나머지 = 운영 선로만
     AND CASE WHEN l.status IN ('closed', 'abandoned') THEN osm.is_old_way(w.tags)
              WHEN l.status = 'suspended' THEN true
              ELSE NOT osm.is_old_way(w.tags) END
     AND (c.bbox IS NULL
          OR ST_Intersects(ST_PointN(w.geom, ST_NPoints(w.geom) / 2 + 1),
                           ST_MakeEnvelope(c.bbox[1], c.bbox[2], c.bbox[3], c.bbox[4], 4326)))
), owner AS (
  SELECT DISTINCT ON (way_id) line_id, way_id, is_construction, geom
    FROM ok ORDER BY way_id, priority, line_id
)
SELECT line_id, way_id, is_construction, geom FROM owner
UNION ALL
SELECT o.line_id, o.way_id, o.is_construction, o.geom
  FROM ok o
  JOIN owner ow ON ow.way_id = o.way_id AND ow.line_id <> o.line_id
  JOIN line_osm_map m ON m.line_id = o.line_id AND ow.line_id = ANY (m.share_with);

-- 시설 선로(0041 과 같고, 이름·반경 후보에서 계획 선로도 뺀다)
CREATE OR REPLACE VIEW osm.v_facility_way AS
SELECT DISTINCT ON (facility_id, way_id) facility_id, way_id, source, geom FROM (
  SELECT m.facility_id, w.id AS way_id, 'names' AS source, w.geom, 1 AS rk
    FROM facility_osm_map m JOIN facility f ON f.id = m.facility_id AND f.deleted_at IS NULL
    JOIN osm.way w ON (w.tags->>'name' = ANY (m.way_names) OR w.tags->>'name:ko' = ANY (m.way_names))
                  AND NOT osm.is_old_way(w.tags) AND NOT osm.is_proposed_way(w.tags)
  UNION ALL
  SELECT m.facility_id, w.id, 'ways', w.geom, 2
    FROM facility_osm_map m JOIN facility f ON f.id = m.facility_id AND f.deleted_at IS NULL
    JOIN osm.way w ON w.id = ANY (m.way_ids)
  UNION ALL
  SELECT f.id, w.id, 'yard', w.geom, 3
    FROM facility f LEFT JOIN facility_osm_map m ON m.facility_id = f.id
    JOIN osm.way w ON w.tags->>'service' = 'yard' AND NOT osm.is_old_way(w.tags) AND NOT osm.is_proposed_way(w.tags)
                  AND ST_DWithin(w.geom::geography, f.geom, coalesce(m.radius_m, 800))
   WHERE f.deleted_at IS NULL AND f.geom IS NOT NULL AND coalesce(m.radius_m, 800) > 0
  UNION ALL
  SELECT fl.facility_id, v.way_id, 'depot_line', v.geom, 4
    FROM facility_line fl JOIN facility f ON f.id = fl.facility_id AND f.deleted_at IS NULL
    JOIN line l ON l.id = fl.line_id AND l.deleted_at IS NULL AND l.line_role = 'depot_line'
    JOIN osm.v_line_way v ON v.line_id = l.id
   WHERE fl.role = 'connects'
) q ORDER BY facility_id, way_id, rk;

-- 계획 ↔ OSM 계획 선로. source = map_name | map_way | auto_name
CREATE VIEW osm.v_plan_proposed_way AS
SELECT DISTINCT ON (plan_id, way_id) plan_id, way_id, source, geom FROM (
  SELECT m.plan_id, w.id AS way_id, 'map_name' AS source, w.geom, 1 AS rk
    FROM plan_osm_map m JOIN plan p ON p.id = m.plan_id AND p.deleted_at IS NULL
    JOIN osm.way w ON (w.tags->>'name' = ANY (m.way_names) OR w.tags->>'name:ko' = ANY (m.way_names))
                  AND osm.is_proposed_way(w.tags)
  UNION ALL
  -- 개별 지정 way 는 계획 선로가 아니어도 받는다(OSM 이 계획 선로를 다른 태그로 그린 경우)
  SELECT m.plan_id, w.id, 'map_way', w.geom, 2
    FROM plan_osm_map m JOIN plan p ON p.id = m.plan_id AND p.deleted_at IS NULL
    JOIN osm.way w ON w.id = ANY (m.way_ids)
  UNION ALL
  SELECT p.id, w.id, 'auto_name', w.geom, 3
    FROM plan p
    JOIN osm.way w ON osm.is_proposed_way(w.tags)
                  AND osm.norm_name(p.name_ko) IN (osm.norm_name(w.tags->>'name'), osm.norm_name(w.tags->>'name:ko'))
   WHERE p.deleted_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM v_plan_stage st WHERE st.plan_id = p.id AND st.stage IN ('opened', 'abandoned'))
) q ORDER BY plan_id, way_id, rk;

-- 기본 선형(0055 와 같고 — OSM 공사 선형(+ 덮지 않는 자체 선형) > 자체 official·traced — 그다음에 OSM 계획 선형을 끼운다:
-- 자체 선형이 개략(schematic)뿐이거나 없으면 OSM 계획 선형. 열은 0052 와 같다
CREATE OR REPLACE VIEW v_plan_shape_base AS
WITH osm_p AS (
  SELECT plan_id, ST_Multi(ST_CollectionExtract(ST_Collect(geom), 2)) AS geom
    FROM osm.v_plan_proposed_way GROUP BY plan_id
), pick AS (
  SELECT p.id AS plan_id, o.geom AS c_geom, gap.geom AS gap_geom, pp.geom AS p_geom,
         own.kind, own.geom AS own_geom, own.accuracy_m, own.source_id,
         CASE WHEN o.plan_id IS NOT NULL THEN 'c'
              WHEN own.kind IN ('official', 'traced') THEN 'own'
              WHEN pp.plan_id IS NOT NULL THEN 'p'
              WHEN own.plan_id IS NOT NULL THEN 'own' END AS used
    FROM plan p
    LEFT JOIN v_plan_osm_construction o ON o.plan_id = p.id
    LEFT JOIN v_plan_own_geometry own ON own.plan_id = p.id
    LEFT JOIN v_plan_own_gap gap ON gap.plan_id = p.id
    LEFT JOIN osm_p pp ON pp.plan_id = p.id
   WHERE p.deleted_at IS NULL
)
SELECT plan_id,
       CASE used WHEN 'c' THEN 'osm_construction' WHEN 'p' THEN 'osm_proposed' ELSE kind END AS quality,
       (CASE used WHEN 'c' THEN CASE WHEN gap_geom IS NULL THEN c_geom
                                     ELSE ST_Multi(ST_CollectionExtract(ST_Collect(c_geom, gap_geom), 2)) END
                  WHEN 'p' THEN p_geom
                  ELSE own_geom END)::geometry(MultiLineString, 4326) AS geom,
       (used IN ('c', 'p')) AS odbl,
       -- 정확도·출처는 자체 선형의 것(OSM 공사 선형일 때도 0055 와 같이 남긴다). OSM 계획 선형이면 비운다
       CASE WHEN used <> 'p' THEN accuracy_m END AS accuracy_m,
       CASE WHEN used <> 'p' THEN source_id END AS source_id
  FROM pick
 WHERE used IS NOT NULL;

REFRESH MATERIALIZED VIEW mv_map_station;
REFRESH MATERIALIZED VIEW mv_map_line;
