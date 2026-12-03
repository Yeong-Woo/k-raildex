-- 0089: 운행 노선 강조 선형 — 정차역이 없는 소속 노선을 통째로 넣지 않는다 — 2026-12-03 (품질 검토 P-4·D-12)
--
-- mv_service_geometry 는 운행 노선의 정차 패턴에 정거장이 있는 노선은 "그 노선의 첫 정차 ~ 끝 정차" 구간만 넣고,
-- 소속 노선(service_line)인데 정차 패턴에 정거장이 하나도 없는 노선은 노선 **전체**를 넣었다(연결선처럼 서지 않고 지나는 노선용).
-- 그래서 소속 노선에 남아 있던 동해선(311km) 때문에 KTX 경부선을 고르면 동해선이 삼척까지 통째로 강조됐다.
-- 고침: 정차 패턴이 있는 운행 노선에서, 정차역이 없는 소속 노선은 다음일 때만 통째로 넣는다 —
--       ① 운영 중이 아닌 노선(운행 예정 연장 — 03 문서 6-2절 3번) ② 짧은 노선(30km 이하 — 서지 않고 지나는 연결선·기지선).
--       운영 중인 긴 노선은 넣지 않는다. 정차 패턴이 아예 없는 운행 노선은 지금처럼 소속 노선 전체(달리 알 길이 없다).
-- 나머지 정의는 0072 와 같다.

DROP MATERIALIZED VIEW mv_service_geometry;
CREATE MATERIALIZED VIEW mv_service_geometry AS
WITH served AS (
  SELECT DISTINCT p.service_id, ls.line_id, ls.station_id, ls.seq, coalesce(ls.branch, '') AS br
    FROM stop_pattern p
    JOIN stop_pattern_stop x ON x.pattern_id = p.id
    JOIN line_station ls ON ls.id = x.line_station_id AND ls.deleted_at IS NULL
), ordered AS (
  SELECT s.service_id, s.line_id, s.station_id, s.seq, s.br,
         lead(s.station_id) OVER (PARTITION BY s.service_id, s.line_id, s.br ORDER BY s.seq) AS next_id
    FROM served s
), parts AS (
  SELECT o.service_id, 'operating'::text AS status, g.straight_line AS approximate, g.geom
    FROM ordered o
    JOIN mv_service_segment g ON g.line_id = o.line_id AND g.a_id = o.station_id AND g.b_id = o.next_id
  UNION ALL
  SELECT sl.service_id, CASE WHEN g.is_construction THEN 'under_construction' ELSE l.status END AS status,
         false, g.geom::geometry AS geom
    FROM service_line sl
    JOIN line l ON l.id = sl.line_id AND l.deleted_at IS NULL
    JOIN osm.v_line_geometry g ON g.line_id = sl.line_id
   WHERE NOT EXISTS (SELECT 1 FROM served s WHERE s.service_id = sl.service_id AND s.line_id = sl.line_id)
     AND (NOT EXISTS (SELECT 1 FROM served s WHERE s.service_id = sl.service_id)
          OR l.status IS DISTINCT FROM 'operating'
          OR ST_Length(g.geom::geography) <= 30000)
)
SELECT p.service_id, p.status, p.approximate,
       ST_Multi(ST_LineMerge(ST_CollectionExtract(ST_Collect(p.geom), 2)))::geometry(MultiLineString, 4326) AS geom
  FROM parts p
  JOIN service sv ON sv.id = p.service_id AND sv.deleted_at IS NULL
 GROUP BY p.service_id, p.status, p.approximate;
CREATE UNIQUE INDEX mv_service_geometry_idx ON mv_service_geometry (service_id, status, approximate);
