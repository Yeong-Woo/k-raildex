-- 0064 LG.3 노선·계획 선형 재설계 — 새 뷰(docs/03-data-model.md 4-7-1절, 결정 LG-1~9).
-- 기존 뷰(v_plan_shape·mv_map_line·map_at_lines …)는 아직 바꾸지 않는다. 새 뷰를 나란히 두고 LG.4 이관 → LG.5 전환에서 바꾼다.
-- 예외: osm.v_line_way 는 새 열 line_osm_map.exclude_way_ids 를 반영한다(지금은 모두 비어 있어 결과가 같다).

-- 1) 착공 전 노선 상태(LG-2): 저장값이 있으면 그것, 비었으면 계획에서 계산
--    planned = 이 노선을 신설·연장하는 연결 중 탈락하지 않았고 계획 현재 단계가 abandoned 가 아닌 것이 있음 / 그 밖 abandoned
CREATE VIEW v_line_status AS
SELECT l.id AS line_id,
       coalesce(l.status,
                CASE WHEN EXISTS (SELECT 1 FROM plan_line pl
                                    JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
                                    LEFT JOIN v_plan_stage st ON st.plan_id = p.id
                                   WHERE pl.line_id = l.id AND pl.role IN ('new', 'extends')
                                     AND pl.dropped_precision IS NULL
                                     AND st.stage IS DISTINCT FROM 'abandoned')
                     THEN 'planned' ELSE 'abandoned' END) AS status,
       CASE WHEN l.status IS NULL THEN 'plan' ELSE 'stored' END AS basis
  FROM line l
 WHERE l.deleted_at IS NULL;

-- 2) osm.v_line_way: 제외 way(exclude_way_ids, 0063) 반영 — 그 밖은 0048 그대로
CREATE OR REPLACE VIEW osm.v_line_way AS
WITH names AS (
  SELECT m.line_id, m.priority, m.bbox, m.include_construction, n.name
    FROM line_osm_map m CROSS JOIN LATERAL unnest(m.way_names) n(name)
), yard AS (
  SELECT w.id FROM osm.way w
   WHERE w.tags->>'service' = 'yard' AND NOT EXISTS (SELECT 1 FROM osm.relation_member rm WHERE rm.way_id = w.id)
), cand AS (
  SELECT m.line_id, m.priority, m.bbox, m.include_construction, rm.way_id
    FROM line_osm_map m JOIN osm.relation_member rm ON rm.relation_id = ANY (m.relation_ids)
  UNION
  SELECT n.line_id, n.priority, n.bbox, n.include_construction, w.id
    FROM names n JOIN osm.way w ON w.tags->>'name' = n.name
   WHERE w.id NOT IN (SELECT id FROM yard)
  UNION
  SELECT n.line_id, n.priority, n.bbox, n.include_construction, w.id
    FROM names n JOIN osm.way w ON w.tags->>'name:ko' = n.name
   WHERE w.id NOT IN (SELECT id FROM yard)
  UNION
  SELECT n.line_id, n.priority, n.bbox, n.include_construction, w.id
    FROM names n JOIN osm.way w ON w.tags->>'old_name' = n.name AND osm.is_old_way(w.tags)
  UNION
  SELECT m.line_id, m.priority, m.bbox, m.include_construction, u.way_id
    FROM line_osm_map m CROSS JOIN LATERAL unnest(m.way_ids) u(way_id)
), ok AS (
  SELECT c.line_id, c.priority, c.way_id, w.is_construction, w.geom
    FROM cand c
    JOIN osm.way w ON w.id = c.way_id
    JOIN line l ON l.id = c.line_id
    JOIN line_osm_map mm ON mm.line_id = c.line_id
   WHERE (c.include_construction OR NOT w.is_construction)
     AND NOT osm.is_proposed_way(w.tags)
     AND NOT (c.way_id = ANY (mm.exclude_way_ids))
     AND CASE WHEN l.status IN ('closed', 'abandoned') THEN osm.is_old_way(w.tags)
              WHEN l.status = 'suspended' THEN true
              ELSE NOT osm.is_old_way(w.tags) END
     AND (c.bbox IS NULL
          OR ST_Intersects(ST_PointN(w.geom, ST_NPoints(w.geom) / 2 + 1),
                           ST_MakeEnvelope(c.bbox[1]::float8, c.bbox[2]::float8, c.bbox[3]::float8, c.bbox[4]::float8, 4326)))
), owner AS (
  SELECT DISTINCT ON (ok.way_id) ok.line_id, ok.way_id, ok.is_construction, ok.geom
    FROM ok ORDER BY ok.way_id, ok.priority, ok.line_id
)
SELECT owner.line_id, owner.way_id, owner.is_construction, owner.geom FROM owner
UNION ALL
SELECT o.line_id, o.way_id, o.is_construction, o.geom
  FROM ok o
  JOIN owner ow ON ow.way_id = o.way_id AND ow.line_id <> o.line_id
  JOIN line_osm_map m ON m.line_id = o.line_id AND ow.line_id = ANY (m.share_with);

-- 3) 개통 전 노선의 OSM 계획 선로(LG-5) — osm.v_plan_proposed_way(0060)와 같은 규칙을 노선 단위로.
--    지정(relation 구성 way · 선로 이름 · 선로 id) ∪ 자동(노선 이름 = 선로 이름, osm.norm_name). 안끼리 같은 선로를 가질 수 있다(공유).
CREATE VIEW osm.v_line_proposed_way AS
WITH pw AS (
  SELECT w.id, w.geom, w.tags->>'name' AS name, w.tags->>'name:ko' AS name_ko,
         osm.norm_name(w.tags->>'name') AS n1, osm.norm_name(w.tags->>'name:ko') AS n2
    FROM osm.way w
   WHERE osm.is_proposed_way(w.tags)
), pre AS (   -- 개통 전 노선(착공 전 + 공사 중 — OSM 이 공사 시작 뒤에도 계획 선로로 두는 경우가 있다)
  SELECT l.id, l.name_ko FROM line l WHERE l.deleted_at IS NULL AND (l.status IS NULL OR l.status = 'under_construction')
), m AS (
  SELECT m.* FROM line_osm_map m JOIN pre ON pre.id = m.line_id
), cand AS (
  SELECT m.line_id, w.id AS way_id, 'map_relation' AS source, w.geom, m.bbox, m.exclude_way_ids, 1 AS rk
    FROM m JOIN osm.relation_member rm ON rm.relation_id = ANY (m.relation_ids) JOIN pw w ON w.id = rm.way_id
  UNION ALL
  SELECT m.line_id, w.id, 'map_name', w.geom, m.bbox, m.exclude_way_ids, 2
    FROM m JOIN pw w ON w.name = ANY (m.way_names) OR w.name_ko = ANY (m.way_names)
  UNION ALL
  SELECT m.line_id, w.id, 'map_way', w.geom, NULL::numeric[], m.exclude_way_ids, 3
    FROM m JOIN pw w ON w.id = ANY (m.way_ids)
  UNION ALL
  SELECT pre.id, w.id, 'auto_name', w.geom, om.bbox, om.exclude_way_ids, 4
    FROM pre
    LEFT JOIN line_osm_map om ON om.line_id = pre.id
    JOIN pw w ON osm.norm_name(pre.name_ko) IN (w.n1, w.n2)
   WHERE coalesce(om.auto, true)
)
SELECT DISTINCT ON (line_id, way_id) line_id, way_id, source, geom
  FROM cand
 WHERE NOT (way_id = ANY (coalesce(exclude_way_ids, '{}')))
   AND (bbox IS NULL
        OR ST_Intersects(ST_PointN(geom, ST_NPoints(geom) / 2 + 1), ST_MakeEnvelope(bbox[1], bbox[2], bbox[3], bbox[4], 4326)))
 ORDER BY line_id, way_id, rk;

-- 4) 노선 자체 선형: 종류별로 모은다(같은 종류 여러 행 = 조각들)
CREATE VIEW v_line_own_geometry AS
SELECT g.line_id, g.kind,
       ST_Multi(ST_CollectionExtract(ST_Collect(g.geom ORDER BY g.id), 2))::geometry(MultiLineString, 4326) AS geom,
       min(g.accuracy_m) AS accuracy_m, (array_agg(g.source_id ORDER BY g.id DESC))[1] AS source_id
  FROM line_geometry g JOIN line l ON l.id = g.line_id AND l.deleted_at IS NULL
 WHERE g.deleted_at IS NULL AND g.geom IS NOT NULL
 GROUP BY g.line_id, g.kind;

-- 5) OSM 공사 선형 ∪ 자체 선형(0055 를 노선 단위로): 착공 전·공사 중 노선의 자체 선형(official 우선, 없으면 traced) 중
--    그 노선 OSM 선형과 그 노선을 만드는 계획의 기존 노선 구간(0052)에서 300m 밖 부분(500m 이상 조각).
--    계산이 무거워 물리화(refresh_derived)
CREATE MATERIALIZED VIEW mv_line_own_gap AS
WITH osm_pre AS (   -- 개통 전 노선의 OSM 선형(완공·공사 모두)
  SELECT g.line_id, ST_Collect(g.geom) AS geom
    FROM osm.v_line_geometry g JOIN line l ON l.id = g.line_id AND l.deleted_at IS NULL
   WHERE l.status IS NULL OR l.status = 'under_construction'
   GROUP BY g.line_id
), sec AS (   -- 이 노선을 만드는(대표·미탈락) 계획의 기존 노선 구간 — 공용 구간을 자체 선형으로 다시 그리지 않게(0055 와 같음)
  SELECT pl.line_id, ST_Collect(v.geom) AS geom
    FROM plan_line pl JOIN v_plan_line_section v ON v.plan_id = pl.plan_id
   WHERE pl.role IN ('new', 'extends') AND pl.is_representative AND pl.dropped_precision IS NULL
   GROUP BY pl.line_id
), own AS (
  SELECT DISTINCT ON (o.line_id) o.line_id, o.kind, o.geom
    FROM v_line_own_geometry o WHERE o.kind IN ('official', 'traced')
   ORDER BY o.line_id, CASE o.kind WHEN 'official' THEN 0 ELSE 1 END
), d AS (
  SELECT own.line_id, own.kind,
         ST_Difference(
           ST_Difference(own.geom, ST_Buffer(ST_ClipByBox2D(o.geom, ST_Expand(own.geom, 0.01))::geography, 300)::geometry),
           coalesce(ST_Buffer(ST_ClipByBox2D(sec.geom, ST_Expand(own.geom, 0.01))::geography, 300)::geometry,
                    ST_SetSRID('GEOMETRYCOLLECTION EMPTY'::geometry, 4326))) AS geom
    FROM own JOIN osm_pre o ON o.line_id = own.line_id
    LEFT JOIN sec ON sec.line_id = own.line_id
), pieces AS (
  SELECT d.line_id, d.kind, (ST_Dump(ST_CollectionExtract(d.geom, 2))).geom AS geom FROM d
)
SELECT line_id, kind, ST_Multi(ST_Collect(geom))::geometry(MultiLineString, 4326) AS geom
  FROM pieces
 WHERE ST_Length(geom::geography) >= 500
 GROUP BY line_id, kind;
CREATE UNIQUE INDEX mv_line_own_gap_pk ON mv_line_own_gap (line_id);

-- 6) 노선 표시 선형(LG-9): 후보 중 수동 지정(geometry_source, 후보가 있을 때만) → 기본 우선순위
--    OSM 완공 > OSM 공사 > 공식 좌표 > 도면 추출 > OSM 계획 선로 > 개략.
--    OSM 후보: 운영·휴업·폐선 노선 = 공사 아닌 OSM 선형(osm), 개통 전(착공 전·공사 중) 노선 = OSM 선형 전부(osm_construction —
--    시운전 중처럼 OSM 이 완공으로 그린 구간도, 0048). OSM 공사를 고르면 자체 선형의 OSM 밖 부분(mv_line_own_gap)을 더한다(0055).
CREATE VIEW v_line_shape AS
WITH l AS (
  SELECT l.id, l.status, l.geometry_source FROM line l WHERE l.deleted_at IS NULL
), cand AS (
  SELECT g.line_id, 'osm' AS source, g.geom, true AS odbl, NULL::integer AS accuracy_m, NULL::text AS source_id
    FROM osm.v_line_geometry g JOIN l ON l.id = g.line_id
   WHERE NOT g.is_construction AND l.status IN ('operating', 'suspended', 'closed')
  UNION ALL
  SELECT g.line_id, 'osm_construction', ST_Multi(ST_CollectionExtract(ST_Collect(g.geom), 2)), true, NULL, NULL
    FROM osm.v_line_geometry g JOIN l ON l.id = g.line_id
   WHERE l.status IS NULL OR l.status = 'under_construction'
   GROUP BY g.line_id
  UNION ALL
  SELECT o.line_id, o.kind, o.geom, false, o.accuracy_m, o.source_id FROM v_line_own_geometry o
  UNION ALL
  SELECT p.line_id, 'osm_proposed', ST_Multi(ST_CollectionExtract(ST_Collect(p.geom), 2)), true, NULL, NULL
    FROM osm.v_line_proposed_way p GROUP BY p.line_id
), pick AS (
  SELECT DISTINCT ON (c.line_id) c.*, (l.geometry_source IS NOT NULL AND l.geometry_source = c.source) AS manual
    FROM cand c JOIN l ON l.id = c.line_id
   ORDER BY c.line_id, (l.geometry_source IS NOT NULL AND l.geometry_source = c.source) DESC,
            array_position(ARRAY['osm', 'osm_construction', 'official', 'traced', 'osm_proposed', 'schematic'], c.source)
)
SELECT p.line_id, p.source AS quality, p.manual,
       (CASE WHEN p.source = 'osm_construction' AND gap.line_id IS NOT NULL
             THEN ST_Multi(ST_CollectionExtract(ST_Collect(p.geom, gap.geom), 2))
             ELSE p.geom END)::geometry(MultiLineString, 4326) AS geom,
       p.odbl, p.accuracy_m, p.source_id
  FROM pick p LEFT JOIN mv_line_own_gap gap ON gap.line_id = p.line_id;

-- 7) 계획 표시 선형(LG — 저장하지 않는 계산값): 대표·미탈락 만드는 노선(new·extends)의 노선 선형 합
--    + 공사 단계 개량 계획의 대상 노선 OSM 공사 선형(0049 유지) + 영향 노선 구간(0052).
--    품질 = 만드는 노선 중 가장 낮은 품질, 만드는 노선 선형이 없으면 구간·개량 공사로(osm_existing·osm_construction).
CREATE VIEW v_plan_shape_lg AS
WITH q(quality, rk) AS (
  VALUES ('schematic', 1), ('osm_proposed', 2), ('traced', 3), ('official', 4), ('osm_construction', 5), ('osm', 6)
), own AS (
  SELECT pl.plan_id, s.geom, s.odbl, q.rk
    FROM plan_line pl
    JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
    JOIN v_line_shape s ON s.line_id = pl.line_id
    JOIN q ON q.quality = s.quality
   WHERE pl.role IN ('new', 'extends') AND pl.is_representative AND pl.dropped_precision IS NULL
), own_agg AS (
  SELECT plan_id, min(rk) AS rk, bool_or(odbl) AS odbl, ST_Collect(geom) AS geom FROM own GROUP BY plan_id
), upg AS (
  SELECT pl.plan_id, ST_Collect(g.geom) AS geom
    FROM plan_line pl
    JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
    JOIN osm.v_line_geometry g ON g.line_id = pl.line_id AND g.is_construction
   WHERE pl.role = 'upgrades'
     AND EXISTS (SELECT 1 FROM v_plan_stage st WHERE st.plan_id = pl.plan_id AND st.stage = 'construction')
   GROUP BY pl.plan_id
), sec AS (
  SELECT plan_id, ST_Collect(geom) AS geom FROM v_plan_line_section GROUP BY plan_id
)
SELECT p.id AS plan_id,
       CASE WHEN a.plan_id IS NOT NULL THEN (SELECT q.quality FROM q WHERE q.rk = a.rk)
            WHEN u.plan_id IS NOT NULL THEN 'osm_construction'
            ELSE 'osm_existing' END AS quality,
       ST_Multi(ST_CollectionExtract(ST_Collect(ARRAY[a.geom, u.geom, s.geom]), 2))::geometry(MultiLineString, 4326) AS geom,
       (coalesce(a.odbl, false) OR u.plan_id IS NOT NULL OR s.plan_id IS NOT NULL) AS odbl
  FROM plan p
  LEFT JOIN own_agg a ON a.plan_id = p.id
  LEFT JOIN upg u ON u.plan_id = p.id
  LEFT JOIN sec s ON s.plan_id = p.id
 WHERE p.deleted_at IS NULL AND (a.plan_id IS NOT NULL OR u.plan_id IS NOT NULL OR s.plan_id IS NOT NULL);

-- 8) 계획의 역(LG-8 — plan_station 대신): 대표·미탈락 만드는 노선의 정거장 역 그룹 + 역 단독 사업(개량 연결의 시작 = 끝 정거장).
--    role = 역 그룹 상태가 운영·휴업이면 existing, 그 밖(계획·공사 중·계획 폐기) new
CREATE VIEW v_plan_station AS
SELECT DISTINCT ON (x.plan_id, x.station_id) x.plan_id, x.station_id,
       CASE WHEN vs.status IN ('operating', 'suspended') THEN 'existing' ELSE 'new' END AS role
  FROM (SELECT pl.plan_id, ls.station_id
          FROM plan_line pl
          JOIN line_station ls ON ls.line_id = pl.line_id AND ls.deleted_at IS NULL
         WHERE pl.role IN ('new', 'extends') AND pl.is_representative AND pl.dropped_precision IS NULL
        UNION
        SELECT pl.plan_id, ls.station_id
          FROM plan_line pl JOIN line_station ls ON ls.id = pl.from_line_station_id AND ls.deleted_at IS NULL
         WHERE pl.role = 'upgrades' AND pl.from_line_station_id = pl.to_line_station_id) x
  JOIN plan p ON p.id = x.plan_id AND p.deleted_at IS NULL
  JOIN station s ON s.id = x.station_id AND s.deleted_at IS NULL
  LEFT JOIN v_station_status vs ON vs.station_id = x.station_id
 ORDER BY x.plan_id, x.station_id;

CREATE OR REPLACE FUNCTION refresh_derived() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_search;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_station;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_line;
  -- 운행 계통 선형은 역 점(mv_map_station)을 쓴다 → 그 뒤
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_service_segment;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_service_geometry;
  -- 계획 자체 선형의 OSM 밖 부분은 기존 노선 구간(mv_map_line)을 쓴다 → 그 뒤(0055)
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_plan_own_gap;
  -- 역 그룹 ↔ OSM 역 대응(0059)
  REFRESH MATERIALIZED VIEW CONCURRENTLY osm.mv_station_feature;
  -- 목록 요약(0062): 계획 선형은 mv_plan_own_gap 을 쓴다 → 그 뒤
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_plan_shape_quality;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_line_plan_shape_quality;
  REFRESH MATERIALIZED VIEW CONCURRENTLY osm.mv_line_geometry_kind;
  -- LG(0064): 노선 자체 선형의 OSM 밖 부분
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_line_own_gap;
END $$;
