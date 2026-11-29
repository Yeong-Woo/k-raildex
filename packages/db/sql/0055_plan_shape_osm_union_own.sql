-- 0055 계획 선형 = OSM 공사 선형 ∪ 자체 선형(사용자 결정 B, 2026-11-29).
-- 0049 는 OSM 공사 선형이 있으면 자체 선형(traced·official)을 통째로 버렸다. OSM 이 일부만 그려진 계획(GTX-C: OSM 10km, 자체 traced 95km)은
-- 대심도 구간이 지도에서 빠졌다. → 자체 선형 중 OSM 공사 선형·기존 노선 구간(0052)에서 300m 밖인 부분(500m 이상 조각)을 더한다.
-- 품질은 그대로 osm_construction(ODbL). 개략(schematic) 선형은 더하지 않는다(위치가 부정확해 OSM 선과 겹쳐 그려짐).

-- 계획의 OSM 공사 선형(0049·0052 의 v_plan_shape_base osm_c 와 같은 규칙)
CREATE VIEW v_plan_osm_construction AS
SELECT pl.plan_id, ST_Multi(ST_CollectionExtract(ST_Collect(g.geom), 2))::geometry(MultiLineString, 4326) AS geom
  FROM plan_line pl
  JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
  JOIN osm.v_line_geometry g ON g.line_id = pl.line_id
                            AND (g.is_construction OR (pl.role = 'new' AND l.status IN ('under_construction', 'planned')))
 WHERE pl.role IN ('new', 'extends')
    OR (pl.role = 'upgrades' AND g.is_construction
        AND EXISTS (SELECT 1 FROM v_plan_stage st WHERE st.plan_id = pl.plan_id AND st.stage = 'construction'))
 GROUP BY pl.plan_id;

-- 계획 자체 선형(official > traced > schematic, 같은 종류면 나중 것)
CREATE VIEW v_plan_own_geometry AS
SELECT DISTINCT ON (pg.plan_id) pg.plan_id, pg.kind, pg.geom, pg.accuracy_m, pg.source_id
  FROM plan_geometry pg WHERE pg.deleted_at IS NULL
 ORDER BY pg.plan_id, CASE pg.kind WHEN 'official' THEN 0 WHEN 'traced' THEN 1 ELSE 2 END, pg.id DESC;

-- 자체 선형(official·traced) 중 OSM 공사 선형·기존 노선 구간이 덮지 않는 부분 — OSM 공사 선형이 있는 계획만.
-- 계산이 무거워(OSM 노선 선형·구간 자르기를 모든 계획에 대해) 물리화하고 refresh_derived 가 mv_map_line 뒤에 갱신한다.
-- 그래서 계획 선형을 고친 뒤 합친 모양은 다음 파생 뷰 갱신(데이터 변경 뒤 자동)부터 반영된다
CREATE MATERIALIZED VIEW mv_plan_own_gap AS
WITH sec AS (
  SELECT plan_id, ST_Collect(geom) AS geom FROM v_plan_line_section GROUP BY plan_id
), d AS (
  SELECT o.plan_id, own.kind,
         -- 자체 선형 둘레(약 1km)로 먼저 잘라 버퍼 계산을 줄인다(수색~광명처럼 OSM 공사 선형이 멀리 있는 계획)
         ST_Difference(
           ST_Difference(own.geom, coalesce(ST_Buffer(ST_ClipByBox2D(o.geom, ST_Expand(own.geom, 0.01))::geography, 300)::geometry,
                                            ST_SetSRID('GEOMETRYCOLLECTION EMPTY'::geometry, 4326))),
           coalesce(ST_Buffer(ST_ClipByBox2D(sec.geom, ST_Expand(own.geom, 0.01))::geography, 300)::geometry,
                    ST_SetSRID('GEOMETRYCOLLECTION EMPTY'::geometry, 4326))) AS geom
    FROM v_plan_osm_construction o
    JOIN v_plan_own_geometry own ON own.plan_id = o.plan_id AND own.kind IN ('official', 'traced')
    LEFT JOIN sec ON sec.plan_id = o.plan_id
), pieces AS (
  SELECT d.plan_id, d.kind, (ST_Dump(ST_CollectionExtract(d.geom, 2))).geom AS geom FROM d
)
SELECT plan_id, kind, ST_Multi(ST_Collect(geom))::geometry(MultiLineString, 4326) AS geom
  FROM pieces
 WHERE ST_Length(geom::geography) >= 500
 GROUP BY plan_id, kind;
CREATE UNIQUE INDEX mv_plan_own_gap_pk ON mv_plan_own_gap (plan_id);
-- 뷰 이름으로도 읽는다(뒤 마이그레이션 0056 이 이 이름을 쓴다)
CREATE VIEW v_plan_own_gap AS SELECT plan_id, kind, geom FROM mv_plan_own_gap;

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
END $$;

-- 기본 선형: OSM 공사 선형(+ 덮지 않는 자체 선형) > 자체 선형. 열은 0052 와 같다
CREATE OR REPLACE VIEW v_plan_shape_base AS
SELECT p.id AS plan_id,
       CASE WHEN o.plan_id IS NOT NULL THEN 'osm_construction' ELSE own.kind END AS quality,
       (CASE WHEN o.plan_id IS NULL THEN own.geom
             WHEN gap.plan_id IS NULL THEN o.geom
             ELSE ST_Multi(ST_CollectionExtract(ST_Collect(o.geom, gap.geom), 2)) END)::geometry(MultiLineString, 4326) AS geom,
       (o.plan_id IS NOT NULL) AS odbl,
       own.accuracy_m, own.source_id
  FROM plan p
  LEFT JOIN v_plan_osm_construction o ON o.plan_id = p.id
  LEFT JOIN v_plan_own_geometry own ON own.plan_id = p.id
  LEFT JOIN mv_plan_own_gap gap ON gap.plan_id = p.id
 WHERE p.deleted_at IS NULL AND (o.plan_id IS NOT NULL OR own.plan_id IS NOT NULL);

-- 미래 지도(0052 + (라))
CREATE OR REPLACE FUNCTION map_at_lines(y integer, stage_min text DEFAULT 'basic_plan', include_undated boolean DEFAULT false)
RETURNS TABLE (
  feature_id text, line_id text, plan_id text, name_ko text, status text, stage text, line_style text,
  color text, color_basis text, quality text, odbl boolean, delayed boolean,
  target_value text, target_precision text, passenger boolean, geom geometry
)
LANGUAGE sql STABLE SET search_path = public, osm, pg_temp AS $$
  WITH ap AS (SELECT * FROM map_at_plans(y, stage_min, include_undated)),
  hidden AS (   -- 반영 계획이 대체하는 노선(구간 지정 없는 경우만 통째로 숨김)
    SELECT pl.line_id FROM plan_line pl JOIN ap ON ap.plan_id = pl.plan_id
     WHERE pl.role = 'replaces' AND pl.from_line_station_id IS NULL AND pl.to_line_station_id IS NULL
  ),
  current_lines AS (   -- 현재 운영 중(휴업 포함) 노선: OSM 선형, 없으면 역 순서 직선
    SELECT 'line:' || l.id AS feature_id, l.id AS line_id, NULL::text AS plan_id, l.name_ko, l.status,
           NULL::text AS stage, 'solid'::text AS line_style, l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END AS color_basis,
           CASE WHEN g.geom IS NOT NULL THEN 'osm' ELSE 'station_sequence' END AS quality,
           (g.geom IS NOT NULL) AS odbl, false AS delayed, NULL::text AS target_value, NULL::text AS target_precision,
           l.passenger_service AS passenger,
           coalesce(g.geom, (SELECT ST_Multi(ST_MakeLine(s.geom::geometry ORDER BY x.seq))
                               FROM line_station x JOIN station s ON s.id = x.station_id
                              WHERE x.line_id = l.id AND x.deleted_at IS NULL AND x.status IN ('operating', 'suspended')
                                AND s.geom IS NOT NULL AND x.branch IS NULL)) AS geom
      FROM line l
      LEFT JOIN osm.v_line_geometry g ON g.line_id = l.id AND NOT g.is_construction
     WHERE l.deleted_at IS NULL AND l.status IN ('operating', 'suspended')
       AND l.id NOT IN (SELECT line_id FROM hidden)
  ),
  plan_line_feats AS (   -- 반영 계획의 신설·연장 노선 중 OSM 공사 중 선형이 있는 것: 노선마다 따로 그린다
    SELECT pl.plan_id, pl.line_id, pl.role, l.name_ko, l.color AS line_color, g.geom,
           row_number() OVER (PARTITION BY pl.plan_id ORDER BY pl.role = 'extends' DESC, pl.line_id) AS rn
      FROM ap
      JOIN plan_line pl ON pl.plan_id = ap.plan_id AND pl.role IN ('extends', 'new')
      JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
      JOIN osm.v_line_geometry g ON g.line_id = pl.line_id AND g.is_construction
  ),
  plan_features AS (
    -- (가) 노선 단위: 이름·색은 그 노선(연장이면 기존 노선색), 첫 노선은 'plan:<계획>', 나머지는 'plan:<계획>:<노선>'
    SELECT CASE WHEN f.rn = 1 THEN 'plan:' || f.plan_id ELSE 'plan:' || f.plan_id || ':' || f.line_id END AS feature_id,
           f.line_id, f.plan_id, f.name_ko, 'planned'::text AS status, ap.stage, ap.line_style,
           coalesce(f.line_color, p.color) AS color,
           CASE WHEN f.line_color IS NOT NULL THEN CASE WHEN f.role = 'extends' THEN 'extends_line' ELSE 'line' END
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END AS color_basis,
           'osm_construction'::text AS quality, true AS odbl, ap.delayed, ap.target_value, ap.target_precision,
           true AS passenger, f.geom
      FROM plan_line_feats f JOIN ap ON ap.plan_id = f.plan_id JOIN plan p ON p.id = f.plan_id
    UNION ALL
    -- (나) 노선 선형이 없는 계획: 계획 선형(v_plan_shape) 하나
    SELECT 'plan:' || ap.plan_id,
           (SELECT pl.line_id FROM plan_line pl WHERE pl.plan_id = ap.plan_id AND pl.role IN ('extends', 'new')
             ORDER BY pl.role = 'extends' DESC LIMIT 1),
           ap.plan_id,
           coalesce((SELECT l.name_ko FROM plan_line pl JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
                      WHERE pl.plan_id = ap.plan_id AND pl.role IN ('extends', 'new')
                      ORDER BY pl.role = 'extends' DESC LIMIT 1), ap.name_ko),
           'planned'::text, ap.stage, ap.line_style,
           coalesce(
             (SELECT l.color FROM plan_line pl JOIN line l ON l.id = pl.line_id
               WHERE pl.plan_id = ap.plan_id AND pl.role = 'extends' AND l.color IS NOT NULL LIMIT 1),
             p.color),
           CASE WHEN EXISTS (SELECT 1 FROM plan_line pl JOIN line l ON l.id = pl.line_id
                              WHERE pl.plan_id = ap.plan_id AND pl.role = 'extends' AND l.color IS NOT NULL) THEN 'extends_line'
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END,
           sh.quality, coalesce(sh.odbl, false), ap.delayed, ap.target_value, ap.target_precision, true, sh.geom::geometry
      FROM ap JOIN plan p ON p.id = ap.plan_id
      LEFT JOIN v_plan_shape sh ON sh.plan_id = ap.plan_id
     WHERE NOT EXISTS (SELECT 1 FROM plan_line_feats f WHERE f.plan_id = ap.plan_id)
    UNION ALL
    -- (다) 노선 단위로 그린 계획의 기존 노선 구간(개량·선로 공용, 0052): 이름·색·line_id 는 그 계획의 첫 노선(가)과 같게
    SELECT 'plan:' || ap.plan_id || ':' || sec.line_id, f.line_id, ap.plan_id, f.name_ko, 'planned'::text, ap.stage, ap.line_style,
           coalesce(f.line_color, p.color),
           CASE WHEN f.line_color IS NOT NULL THEN CASE WHEN f.role = 'extends' THEN 'extends_line' ELSE 'line' END
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END,
           'osm_existing'::text, true, ap.delayed, ap.target_value, ap.target_precision, true, sec.geom::geometry
      FROM ap JOIN plan p ON p.id = ap.plan_id
      JOIN plan_line_feats f ON f.plan_id = ap.plan_id AND f.rn = 1
      JOIN v_plan_line_section sec ON sec.plan_id = ap.plan_id
    UNION ALL
    -- (라) 노선 단위로 그린 계획의 자체 선형 중 OSM 공사 선형·기존 노선 구간이 덮지 않는 부분(0055, 결정 B — GTX-C 대심도 구간)
    SELECT 'plan:' || ap.plan_id || ':own', f.line_id, ap.plan_id, f.name_ko, 'planned'::text, ap.stage, ap.line_style,
           coalesce(f.line_color, p.color),
           CASE WHEN f.line_color IS NOT NULL THEN CASE WHEN f.role = 'extends' THEN 'extends_line' ELSE 'line' END
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END,
           gap.kind, false, ap.delayed, ap.target_value, ap.target_precision, true, gap.geom::geometry
      FROM ap JOIN plan p ON p.id = ap.plan_id
      JOIN plan_line_feats f ON f.plan_id = ap.plan_id AND f.rn = 1
      JOIN mv_plan_own_gap gap ON gap.plan_id = ap.plan_id
  ),
  construction_lines AS (   -- 지금 공사 중인 구간(OSM construction): 그 시점에 반영된 계획 선으로 그려지지 않으면 현재 지도처럼 공사 중으로
    SELECT 'line:' || l.id || ':construction', l.id, NULL::text, l.name_ko, 'under_construction'::text,
           NULL::text, 'solid'::text, l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END,
           'osm'::text, true, false, NULL::text, NULL::text, l.passenger_service, g.geom
      FROM line l
      JOIN osm.v_line_geometry g ON g.line_id = l.id AND g.is_construction
     WHERE l.deleted_at IS NULL
       AND l.id NOT IN (SELECT line_id FROM hidden)
       AND NOT EXISTS (SELECT 1 FROM plan_line_feats f WHERE f.line_id = l.id)
    UNION ALL
    -- OSM 공사 선형이 없는 공사 중 노선: 공사 단계 계획의 계획 선형(v_line_plan_shape). 그 계획이 이 시점에 반영돼 있으면 계획 선으로 그려지므로 뺀다
    SELECT 'line:' || l.id || ':construction', l.id, s.plan_id, l.name_ko, 'under_construction'::text,
           NULL::text, 'solid'::text, l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END,
           s.quality, s.odbl, false, NULL::text, NULL::text, l.passenger_service, s.geom
      FROM v_line_plan_shape s JOIN line l ON l.id = s.line_id
     WHERE l.id NOT IN (SELECT line_id FROM hidden)
       AND s.plan_id NOT IN (SELECT plan_id FROM ap)
  )
  SELECT * FROM current_lines WHERE geom IS NOT NULL
  UNION ALL
  SELECT * FROM construction_lines WHERE geom IS NOT NULL
  UNION ALL
  SELECT * FROM plan_features WHERE geom IS NOT NULL
$$;
