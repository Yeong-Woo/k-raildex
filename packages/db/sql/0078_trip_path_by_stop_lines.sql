-- 0078 운행 경로 = 정차역이 속한 노선의 순서(2026-12-01 사용자 지시 — ST-31 고침).
-- 노선이 이어지는 곳은 분기점이고 역이 있어야 하는 것이 아니다. 0076 은 "두 노선 정거장이 함께 있는 역 그룹"을 접속 지점으로 찾아
-- 역 없는 분기점(수서평택고속선~경부고속선 등)에서 경로 미상이 됐다. 이제 접속 지점을 찾지 않는다:
--   경로 = 연속 정차역의 노선이 바뀔 때마다 이어 붙인 노선 순서, 바뀌는 자리 = (앞 노선 마지막 정차역 ~ 뒤 노선 첫 정차역).
--   경로 키 = 노선>앞정차역~뒤정차역>노선… (역 그룹 id). 서지 않고 통과만 하는 노선(연결선 등)은 나타나지 않는다.

DROP VIEW v_service_route;
DROP FUNCTION refresh_trip_path();
DROP MATERIALIZED VIEW mv_trip_path;

CREATE MATERIALIZED VIEW mv_trip_path AS
WITH st AS (
  SELECT s.trip_id, s.seq, l.line_id, l.station_id,
         lag(l.line_id) OVER w AS prev_line, lag(l.station_id) OVER w AS prev_station
    FROM train_trip_stop s JOIN line_station l ON l.id = s.line_station_id
   WHERE s.line_station_id IS NOT NULL
  WINDOW w AS (PARTITION BY s.trip_id ORDER BY s.seq)
), first_line AS (
  SELECT DISTINCT ON (trip_id) trip_id, line_id FROM st ORDER BY trip_id, seq
)
SELECT f.trip_id,
       f.line_id || coalesce(string_agg('>' || c.prev_station || '~' || c.station_id || '>' || c.line_id, '' ORDER BY c.seq), '') AS path_key,
       ARRAY[f.line_id] || coalesce(array_agg(c.line_id ORDER BY c.seq) FILTER (WHERE c.line_id IS NOT NULL), '{}') AS line_ids,
       -- 노선이 바뀌는 자리(앞 노선의 마지막 정차 역 그룹 · 뒤 노선의 첫 정차 역 그룹)
       coalesce(array_agg(c.prev_station ORDER BY c.seq) FILTER (WHERE c.line_id IS NOT NULL), '{}') AS change_from_station_ids,
       coalesce(array_agg(c.station_id ORDER BY c.seq) FILTER (WHERE c.line_id IS NOT NULL), '{}') AS change_to_station_ids
  FROM first_line f
  LEFT JOIN st c ON c.trip_id = f.trip_id AND c.prev_line IS NOT NULL AND c.prev_line <> c.line_id
 GROUP BY f.trip_id, f.line_id;
CREATE UNIQUE INDEX mv_trip_path_pk ON mv_trip_path (trip_id);

CREATE FUNCTION refresh_trip_path() RETURNS void
LANGUAGE sql AS $$ REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_path $$;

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
