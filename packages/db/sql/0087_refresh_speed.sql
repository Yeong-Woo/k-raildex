-- 0087: 파생 갱신 속도 — 2026-12-03 (품질 검토 F-1 ①·F-3·F-6)
--
-- 1) osm.v_line_station_feature_calc: refresh_derived() 40초 가운데 34초가 이 뷰였다(운영 자료, 정거장 2,298 × OSM 객체 9,564).
--    - 거리 조건(ST_DWithin geography) 앞에 geometry 경계 상자 조건을 둬 공간 색인(osm_feature_geom_idx)을 탄다.
--    - 객체 이름 CTE(fn)를 펼친다(NOT MATERIALIZED) — 구체화하면 색인을 못 쓴다.
--    - 지정 대응(map_ref)은 모든 쌍을 비교하지 않고 feature_refs 를 풀어 기본 키로 잇는다.
--    결과는 그대로다(운영 자료 8,698행을 고치기 전 정의와 EXCEPT 양방향 0행으로 확인). 시간 34.4초 → 1.8초.
-- 2) refresh_derived()·refresh_trip_path() 끝에 갱신한 구체화 뷰를 ANALYZE(계획 통계가 없었다). 이 파일 끝에서 전체 ANALYZE 한 번.
-- 3) 유일 색인과 열이 겹치는 색인 3개 삭제.
-- 4) 질의 통계 확장(pg_stat_statements, F-5). 서버가 shared_preload_libraries 로 싣고 있어야 값이 쌓인다(docker/compose.dev.yml).

CREATE OR REPLACE VIEW osm.v_line_station_feature_calc AS
WITH st AS (
  SELECT x.id AS line_station_id, x.station_id, x.line_id, p.geom, p.coord_basis,
         coalesce(m.feature_refs, '{}') AS feature_refs, coalesce(m.exclude_refs, '{}') AS exclude_refs,
         coalesce(m.auto, true) AS auto,
         coalesce(m.radius_m, CASE WHEN p.coord_basis IS NULL THEN 500 ELSE 3000 END) AS radius_m, m.names,
         -- 반경을 넉넉히 덮는 경계 상자(도 단위) — 1° 는 위도 약 111km, 경도는 북위 44° 에서도 80km 이상
         ST_Expand(p.geom::geometry, coalesce(m.radius_m, CASE WHEN p.coord_basis IS NULL THEN 500 ELSE 3000 END) / 80000.0) AS bbox
    FROM line_station x
    JOIN v_line_station_point p ON p.line_station_id = x.id
    JOIN station s ON s.id = x.station_id AND s.deleted_at IS NULL
    LEFT JOIN line_station_osm_map m ON m.line_station_id = x.id
   WHERE x.deleted_at IS NULL
), nm AS (
  SELECT DISTINCT st.line_station_id, osm.norm_station_name(n) AS n FROM st CROSS JOIN LATERAL (
    SELECT s.name_ko FROM station s WHERE s.id = st.station_id
    UNION SELECT x.name_ko FROM line_station x WHERE x.id = st.line_station_id AND x.name_ko IS NOT NULL
    UNION SELECT e.name FROM entity_name e WHERE e.entity_id IN (st.station_id, st.line_station_id) AND e.lang = 'ko'
    UNION SELECT unnest(coalesce(st.names, '{}'))) AS x(n)
), fn AS NOT MATERIALIZED (   -- 객체 이름(정규화). 세 갈래가 각자 osm.feature 의 공간 색인을 타도록 펼친다
  SELECT f.osm_type, f.osm_id, f.kind, f.geom,
         ARRAY[osm.norm_station_name(f.tags->>'name'), osm.norm_station_name(f.tags->>'name:ko'),
               osm.norm_station_name(f.tags->>'old_name')] AS names,
         (f.tags->>'name') IS NULL AND (f.tags->>'name:ko') IS NULL AS nameless
    FROM osm.feature f
), cand AS (
  SELECT st.line_station_id, f.osm_type, f.osm_id, 'map_ref'::text AS source, 1 AS rk
    FROM st CROSS JOIN LATERAL unnest(st.feature_refs) AS r(ref)   -- 'n123' 꼴(CHECK osm.is_ref_array)
    JOIN osm.feature f ON f.osm_type = left(r.ref, 1)::char(1) AND f.osm_id = substr(r.ref, 2)::bigint
  UNION ALL
  -- 그 노선 OSM relation 의 정차 구성원
  SELECT st.line_station_id, f.osm_type, f.osm_id, 'route_stop', 2
    FROM st
    JOIN line_osm_map lm ON lm.line_id = st.line_id
    JOIN osm.route_stop rs ON rs.relation_id = ANY (lm.relation_ids)
    JOIN fn f ON f.osm_type = rs.osm_type AND f.osm_id = rs.osm_id
   WHERE st.auto AND st.geom IS NOT NULL AND f.geom && st.bbox AND ST_DWithin(f.geom::geography, st.geom, st.radius_m)
     AND (EXISTS (SELECT 1 FROM nm WHERE nm.line_station_id = st.line_station_id AND nm.n IS NOT NULL AND nm.n = ANY (f.names))
          OR (f.nameless AND ST_DWithin(f.geom::geography, st.geom, least(st.radius_m, 150))))
  UNION ALL
  -- 그 노선에 배정된 OSM 선로 가까이의 정차 위치·승강장
  SELECT st.line_station_id, f.osm_type, f.osm_id, 'line_stop', 3
    FROM st
    JOIN fn f ON f.kind IN ('stop_position', 'platform') AND st.geom IS NOT NULL
             AND f.geom && st.bbox AND ST_DWithin(f.geom::geography, st.geom, st.radius_m)
   WHERE st.auto
     AND (EXISTS (SELECT 1 FROM nm WHERE nm.line_station_id = st.line_station_id AND nm.n IS NOT NULL AND nm.n = ANY (f.names))
          OR (f.nameless AND ST_DWithin(f.geom::geography, st.geom, least(st.radius_m, 150))))
     AND EXISTS (SELECT 1 FROM osm.v_line_way w WHERE w.line_id = st.line_id AND w.geom && ST_Expand(f.geom, 50 / 80000.0)
                    AND ST_DWithin(w.geom::geography, f.geom::geography, 50))
  UNION ALL
  -- 역 묶음·역 종류 객체(이름·반경)
  SELECT st.line_station_id, f.osm_type, f.osm_id, CASE WHEN f.kind = 'stop_area' THEN 'stop_area' ELSE 'auto_name' END,
         CASE WHEN f.kind = 'stop_area' THEN 4 ELSE 5 END
    FROM st
    JOIN fn f ON f.kind IN ('station', 'halt', 'tram_stop', 'station_construction', 'station_proposed', 'station_disused', 'stop_area')
             AND st.geom IS NOT NULL AND f.geom && st.bbox AND ST_DWithin(f.geom::geography, st.geom, st.radius_m)
   WHERE st.auto
     AND EXISTS (SELECT 1 FROM nm WHERE nm.line_station_id = st.line_station_id AND nm.n IS NOT NULL AND nm.n = ANY (f.names))
)
SELECT DISTINCT ON (c.line_station_id, c.osm_type, c.osm_id)
       c.line_station_id, st.station_id, c.osm_type, c.osm_id, osm.feature_ref(c.osm_type, c.osm_id) AS ref, c.source, f.kind,
       coalesce(f.tags->>'name', f.tags->>'name:ko') AS name,
       CASE WHEN st.geom IS NULL THEN NULL ELSE round(ST_Distance(f.geom::geography, st.geom))::int END AS distance_m,
       f.geom
  FROM cand c
  JOIN st ON st.line_station_id = c.line_station_id
  JOIN osm.feature f ON f.osm_type = c.osm_type AND f.osm_id = c.osm_id
 WHERE NOT (osm.feature_ref(c.osm_type, c.osm_id) = ANY (st.exclude_refs))
 ORDER BY c.line_station_id, c.osm_type, c.osm_id, c.rk;;

CREATE OR REPLACE FUNCTION refresh_derived() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_search;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_stop;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_station;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_line;
  -- 운행 노선 선형은 정거장 점(mv_map_stop)을 쓴다 → 그 뒤
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_service_segment;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_service_geometry;
  -- 정거장 ↔ OSM 객체(0072) → 역 그룹 대응(0059)
  REFRESH MATERIALIZED VIEW CONCURRENTLY osm.mv_line_station_feature;
  REFRESH MATERIALIZED VIEW CONCURRENTLY osm.mv_station_feature;
  -- 노선 자체 선형의 OSM 밖 부분(0064) — 기존 노선 구간(mv_map_line)을 쓴다 → 그 뒤
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_line_own_gap;
  -- 목록 요약(0062·0066): 노선 선형 → 계획 선형(노선 선형의 합)
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_line_shape_quality;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_plan_shape_quality;
  REFRESH MATERIALIZED VIEW CONCURRENTLY osm.mv_line_geometry_kind;
  -- 계획 통계(0087)
  ANALYZE mv_search, mv_map_stop, mv_map_station, mv_map_line, mv_service_segment, mv_service_geometry, osm.mv_line_station_feature, osm.mv_station_feature, mv_line_own_gap, mv_line_shape_quality, mv_plan_shape_quality, osm.mv_line_geometry_kind;
END $$;

CREATE OR REPLACE FUNCTION refresh_trip_path() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_path;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_superseded;
  ANALYZE mv_trip_path, mv_trip_superseded;
END $$;

-- line_station_seq_uniq (line_id, seq) 와 열이 같다
DROP INDEX line_station_line_idx;
-- 유일 색인 entity_name_entity_id_name_kind_lang_key 의 앞 열
DROP INDEX entity_name_entity_idx;
-- 유일 색인 external_ref_system_code_entity_id_key 의 앞 두 열
DROP INDEX external_ref_code_idx;

CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

ANALYZE;
