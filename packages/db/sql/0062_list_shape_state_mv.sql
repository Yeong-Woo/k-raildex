-- 0062 관리 앱 목록 속도(성능 — 결정 아님): 계획·노선 목록의 한눈에 보기 열·필터와 품질 고르기 목록이 행마다
-- v_plan_shape(전체 약 0.8초)·v_line_plan_shape(약 0.5초)·osm.v_line_geometry(약 0.15초)를 상관 하위 질의로 다시 계산해 계획 목록 4.7초,
-- 노선 목록 0.9초(선형 필터 2.7초, 노선 필터 드롭다운 500건 1.1초), 계획 고르기 목록 3.3초가 걸렸다.
-- → 목록에 필요한 요약(선형 품질·OSM 선형 유무)만 물리화한다. 선형(geom)은 담지 않는다(지도·편집기·공개 사이트는 계속 계산 뷰).
-- refresh_derived(worker, 데이터 변경 2초 디바운스)가 갱신하므로 목록의 선형 열은 몇 초 뒤 반영된다(0059 역 그룹 OSM 대응과 같음).

-- 계획 표시 선형 품질(v_plan_shape 요약)
CREATE MATERIALIZED VIEW mv_plan_shape_quality AS
SELECT plan_id, quality, odbl FROM v_plan_shape WHERE plan_id IS NOT NULL;
CREATE UNIQUE INDEX mv_plan_shape_quality_pk ON mv_plan_shape_quality (plan_id);

-- 공사 중 노선의 계획 선형 품질(v_line_plan_shape 요약, 품질 규칙 X-construction-no-geometry)
CREATE MATERIALIZED VIEW mv_line_plan_shape_quality AS
SELECT DISTINCT line_id, plan_id, quality FROM v_line_plan_shape WHERE line_id IS NOT NULL AND plan_id IS NOT NULL;
CREATE UNIQUE INDEX mv_line_plan_shape_quality_pk ON mv_line_plan_shape_quality (line_id, plan_id, quality);

-- 노선 OSM 선형 유무(osm.v_line_geometry 요약 — 좌표 없음)
CREATE MATERIALIZED VIEW osm.mv_line_geometry_kind AS
SELECT line_id, bool_or(NOT is_construction) AS has_osm, bool_or(is_construction) AS has_construction
  FROM osm.v_line_geometry WHERE line_id IS NOT NULL GROUP BY line_id;
CREATE UNIQUE INDEX mv_line_geometry_kind_pk ON osm.mv_line_geometry_kind (line_id);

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
END $$;
