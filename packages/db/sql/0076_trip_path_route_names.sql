-- 0076 운행 경로·운행구간 이름·계통 병합(2026-12-01 사용자 결정 ST-28~ST-36, docs/design/service-timetable-redesign.md)
-- 1) 공휴일을 계산하지 않는다(ST-35 — ST-11 철회): holiday 표를 없애고 trips_on 은 요일만 본다. holiday_rule 은 표시 속성
-- 2) 운행 경로(ST-31): 연속 두 정차역이 같은 노선이면 그 노선, 다른 노선이면 두 노선이 만나는 접속역(같은 역 그룹에 두 노선
--    정거장) 중 거리 합이 가장 짧은 곳에서 잇는다. 그 밖은 경로 미상. 구체화 뷰 mv_trip_path — 시간표 writer 가 refresh_trip_path()
-- 3) 운행구간 이름 재료(ST-16·ST-32): 종점·기점 이름, 기점 구분 필요 여부, 경로 이름(기본 경로에 없는 첫 정차역 또는 노선)
--    — 라벨 문자열은 화면(TS)이 운행유형 라벨과 함께 만든다(코드값 라벨은 contracts 에만)
-- 4) 변경 이력에 계통 병합(merge_service)

ALTER TABLE change_op DROP CONSTRAINT change_op_op_chk;
ALTER TABLE change_op ADD CONSTRAINT change_op_op_chk
  CHECK (op IN ('create', 'update', 'delete', 'restore', 'purge', 'merge_station', 'merge_line', 'merge_service', 'rename_id', 'replace_children'));

-- 계통 대응표: 자료 코드 하나에 후보 계통 여럿(코레일 운행정보 I4101 = 1호선 + 대경선 열차) — 수집기가 정차 정거장으로 고른다(ST-15)
DROP INDEX service_source_route_key;
CREATE INDEX service_source_route_key ON service_source_route (dataset_key, source_code);

-- ---------------------------------------------------------------- 1) 공휴일 제거
DROP FUNCTION trips_on(date);
DROP TABLE holiday;

CREATE FUNCTION trips_on(d date) RETURNS SETOF bigint
LANGUAGE sql STABLE AS $$
  SELECT t.id FROM train_trip t
    JOIN timetable_edition e ON e.id = t.edition_id
   WHERE e.valid_from <= d AND (e.valid_to IS NULL OR e.valid_to >= d)
     AND t.days & (1 << (extract(isodow FROM d)::int - 1)) <> 0
$$;

-- ---------------------------------------------------------------- 2) 운행 경로
-- 정차 쌍 → 노선 구간. 거리: 두 정거장의 km 차, km 가 없으면 정거장 순서(seq) 차
CREATE MATERIALIZED VIEW mv_trip_path AS
WITH st AS (
  SELECT s.trip_id, s.seq, s.line_station_id AS a,
         lead(s.line_station_id) OVER (PARTITION BY s.trip_id ORDER BY s.seq) AS b
    FROM train_trip_stop s WHERE s.line_station_id IS NOT NULL
), pair AS (
  SELECT st.trip_id, st.seq, la.line_id AS line_a, lb.line_id AS line_b, la.id AS a, lb.id AS b,
         la.km AS km_a, lb.km AS km_b, la.seq AS seq_a, lb.seq AS seq_b
    FROM st JOIN line_station la ON la.id = st.a JOIN line_station lb ON lb.id = st.b
   WHERE st.b IS NOT NULL
), seg AS (
  SELECT p.trip_id, p.seq, p.line_a, p.line_b,
         CASE WHEN p.line_a = p.line_b THEN NULL ELSE j.junction END AS junction,
         (p.line_a <> p.line_b AND j.junction IS NULL) AS unknown
    FROM pair p
    LEFT JOIN LATERAL (
      SELECT x1.station_id AS junction
        FROM line_station x1
        JOIN line_station x2 ON x2.station_id = x1.station_id AND x2.line_id = p.line_b AND x2.deleted_at IS NULL
       WHERE p.line_a <> p.line_b AND x1.line_id = p.line_a AND x1.deleted_at IS NULL
       ORDER BY coalesce(abs(x1.km - p.km_a), abs(x1.seq - p.seq_a)) + coalesce(abs(x2.km - p.km_b), abs(x2.seq - p.seq_b)),
                x1.station_id
       LIMIT 1
    ) j ON true
), first_line AS (
  SELECT DISTINCT ON (trip_id) trip_id, line_a FROM seg ORDER BY trip_id, seq
)
SELECT f.trip_id,
       f.line_a || coalesce(string_agg('>' || coalesce(s.junction, '?') || '>' || s.line_b, '' ORDER BY s.seq)
                           FILTER (WHERE s.line_a <> s.line_b), '') AS path_key,
       ARRAY[f.line_a] || coalesce(array_agg(s.line_b ORDER BY s.seq) FILTER (WHERE s.line_a <> s.line_b), '{}') AS line_ids,
       coalesce(array_agg(s.junction ORDER BY s.seq) FILTER (WHERE s.junction IS NOT NULL), '{}') AS junction_station_ids,
       bool_or(s.unknown) AS path_unknown
  FROM first_line f JOIN seg s ON s.trip_id = f.trip_id
 GROUP BY f.trip_id, f.line_a;
CREATE UNIQUE INDEX mv_trip_path_pk ON mv_trip_path (trip_id);

CREATE FUNCTION refresh_trip_path() RETURNS void
LANGUAGE sql AS $$ REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_path $$;

-- ---------------------------------------------------------------- 3) 운행구간(경로 포함)과 이름 재료
DROP VIEW v_service_route;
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
         count(*) FILTER (WHERE c.days & 96 <> 0)::int AS weekend_trip_count,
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
       r.trip_count, r.weekday_trip_count, r.weekend_trip_count, r.first_sec, r.last_sec, r.train_class_ids,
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
