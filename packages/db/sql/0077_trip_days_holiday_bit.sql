-- 0077 운행일 = 요일 비트 + 공휴일 비트(2026-12-01 사용자 지시 — ST-35 고침).
-- 공휴일 "날짜"는 알 필요가 없다(달력 없음). 하지만 시간표는 평일·토요일·일요일/공휴일로 나뉘므로 공휴일은 운행일의 한 칸이다:
-- train_trip.days = 월 1 · 화 2 · 수 4 · 목 8 · 금 16 · 토 32 · 일 64 · **공휴일 128**. holiday_rule 열은 없앤다.
-- 요일 구분(codes.dayType): weekday 평일 = days & 31 · saturday 토요일 = days & 32 · holiday 휴일(일요일/공휴일) = days & 192.
-- 예: 평일 31 · 토요일 32 · 일요일/공휴일 192 · 휴일 224 · 토요일+공휴일 160 · 매일 255.

DROP VIEW v_service_route;
DROP VIEW v_train_trip;
ALTER TABLE train_trip DROP COLUMN holiday_rule;
ALTER TABLE train_trip DROP CONSTRAINT train_trip_days_check;
ALTER TABLE train_trip ADD CONSTRAINT train_trip_days_check CHECK (days BETWEEN 0 AND 255);
COMMENT ON COLUMN train_trip.days IS '운행일 비트: 월 1 화 2 수 4 목 8 금 16 토 32 일 64 공휴일 128(0077)';

CREATE VIEW v_train_trip AS
WITH ends AS (
  SELECT s.trip_id,
         (array_agg(s.line_station_id ORDER BY s.seq) FILTER (WHERE s.stops))[1] AS first_ls,
         (array_agg(s.line_station_id ORDER BY s.seq DESC) FILTER (WHERE s.stops))[1] AS last_ls,
         min(coalesce(s.dep_sec, s.arr_sec)) AS first_sec,
         max(coalesce(s.arr_sec, s.dep_sec)) AS last_sec,
         count(*) FILTER (WHERE s.stops) AS stop_count,
         array_agg(s.line_station_id ORDER BY s.seq) FILTER (WHERE s.stops) AS stop_ls_ids
    FROM train_trip_stop s GROUP BY s.trip_id
)
SELECT t.id AS trip_id, t.edition_id, t.operator_id, t.train_no, t.service_id, t.via_service_ids, t.train_class_id,
       t.rolling_stock_model_id, t.run_type, t.days, t.special_days, t.days_raw,
       e.first_ls AS origin_line_station_id, e.last_ls AS dest_line_station_id,
       fo.station_id AS origin_station_id, fd.station_id AS dest_station_id,
       e.first_sec, e.last_sec, e.stop_count, e.stop_ls_ids,
       CASE
         WHEN up.station_id IS NOT NULL AND up.station_id = fd.station_id THEN 'up'      -- 상행 방면 정거장(ST-26)이 종점
         WHEN up.station_id IS NOT NULL AND up.station_id = fo.station_id THEN 'down'    -- 기점
         ELSE coalesce(t.direction, 'unknown')                                          -- 자료 방향
       END AS service_direction
  FROM train_trip t
  LEFT JOIN ends e ON e.trip_id = t.id
  LEFT JOIN line_station fo ON fo.id = e.first_ls
  LEFT JOIN line_station fd ON fd.id = e.last_ls
  LEFT JOIN service sv ON sv.id = t.service_id
  LEFT JOIN line_station up ON up.id = sv.up_line_station_id;

CREATE VIEW v_service_route AS
WITH cur AS (
  SELECT v.*, coalesce(p.path_key, '') AS path_key, coalesce(p.line_ids, '{}') AS line_ids
    FROM v_train_trip v
    JOIN v_timetable_edition_current ce ON ce.id = v.edition_id
    LEFT JOIN mv_trip_path p ON p.trip_id = v.trip_id
   WHERE v.service_id IS NOT NULL AND v.origin_station_id IS NOT NULL AND v.dest_station_id IS NOT NULL
), r AS (
  SELECT c.service_id, c.service_direction AS direction, c.origin_station_id, c.dest_station_id, c.run_type, c.path_key,
         count(*)::int AS trip_count,
         count(*) FILTER (WHERE c.days & 31 <> 0)::int AS weekday_trip_count,
         count(*) FILTER (WHERE c.days & 32 <> 0)::int AS saturday_trip_count,
         count(*) FILTER (WHERE c.days & 192 <> 0)::int AS holiday_trip_count,
         min(c.first_sec) AS first_sec, max(c.first_sec) AS last_sec,
         array_agg(DISTINCT c.train_class_id) FILTER (WHERE c.train_class_id IS NOT NULL) AS train_class_ids,
         min(c.trip_id) AS rep_trip_id
    FROM cur c
   GROUP BY c.service_id, c.service_direction, c.origin_station_id, c.dest_station_id, c.run_type, c.path_key
), major AS (   -- 같은 계통·방향·기점·종점·유형에서 열차가 가장 많은 경로 = 기본 경로
  SELECT DISTINCT ON (service_id, direction, origin_station_id, dest_station_id, run_type)
         service_id, direction, origin_station_id, dest_station_id, run_type, path_key, rep_trip_id
    FROM r ORDER BY service_id, direction, origin_station_id, dest_station_id, run_type, trip_count DESC, path_key
), major_stations AS (
  SELECT m.service_id, m.direction, m.origin_station_id, m.dest_station_id, m.run_type,
         array_agg(DISTINCT ls.station_id) AS station_ids
    FROM major m
    JOIN cur c ON c.service_id = m.service_id AND c.service_direction = m.direction AND c.origin_station_id = m.origin_station_id
              AND c.dest_station_id = m.dest_station_id AND c.run_type = m.run_type AND c.path_key = m.path_key
    CROSS JOIN LATERAL unnest(c.stop_ls_ids) AS u(ls_id)
    JOIN line_station ls ON ls.id = u.ls_id
   GROUP BY m.service_id, m.direction, m.origin_station_id, m.dest_station_id, m.run_type
)
SELECT r.service_id, r.direction, r.origin_station_id, r.dest_station_id, r.run_type, r.path_key,
       r.trip_count, r.weekday_trip_count, r.saturday_trip_count, r.holiday_trip_count, r.first_sec, r.last_sec, r.train_class_ids,
       coalesce(rp.line_ids, '{}') AS line_ids, r.rep_trip_id,
       (r.path_key = m.path_key) AS is_major_path,
       so.name_ko AS origin_name, sd.name_ko AS dest_name,
       -- 같은 방향·종점·유형에 기점이 둘 이상이면 이름에 "(기점발)"(ST-16)
       (count(*) OVER (PARTITION BY r.service_id, r.direction, r.dest_station_id, r.run_type, r.path_key) > 1) AS origin_qualify,
       -- 경로 이름(ST-32): 기본 경로가 아니면 기본 경로에 없는 첫 정차역, 없으면 기본 경로에 없는 첫 노선
       CASE WHEN r.path_key = m.path_key THEN NULL ELSE coalesce(
         (SELECT st.name_ko FROM train_trip_stop x JOIN line_station xl ON xl.id = x.line_station_id
            JOIN station st ON st.id = xl.station_id
           WHERE x.trip_id = r.rep_trip_id AND x.stops AND NOT (xl.station_id = ANY (ms.station_ids))
           ORDER BY x.seq LIMIT 1),
         (SELECT l.name_ko FROM unnest(rp.line_ids) WITH ORDINALITY AS u(line_id, n) JOIN line l ON l.id = u.line_id
           WHERE NOT (u.line_id = ANY (coalesce(mp.line_ids, '{}'))) ORDER BY u.n LIMIT 1)) END AS via_name,
       CASE WHEN r.path_key = m.path_key THEN NULL
            WHEN EXISTS (SELECT 1 FROM train_trip_stop x JOIN line_station xl ON xl.id = x.line_station_id
                          WHERE x.trip_id = r.rep_trip_id AND x.stops AND NOT (xl.station_id = ANY (ms.station_ids))) THEN 'station'
            ELSE 'line' END AS via_kind,
       l.name_ko AS label_ko, l.name_en AS label_en, l.ord AS label_ord
  FROM r
  JOIN major m ON m.service_id = r.service_id AND m.direction = r.direction AND m.origin_station_id = r.origin_station_id
              AND m.dest_station_id = r.dest_station_id AND m.run_type = r.run_type
  LEFT JOIN major_stations ms ON ms.service_id = r.service_id AND ms.direction = r.direction
              AND ms.origin_station_id = r.origin_station_id AND ms.dest_station_id = r.dest_station_id AND ms.run_type = r.run_type
  LEFT JOIN mv_trip_path rp ON rp.trip_id = r.rep_trip_id
  LEFT JOIN mv_trip_path mp ON mp.trip_id = m.rep_trip_id
  JOIN station so ON so.id = r.origin_station_id
  JOIN station sd ON sd.id = r.dest_station_id
  -- 이름: 경로 키가 같은 것, 없으면 경로 키가 빈 이름을 기본 경로에(ST-32)
  LEFT JOIN LATERAL (
    SELECT x.name_ko, x.name_en, x.ord FROM service_route_label x
     WHERE x.service_id = r.service_id AND x.direction = r.direction AND x.origin_station_id = r.origin_station_id
       AND x.dest_station_id = r.dest_station_id AND x.run_type = r.run_type
       AND (x.path_key = r.path_key OR (x.path_key = '' AND r.path_key = m.path_key))
     ORDER BY (x.path_key = r.path_key) DESC LIMIT 1
  ) l ON true;

-- 요일 구분별 열차 운행(역 시간표·운행구간 — 공휴일 날짜는 계산하지 않는다)
CREATE FUNCTION trips_for_day_type(day_type text) RETURNS SETOF bigint
LANGUAGE sql STABLE AS $$
  SELECT t.id FROM train_trip t
    JOIN v_timetable_edition_current e ON e.id = t.edition_id
   WHERE t.days & CASE day_type WHEN 'weekday' THEN 31 WHEN 'saturday' THEN 32 WHEN 'holiday' THEN 192 ELSE 0 END <> 0
$$;
