-- 0048 OSM 선형 보완(2026-11-29 사용자 지시 — 누락된 OSM 선형을 찾아 붙이기)
-- (1) 운행 중지(suspended) 노선은 옛 선로(disused·abandoned)도 붙인다. 쓰지 않는 선로가 OSM 에 disused 로 남아
--     대전남연결선·문경선처럼 운행 중지 노선이 지도에 안 나왔다(0041 은 폐지 노선만 옛 선로).
-- (2) 계획 선형(v_plan_shape): 아직 개통 전인 신설 노선은 OSM 이 완공 선로로 그린 것도 쓴다(양산선 시운전 등).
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

CREATE OR REPLACE VIEW v_plan_shape AS
WITH osm_c AS (
  SELECT pl.plan_id, ST_Multi(ST_CollectionExtract(ST_Collect(g.geom), 2)) AS geom
    FROM plan_line pl
    JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
    -- 공사 선로, 또는 아직 개통 전인 신설 노선이면 OSM 이 완공 선로로 그린 것도(시운전 중 등, 0048)
    JOIN osm.v_line_geometry g ON g.line_id = pl.line_id
                              AND (g.is_construction OR (pl.role = 'new' AND l.status IN ('under_construction', 'planned')))
   WHERE pl.role IN ('new', 'extends')
   GROUP BY pl.plan_id
), own AS (
  SELECT DISTINCT ON (pg.plan_id) pg.plan_id, pg.kind, pg.geom, pg.accuracy_m, pg.source_id
    FROM plan_geometry pg WHERE pg.deleted_at IS NULL
   ORDER BY pg.plan_id, CASE pg.kind WHEN 'official' THEN 0 WHEN 'traced' THEN 1 ELSE 2 END, pg.id DESC
)
SELECT p.id AS plan_id,
       CASE WHEN o.plan_id IS NOT NULL THEN 'osm_construction' ELSE own.kind END AS quality,
       coalesce(o.geom, own.geom)::geometry(MultiLineString, 4326) AS geom,
       (o.plan_id IS NOT NULL) AS odbl,
       own.accuracy_m, own.source_id
  FROM plan p
  LEFT JOIN osm_c o ON o.plan_id = p.id
  LEFT JOIN own ON own.plan_id = p.id
 WHERE p.deleted_at IS NULL AND (o.plan_id IS NOT NULL OR own.plan_id IS NOT NULL);

REFRESH MATERIALIZED VIEW mv_map_station;
REFRESH MATERIALIZED VIEW mv_map_line;
