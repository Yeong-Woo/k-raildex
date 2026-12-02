-- 0080 같은 열차가 여러 판에 있으면 최신 자료만(2026-12-02 사용자 결정 — ST-24 를 읽기에 적용).
-- 직통 열차는 두 기관 자료에 모두 실린다(서울교통공사 시각표의 K 열차 = 코레일 운행정보의 같은 열차). 판 범위가 달라 둘 다
-- "현재 판"이 되므로, 같은 (운영기관, 열차번호)에 운행일이 겹치는 운행이 다른 판에 있고 그 판의 자료 기준일
-- (data_as_of, 없으면 valid_from)이 더 늦으면 이 운행은 밀려난 것으로 본다(기준일이 같으면 판 id 가 큰 쪽이 남는다).
-- 유효 기간이 겹치는 판끼리만 비교한다. 구체화 뷰 — 시간표 writer 가 refresh_trip_path() 로 경로와 함께 갱신한다.

CREATE MATERIALIZED VIEW mv_trip_superseded AS
SELECT DISTINCT a.id AS trip_id
  FROM train_trip a
  JOIN timetable_edition ea ON ea.id = a.edition_id
  JOIN train_trip b ON b.operator_id = a.operator_id AND b.train_no = a.train_no AND b.edition_id <> a.edition_id
                   AND b.days & a.days <> 0
  JOIN timetable_edition eb ON eb.id = b.edition_id
 WHERE (ea.valid_to IS NULL OR ea.valid_to >= eb.valid_from) AND (eb.valid_to IS NULL OR eb.valid_to >= ea.valid_from)
   AND (coalesce(eb.data_as_of, eb.valid_from), eb.id) > (coalesce(ea.data_as_of, ea.valid_from), ea.id);
CREATE UNIQUE INDEX mv_trip_superseded_pk ON mv_trip_superseded (trip_id);

CREATE OR REPLACE FUNCTION refresh_trip_path() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_path;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_superseded;
END $$;

-- 공개에 쓰는 운행: 오늘 유효한 판의 운행 중 밀려나지 않은 것
CREATE VIEW v_trip_current AS
SELECT t.id AS trip_id, t.edition_id
  FROM train_trip t
  JOIN v_timetable_edition_current ce ON ce.id = t.edition_id
 WHERE NOT EXISTS (SELECT 1 FROM mv_trip_superseded x WHERE x.trip_id = t.id);

DROP VIEW v_service_route;
CREATE VIEW v_service_route AS
WITH cur AS (
  SELECT v.*, coalesce(p.path_key, '') AS path_key, coalesce(p.line_ids, '{}') AS line_ids
    FROM v_train_trip v
    JOIN v_trip_current ce ON ce.trip_id = v.trip_id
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

CREATE OR REPLACE FUNCTION trips_for_day_type(day_type text) RETURNS SETOF bigint
LANGUAGE sql STABLE AS $$
  SELECT t.id FROM train_trip t
    JOIN v_trip_current c ON c.trip_id = t.id
   WHERE t.days & CASE day_type WHEN 'weekday' THEN 31 WHEN 'saturday' THEN 32 WHEN 'holiday' THEN 192 ELSE 0 END <> 0
$$;
