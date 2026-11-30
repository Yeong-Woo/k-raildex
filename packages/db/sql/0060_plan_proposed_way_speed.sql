-- 0060 osm.v_plan_proposed_way 속도(0058 후속): 0058 의 이름 자동 대응이 OSM way 전체(약 2.2만)에 이름 정규화를 돌려 1초 가까이 걸렸고,
-- 이 뷰를 쓰는 계획 선형(v_plan_osm_construction·v_plan_shape)·노선 목록·휴지통이 수 초씩 느려졌다.
-- → 계획 선로·공사 중 선로를 먼저 골라(CTE) 그 안에서만 이름·relation 을 맞춘다. 결과는 0058 과 같다.
-- 실제 병목은 JIT 컴파일이었다: PostGIS 뷰의 비용 추정이 커서(수천만) 매 질의 JIT(최적화·인라인)가 켜져 0.7초씩 컴파일했다
-- (v_plan_shape 4.4초 → JIT 끔 0.8초, 이 뷰 0.8초 → 0.07초). 이 DB 의 질의는 짧은 OLTP·뷰 조회라 JIT 이득이 없어 DB 기본값으로 끈다
-- (새 연결부터). 대량 분석이 필요하면 그 세션에서 SET jit = on.
DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET jit = off', current_database()); END $$;
CREATE OR REPLACE VIEW osm.v_plan_proposed_way AS
WITH pw AS (   -- 계획 선로(약 60)·공사 중 선로(약 400)만
  SELECT w.id, w.geom, w.is_construction, osm.is_proposed_way(w.tags) AS proposed,
         w.tags->>'name' AS name, w.tags->>'name:ko' AS name_ko,
         osm.norm_name(w.tags->>'name') AS n1, osm.norm_name(w.tags->>'name:ko') AS n2
    FROM osm.way w
   WHERE osm.is_proposed_way(w.tags) OR w.is_construction
), m AS (
  SELECT m.* FROM plan_osm_map m JOIN plan p ON p.id = m.plan_id AND p.deleted_at IS NULL
), cand AS (
  SELECT m.plan_id, w.id AS way_id, 'map_relation' AS source, w.geom, w.is_construction, m.bbox, m.exclude_way_ids, 1 AS rk
    FROM m JOIN osm.relation_member rm ON rm.relation_id = ANY (m.relation_ids)
    JOIN pw w ON w.id = rm.way_id AND (w.proposed OR (m.include_construction AND w.is_construction))
  UNION ALL
  SELECT m.plan_id, w.id, 'map_name', w.geom, w.is_construction, m.bbox, m.exclude_way_ids, 2
    FROM m JOIN pw w ON (w.name = ANY (m.way_names) OR w.name_ko = ANY (m.way_names))
                    AND (w.proposed OR (m.include_construction AND w.is_construction))
  UNION ALL
  -- 개별 지정 way 는 계획 선로가 아니어도 받는다(OSM 이 계획 선로를 다른 태그로 그린 경우)
  SELECT m.plan_id, w.id, 'map_way', w.geom, w.is_construction, NULL::numeric[], m.exclude_way_ids, 3
    FROM m JOIN osm.way w ON w.id = ANY (m.way_ids)
  UNION ALL
  SELECT p.id, w.id, 'auto_name', w.geom, w.is_construction, om.bbox, om.exclude_way_ids, 4
    FROM plan p
    LEFT JOIN plan_osm_map om ON om.plan_id = p.id
    JOIN pw w ON w.proposed AND osm.norm_name(p.name_ko) IN (w.n1, w.n2)
   WHERE p.deleted_at IS NULL AND coalesce(om.auto, true)
     AND NOT EXISTS (SELECT 1 FROM v_plan_stage st WHERE st.plan_id = p.id AND st.stage IN ('opened', 'abandoned'))
)
SELECT DISTINCT ON (plan_id, way_id) plan_id, way_id, source, geom, is_construction
  FROM cand
 WHERE NOT (way_id = ANY (coalesce(exclude_way_ids, '{}')))
   AND (bbox IS NULL
        OR ST_Intersects(ST_PointN(geom, ST_NPoints(geom) / 2 + 1), ST_MakeEnvelope(bbox[1], bbox[2], bbox[3], bbox[4], 4326)))
 ORDER BY plan_id, way_id, rk;
