-- 0083 판 사이의 우선 규칙을 다시 정한다(2026-12-02 — ST-46 재보완).
-- 0082 는 "기준일이 늦은 판에 같은 운행 노선이 있으면 앞선 판의 그 운행 노선 운행을 모두" 밀어냈다. 그런데 운행 노선 하나를
-- 두 기관이 나눠 싣는 경우(1·3·4호선: 서울교통공사 시각표는 서울 구간 정차만, 코레일 자료는 직통 열차의 전 구간)에는
-- 늦은 판(서울교통공사 2026-09-14)이 코레일 판 전체를 가려 코레일 구간 정거장의 시간표가 사라졌다.
-- 새 규칙:
--   ① 같은 발행 기관(판 operator_id)의 판끼리: 기준일이 늦은 판에 같은 운행 노선이 있으면 앞선 판의 그 운행 노선 운행은 모두 밀려난다
--      (코레일 운행정보 2026-05-31 ← 코레일 노선별 시간표 2026-09-01. 늦은 판에 없는 운행 노선 — 경강선·일산선 — 은 남는다).
--   ② 같은 열차(운영기관·열차번호·운행일 겹침)가 여러 판에 있으면: 발행 기관이 같으면 기준일이 늦은 쪽,
--      발행 기관이 다르면 **정차 기록이 더 많은(더 온전한) 쪽**, 같으면 기준일이 늦은 쪽만 남는다.
-- 유효 기간이 겹치는 판끼리만 본다.

DROP MATERIALIZED VIEW mv_trip_superseded CASCADE;   -- v_trip_current · v_service_route 가 딸려 지워진다(아래에서 다시 만든다)

-- (열차끼리는 (운영기관, 열차번호) 등호 조인으로 — EXISTS 로 쓰면 35,000 × 35,000 중첩 반복이 되어 몇 분이 걸린다)
CREATE MATERIALIZED VIEW mv_trip_superseded AS
WITH ed AS (
  SELECT e.id, e.operator_id AS publisher, e.valid_from, e.valid_to, coalesce(e.data_as_of, e.valid_from) AS as_of
    FROM timetable_edition e
), pair AS (    -- 유효 기간이 겹치는 판의 쌍(a = 밀려날 수 있는 쪽, b = 상대)
  SELECT a.id AS a_id, b.id AS b_id, (a.publisher = b.publisher) AS same_publisher,
         ((b.as_of, b.id) > (a.as_of, a.id)) AS b_newer
    FROM ed a JOIN ed b ON b.id <> a.id
     AND (a.valid_to IS NULL OR a.valid_to >= b.valid_from) AND (b.valid_to IS NULL OR b.valid_to >= a.valid_from)
), svc AS (     -- 판별 운행 노선
  SELECT DISTINCT edition_id, service_id FROM train_trip WHERE service_id IS NOT NULL
), n AS (       -- 운행별 정차 기록 수(통과 포함)
  SELECT trip_id, count(*)::int AS stops FROM train_trip_stop GROUP BY trip_id
), tt AS (
  SELECT t.id, t.edition_id, t.operator_id, t.train_no, t.days, t.service_id, coalesce(n.stops, 0) AS stops
    FROM train_trip t LEFT JOIN n ON n.trip_id = t.id
)
-- ① 같은 발행 기관의 늦은 판에 같은 운행 노선이 있다
SELECT t.id AS trip_id
  FROM tt t
  JOIN pair p ON p.a_id = t.edition_id AND p.same_publisher AND p.b_newer
  JOIN svc s ON s.edition_id = p.b_id AND s.service_id = t.service_id
UNION
-- ② 같은 열차가 다른 판에 있다: 발행 기관이 같으면 늦은 쪽, 다르면 정차 기록이 많은 쪽(같으면 늦은 쪽)
SELECT t.id
  FROM tt t
  JOIN tt b ON b.operator_id = t.operator_id AND b.train_no = t.train_no AND b.edition_id <> t.edition_id AND b.days & t.days <> 0
  JOIN pair p ON p.a_id = t.edition_id AND p.b_id = b.edition_id
 WHERE CASE WHEN p.same_publisher THEN p.b_newer
            WHEN b.stops <> t.stops THEN b.stops > t.stops
            ELSE p.b_newer END;
CREATE UNIQUE INDEX mv_trip_superseded_pk ON mv_trip_superseded (trip_id);

CREATE VIEW v_trip_current AS
SELECT t.id AS trip_id, t.edition_id
  FROM train_trip t
  JOIN v_timetable_edition_current ce ON ce.id = t.edition_id
 WHERE NOT EXISTS (SELECT 1 FROM mv_trip_superseded x WHERE x.trip_id = t.id);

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
       ((SELECT count(DISTINCT x.origin_station_id) FROM r x WHERE x.service_id = r.service_id AND x.direction = r.direction
           AND x.dest_station_id = r.dest_station_id AND x.run_type = r.run_type) > 1) AS origin_qualify,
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
