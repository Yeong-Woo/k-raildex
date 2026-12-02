-- 0085: 시점 지도의 선을 철도 노선으로 일원화 — 2026-12-03 (docs/design/map-line-unification.md ML-1~ML-8)
--
-- 지금까지 시점 지도(map_at_lines)는 운영 중 노선 + "계획"(plan:<계획>) 을 그렸다. 이제 선은 항상 철도 노선이다.
--  - map_at_line_links: 그 시점에 실리는 미개통 노선(과 구간)을 고른다 — 선형 없이 식별자·선 모양만(정거장 함수와 함께 쓴다).
--  - map_at_lines: 운영 중 노선 + 공사 선형 + 위에서 고른 미개통 노선. feature_id 는 line:<노선>[:<계획>|:construction].
--  - map_at_stations: 실린 미개통 노선의 정거장(계획의 정거장 목록 v_plan_station 도 그대로 — 기존 노선의 역 신설 계획).
--  - v_line_plan_summary: 노선에 연결된 계획 전부(강조 #plan= · 패널의 한 줄 요약).
-- 계획 선형(v_plan_shape)·map_at_plans 는 그대로 둔다(계획 목록·연표가 쓴다).

CREATE OR REPLACE FUNCTION map_at_line_links(y integer, stage_min text DEFAULT 'basic_plan', include_undated boolean DEFAULT false)
RETURNS TABLE(line_id text, plan_id text, role text, seg_from text, seg_to text, stage text, line_style text,
              delayed boolean, target_value text, target_precision text, target_from date)
LANGUAGE sql STABLE
SET search_path = public, osm, pg_temp
AS $$
  WITH ap AS (SELECT * FROM map_at_plans(y, stage_min, include_undated)),
  lk AS (   -- 미개통 노선(운영·휴업·폐지가 아닌 것)과 운영 중 노선의 대표·미탈락 신설·연장 연결
    SELECT pl.line_id, pl.plan_id, pl.role, pl.from_line_station_id AS f, pl.to_line_station_id AS t, s.stage
      FROM plan_line pl
      JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
      JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
      LEFT JOIN v_plan_stage s ON s.plan_id = pl.plan_id
     WHERE pl.role IN ('new', 'extends') AND pl.is_representative AND pl.dropped_precision IS NULL
  ),
  inc AS (   -- 그 시점에 반영되는 계획의 연결(map_at_plans 와 같은 조건)
    SELECT k.line_id, k.plan_id, k.role, k.f, k.t, ap.stage, ap.line_style, ap.delayed, ap.target_value, ap.target_precision, ap.target_from
      FROM lk k JOIN ap ON ap.plan_id = k.plan_id
  ),
  seg AS (   -- 구간이 지정된 연결: 구간마다 따로(ML-5)
    SELECT * FROM inc WHERE f IS NOT NULL AND t IS NOT NULL
  ),
  whole AS (   -- 구간이 없는 연결: 노선 전체를 개통 목표가 가장 이른 계획으로(ML-5)
    SELECT DISTINCT ON (i.line_id) i.*
      FROM inc i WHERE i.f IS NULL OR i.t IS NULL
     ORDER BY i.line_id, i.target_from NULLS LAST, plan_stage_progress(i.stage) DESC, i.plan_id
  ),
  nostage AS (   -- 단계가 없는 계획의 노선 · 계획에 연결되지 않은 미개통 노선: "목표 미정" 칸, 가장 낮은 단계로(ML-4)
    SELECT l.id AS line_id,
           (SELECT k.plan_id FROM lk k WHERE k.line_id = l.id AND k.stage IS NULL ORDER BY k.plan_id LIMIT 1) AS plan_id,
           (SELECT k.role FROM lk k WHERE k.line_id = l.id AND k.stage IS NULL ORDER BY k.plan_id LIMIT 1) AS role
      FROM line l
     WHERE l.deleted_at IS NULL AND l.status IS NULL
       AND include_undated AND plan_stage_progress(stage_min) <= 0
       AND NOT EXISTS (SELECT 1 FROM lk k WHERE k.line_id = l.id AND k.stage IS NOT NULL)
  )
  SELECT line_id, plan_id, role, f, t, stage, line_style, delayed, target_value, target_precision, target_from FROM seg
  UNION ALL
  SELECT line_id, plan_id, role, NULL, NULL, stage, line_style, delayed, target_value, target_precision, target_from FROM whole
  UNION ALL
  SELECT line_id, plan_id, role, NULL, NULL, NULL, 'dashed_thin', false, NULL, NULL, NULL FROM nostage
$$;

DROP FUNCTION map_at_lines(integer, text, boolean);
CREATE FUNCTION map_at_lines(y integer, stage_min text DEFAULT 'basic_plan', include_undated boolean DEFAULT false)
RETURNS TABLE(feature_id text, line_id text, plan_id text, name_ko text, status text, stage text, line_style text,
              color text, color_basis text, quality text, odbl boolean, delayed boolean, target_value text,
              target_precision text, passenger boolean, geom geometry)
LANGUAGE sql STABLE
SET search_path = public, osm, pg_temp
AS $$
  WITH ap AS (SELECT * FROM map_at_plans(y, stage_min, include_undated)),
  hidden AS (   -- 반영 계획이 대체하는 노선(구간 지정 없는 경우만 통째로 숨김)
    SELECT pl.line_id FROM plan_line pl JOIN ap ON ap.plan_id = pl.plan_id
     WHERE pl.role = 'replaces' AND pl.from_line_station_id IS NULL AND pl.to_line_station_id IS NULL
  ),
  lk AS (SELECT * FROM map_at_line_links(y, stage_min, include_undated)),
  current_lines AS (   -- 현재 운영 중(휴업 포함) 노선: OSM 선형, 없으면 역 순서 직선
    SELECT 'line:' || l.id AS feature_id, l.id AS line_id, NULL::text AS plan_id, l.name_ko, l.status,
           NULL::text AS stage, 'solid'::text AS line_style, l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END AS color_basis,
           CASE WHEN g.geom IS NOT NULL THEN 'osm' ELSE 'station_sequence' END AS quality,
           (g.geom IS NOT NULL) AS odbl, false AS delayed, NULL::text AS target_value, NULL::text AS target_precision,
           l.passenger_service AS passenger,
           coalesce(g.geom, (SELECT ST_Multi(ST_MakeLine(p.geom::geometry ORDER BY x.seq))
                               FROM line_station x JOIN v_line_station_point p ON p.line_station_id = x.id
                              WHERE x.line_id = l.id AND x.deleted_at IS NULL AND x.status IN ('operating', 'suspended')
                                AND p.geom IS NOT NULL AND x.branch IS NULL)) AS geom
      FROM line l
      LEFT JOIN osm.v_line_geometry g ON g.line_id = l.id AND NOT g.is_construction
     WHERE l.deleted_at IS NULL AND l.status IN ('operating', 'suspended')
       AND l.id NOT IN (SELECT line_id FROM hidden)
  ),
  future_lines AS (   -- 미개통 노선(착공 전·공사 중) 가운데 그 시점에 반영된 것: 노선 선형(구간이면 구간 선형), 선 모양은 계획 단계
    SELECT 'line:' || l.id || CASE WHEN k.seg_from IS NOT NULL THEN ':' || k.plan_id ELSE '' END AS feature_id,
           l.id AS line_id, k.plan_id, l.name_ko, 'planned'::text AS status, k.stage, k.line_style,
           coalesce(l.color, CASE WHEN k.role = 'extends' OR k.role IS NULL THEN pa.color END, p.color) AS color,
           CASE WHEN l.color IS NOT NULL THEN 'line'
                WHEN (k.role = 'extends' OR k.role IS NULL) AND pa.color IS NOT NULL THEN 'extends_line'
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END AS color_basis,
           s.quality, s.odbl, k.delayed, k.target_value, k.target_precision, coalesce(l.passenger_service, true) AS passenger,
           CASE WHEN k.seg_from IS NOT NULL THEN (SELECT sg.geom FROM line_section_geom(l.id, k.seg_from, k.seg_to) sg)
                ELSE s.geom::geometry END AS geom
      FROM lk k
      JOIN line l ON l.id = k.line_id AND l.deleted_at IS NULL AND (l.status IS NULL OR l.status = 'under_construction')
      JOIN v_line_shape s ON s.line_id = l.id
      LEFT JOIN line pa ON pa.id = l.parent_line_id AND pa.deleted_at IS NULL
      LEFT JOIN plan p ON p.id = k.plan_id
     WHERE l.id NOT IN (SELECT line_id FROM hidden)
  ),
  construction_lines AS (
    -- 운영 중 노선의 OSM 공사 선형(일부 구간 개통 뒤 남은 구간·개량 공사): 반영된 신설·연장 계획이 있으면 그 단계 모양, 없으면 공사 중
    SELECT 'line:' || l.id || ':construction', l.id, k.plan_id, l.name_ko,
           CASE WHEN k.plan_id IS NULL THEN 'under_construction' ELSE 'planned' END,
           k.stage, coalesce(k.line_style, 'solid'), l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END,
           'osm'::text, true, coalesce(k.delayed, false), k.target_value, k.target_precision, l.passenger_service, g.geom
      FROM line l
      JOIN osm.v_line_geometry g ON g.line_id = l.id AND g.is_construction
      LEFT JOIN lk k ON k.line_id = l.id AND k.seg_from IS NULL
     WHERE l.deleted_at IS NULL AND l.status IS DISTINCT FROM 'under_construction' AND l.status IS NOT NULL
       AND l.status NOT IN ('closed', 'abandoned')
       AND l.id NOT IN (SELECT line_id FROM hidden)
    UNION ALL
    -- 공사 중 노선: 어느 시점에도 보인다(2026-11-25). 반영된 계획 선(future_lines)으로 그려지면 뺀다
    SELECT 'line:' || l.id || ':construction', l.id, NULL::text, l.name_ko, 'under_construction'::text,
           NULL::text, 'solid'::text, l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END,
           CASE WHEN s.quality = 'osm_construction' THEN 'osm' ELSE s.quality END, s.odbl, false, NULL::text, NULL::text,
           l.passenger_service, s.geom::geometry
      FROM line l JOIN v_line_shape s ON s.line_id = l.id
     WHERE l.deleted_at IS NULL AND l.status = 'under_construction'
       AND l.id NOT IN (SELECT line_id FROM hidden)
       AND NOT EXISTS (SELECT 1 FROM lk k WHERE k.line_id = l.id AND k.seg_from IS NULL)
  )
  SELECT * FROM current_lines WHERE geom IS NOT NULL
  UNION ALL
  SELECT * FROM construction_lines WHERE geom IS NOT NULL
  UNION ALL
  SELECT * FROM future_lines WHERE geom IS NOT NULL
$$;

-- 시점 지도의 역 그룹: 운영·휴업·공사 중 + 실린 미개통 노선의 정거장(구간이면 그 구간 안) + 반영 계획의 정거장 목록
CREATE OR REPLACE FUNCTION map_at_stations(y integer, stage_min text DEFAULT 'basic_plan', include_undated boolean DEFAULT false)
RETURNS TABLE(station_id text, name_ko text, status text, future boolean, plan_ids text[], kind text, approximate boolean, snapped boolean, geom geometry)
LANGUAGE sql STABLE
SET search_path = public, osm, pg_temp
AS $$
  WITH ap AS (SELECT * FROM map_at_plans(y, stage_min, include_undated)),
  lk AS (SELECT * FROM map_at_line_links(y, stage_min, include_undated)),
  line_st AS (
    SELECT x.station_id, k.plan_id
      FROM lk k
      JOIN line l ON l.id = k.line_id AND l.deleted_at IS NULL AND (l.status IS NULL OR l.status = 'under_construction')
      JOIN line_station x ON x.line_id = k.line_id AND x.deleted_at IS NULL AND x.status IS DISTINCT FROM 'closed'
      LEFT JOIN line_station a ON a.id = k.seg_from
      LEFT JOIN line_station b ON b.id = k.seg_to
     WHERE k.seg_from IS NULL OR x.seq BETWEEN least(a.seq, b.seq) AND greatest(a.seq, b.seq)
  ),
  future_st AS (
    SELECT q.station_id, array_remove(array_agg(DISTINCT q.plan_id), NULL) AS plan_ids
      FROM (SELECT ps.station_id, ps.plan_id FROM v_plan_station ps JOIN ap ON ap.plan_id = ps.plan_id
            UNION ALL SELECT station_id, plan_id FROM line_st) q
     GROUP BY q.station_id
  )
  SELECT s.id, s.name_ko, st.status,
         (st.status NOT IN ('operating', 'suspended')) AS future,
         coalesce(f.plan_ids, '{}'), s.kind,
         sp.approximate,
         coalesce(ms.snapped, false) AS snapped,
         coalesce(ms.geom, sp.geom::geometry) AS geom
    FROM station s
    JOIN v_station_point sp ON sp.station_id = s.id AND sp.geom IS NOT NULL
    JOIN v_station_status st ON st.station_id = s.id
    LEFT JOIN future_st f ON f.station_id = s.id
    LEFT JOIN mv_map_station ms ON ms.station_id = s.id
   WHERE s.deleted_at IS NULL AND s.kind = 'station'
     AND (st.status IN ('operating', 'suspended', 'under_construction') OR f.station_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM line_station x JOIN line l ON l.id = x.line_id AND l.deleted_at IS NULL
                      WHERE x.station_id = s.id AND x.deleted_at IS NULL AND l.status = 'under_construction'))
$$;

-- 노선에 연결된 계획(모든 역할): #plan= 강조와 노선 패널의 한 줄 요약(ML-3·ML-8). 폐기·휴면 계획은 뺀다
CREATE VIEW v_line_plan_summary AS
SELECT pl.line_id,
       array_agg(pl.plan_id ORDER BY pl.plan_id) AS plan_ids,
       json_agg(json_build_object(
         'plan_id', pl.plan_id, 'name_ko', p.name_ko, 'role', pl.role, 'stage', s.stage,
         'target_value', t.value, 'target_precision', t.precision,
         'delayed', (t.date_to IS NOT NULL AND t.date_to < current_date
                     AND s.stage IS DISTINCT FROM 'opened'))
         ORDER BY (pl.role IN ('new', 'extends')) DESC, t.date_from NULLS LAST, pl.plan_id) AS plans
  FROM (SELECT DISTINCT line_id, plan_id, role FROM plan_line WHERE dropped_precision IS NULL) pl
  JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
  LEFT JOIN v_plan_stage s ON s.plan_id = pl.plan_id
  LEFT JOIN v_plan_target_open t ON t.plan_id = pl.plan_id
 WHERE s.stage IS DISTINCT FROM 'abandoned' AND s.stage IS DISTINCT FROM 'dormant'
 GROUP BY pl.line_id;
