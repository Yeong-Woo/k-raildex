-- 0088: 열차별 정차 요약을 구체화 — 2026-12-03 (품질 검토 F-2)
--
-- v_train_trip 의 ends(열차마다 첫·끝 정거장, 첫·끝 시각, 정차 수, 정차 정거장 목록)는 조회할 때마다
-- train_trip_stop 전체(운영 자료 103만 행)를 집계했다(약 0.4초 — 운행 노선 상세·역 그룹 시간표·관리 앱 열차 목록이 모두 이 비용).
-- 열차 시간표는 수집기만 쓰고(Q98 A) 쓴 뒤 refresh_trip_path() 를 부르므로, 같은 때 갱신하는 구체화 뷰로 뺀다.
-- v_train_trip 의 열과 값은 그대로다.

CREATE MATERIALIZED VIEW mv_trip_ends AS
SELECT s.trip_id,
       (array_agg(s.line_station_id ORDER BY s.seq) FILTER (WHERE s.stops))[1] AS first_ls,
       (array_agg(s.line_station_id ORDER BY s.seq DESC) FILTER (WHERE s.stops))[1] AS last_ls,
       min(coalesce(s.dep_sec, s.arr_sec)) AS first_sec,
       max(coalesce(s.arr_sec, s.dep_sec)) AS last_sec,
       count(*) FILTER (WHERE s.stops) AS stop_count,
       array_agg(s.line_station_id ORDER BY s.seq) FILTER (WHERE s.stops) AS stop_ls_ids
  FROM train_trip_stop s
 GROUP BY s.trip_id;
CREATE UNIQUE INDEX mv_trip_ends_pk ON mv_trip_ends (trip_id);

CREATE OR REPLACE VIEW v_train_trip AS
SELECT t.id AS trip_id, t.edition_id, t.operator_id, t.train_no, t.service_id, t.via_service_ids, t.train_class_id,
       t.rolling_stock_model_id, t.run_type, t.days, t.special_days, t.days_raw,
       e.first_ls AS origin_line_station_id, e.last_ls AS dest_line_station_id,
       fo.station_id AS origin_station_id, fd.station_id AS dest_station_id,
       e.first_sec, e.last_sec, e.stop_count, e.stop_ls_ids,
       CASE WHEN up.station_id IS NOT NULL AND up.station_id = fd.station_id THEN 'up'
            WHEN up.station_id IS NOT NULL AND up.station_id = fo.station_id THEN 'down'
            ELSE coalesce(t.direction, 'unknown') END AS service_direction
  FROM train_trip t
  LEFT JOIN mv_trip_ends e ON e.trip_id = t.id
  LEFT JOIN line_station fo ON fo.id = e.first_ls
  LEFT JOIN line_station fd ON fd.id = e.last_ls
  LEFT JOIN service sv ON sv.id = t.service_id
  LEFT JOIN line_station up ON up.id = sv.up_line_station_id;

-- 정차 요약 → 경로 → 밀려난 열차(앞의 것을 뒤가 읽는다)
CREATE OR REPLACE FUNCTION refresh_trip_path() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_ends;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_path;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_superseded;
  ANALYZE mv_trip_ends, mv_trip_path, mv_trip_superseded;
END $$;
