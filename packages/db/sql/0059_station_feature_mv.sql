-- 0059 역 그룹 ↔ OSM 역 대응 물리화(0058 후속): osm.v_station_feature 는 전체 계산에 약 4초(이름 정규화 × 거리)라
-- 목록 한눈에 보기(행마다)·필터에 그대로 쓸 수 없다. 계산 뷰를 v_station_feature_calc 로 두고 결과를 osm.mv_station_feature 에
-- 물리화한다. osm.v_station_feature 는 같은 열의 얇은 뷰. refresh_derived(데이터 변경 뒤 worker 가 2초 디바운스로 실행)가 갱신하므로
-- 대응 규칙(station_osm_map)을 고친 결과는 몇 초 뒤 반영된다. 시설 대응(v_facility_feature)은 빨라서(0.1초) 그대로 둔다.
ALTER VIEW osm.v_station_feature RENAME TO v_station_feature_calc;

CREATE MATERIALIZED VIEW osm.mv_station_feature AS SELECT * FROM osm.v_station_feature_calc;
CREATE UNIQUE INDEX mv_station_feature_pk ON osm.mv_station_feature (station_id, osm_type, osm_id);
CREATE INDEX mv_station_feature_ref_idx ON osm.mv_station_feature (osm_type, osm_id);

CREATE VIEW osm.v_station_feature AS
SELECT station_id, osm_type, osm_id, ref, source, kind, name, distance_m, geom FROM osm.mv_station_feature;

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
END $$;
