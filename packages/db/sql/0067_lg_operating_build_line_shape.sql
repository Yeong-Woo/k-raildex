-- 0067 LG 운영 반영 뒤 고침(2026-11-30 사용자 지시 — GTX-A): 개통 전 계획이 운영 중 노선을 신설·연장으로 가리키는 경우.
-- GTX-A 처럼 일부 구간이 먼저 개통해 노선이 운영 중이고, 나머지 구간을 짓는 계획들(운정~삼성 민자·삼성~동탄 재정)이 그 노선을
-- 함께 가리킨다(구간 노선을 따로 두지 않음). 이런 연결의 계획 선형은 노선 전체(v_line_shape = 완공 OSM)가 아니라 그 노선의
-- OSM 공사 선로다(LG 전 0049·0057 과 같은 결과). 계획이 개통 단계면 지금처럼 노선 선형 전체.

CREATE OR REPLACE VIEW v_plan_shape AS
WITH q(quality, rk) AS (
  VALUES ('schematic', 1), ('osm_proposed', 2), ('traced', 3), ('official', 4), ('osm_construction', 5), ('osm', 6)
), link AS (
  SELECT pl.plan_id, pl.line_id,
         (coalesce(l.status IN ('operating', 'suspended'), false) AND st.stage IS DISTINCT FROM 'opened') AS open_line
    FROM plan_line pl
    JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
    JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
    LEFT JOIN v_plan_stage st ON st.plan_id = pl.plan_id
   WHERE pl.role IN ('new', 'extends') AND pl.is_representative AND pl.dropped_precision IS NULL
), own AS (
  -- 착공 전·공사 중 노선, 또는 개통 단계 계획: 노선 표시 선형
  SELECT k.plan_id, s.geom, s.odbl, q.rk
    FROM link k JOIN v_line_shape s ON s.line_id = k.line_id JOIN q ON q.quality = s.quality
   WHERE NOT k.open_line
  UNION ALL
  -- 운영 중 노선을 짓는 개통 전 계획: 그 노선의 OSM 공사 선로
  SELECT k.plan_id, g.geom, true, 5
    FROM link k JOIN osm.v_line_geometry g ON g.line_id = k.line_id AND g.is_construction
   WHERE k.open_line
), own_agg AS (
  SELECT plan_id, min(rk) AS rk, bool_or(odbl) AS odbl, ST_Collect(geom) AS geom FROM own GROUP BY plan_id
), upg AS (
  SELECT pl.plan_id, ST_Collect(g.geom) AS geom
    FROM plan_line pl
    JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
    JOIN osm.v_line_geometry g ON g.line_id = pl.line_id AND g.is_construction
   WHERE pl.role = 'upgrades'
     AND EXISTS (SELECT 1 FROM v_plan_stage st WHERE st.plan_id = pl.plan_id AND st.stage = 'construction')
   GROUP BY pl.plan_id
), sec AS (
  SELECT plan_id, ST_Collect(geom) AS geom FROM v_plan_line_section GROUP BY plan_id
)
SELECT p.id AS plan_id,
       CASE WHEN a.plan_id IS NOT NULL THEN (SELECT q.quality FROM q WHERE q.rk = a.rk)
            WHEN u.plan_id IS NOT NULL THEN 'osm_construction'
            ELSE 'osm_existing' END AS quality,
       ST_Multi(ST_CollectionExtract(ST_Collect(ARRAY[a.geom, u.geom, s.geom]), 2))::geometry(MultiLineString, 4326) AS geom,
       (coalesce(a.odbl, false) OR u.plan_id IS NOT NULL OR s.plan_id IS NOT NULL) AS odbl
  FROM plan p
  LEFT JOIN own_agg a ON a.plan_id = p.id
  LEFT JOIN upg u ON u.plan_id = p.id
  LEFT JOIN sec s ON s.plan_id = p.id
 WHERE p.deleted_at IS NULL AND (a.plan_id IS NOT NULL OR u.plan_id IS NOT NULL OR s.plan_id IS NOT NULL);

-- 시점별 지도: 반영 계획이 운영 중 노선을 가리키면(노선 단위로 그리지 않고 (나) v_plan_shape = 공사 선로) 그 노선의 OSM 공사 선형을
-- '공사 중'으로 따로 그리지 않는다(같은 선을 두 번 그리지 않게). 그 밖은 0066 그대로
CREATE OR REPLACE FUNCTION map_at_lines(y integer, stage_min text DEFAULT 'basic_plan', include_undated boolean DEFAULT false)
RETURNS TABLE(feature_id text, line_id text, plan_id text, name_ko text, status text, stage text, line_style text,
              color text, color_basis text, quality text, odbl boolean, delayed boolean, target_value text,
              target_precision text, passenger boolean, geom geometry)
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
  links AS (   -- 반영 계획의 대표·미탈락 신설·연장 연결. 연장 구간 노선은 합칠 노선의 이름·색(없으면 구간 노선 것)
    SELECT pl.plan_id, pl.line_id, pl.role, l.status AS line_status,
           CASE WHEN pl.role = 'extends' AND pa.id IS NOT NULL THEN pa.name_ko ELSE l.name_ko END AS name_ko,
           CASE WHEN pl.role = 'extends' THEN coalesce(l.color, pa.color) ELSE l.color END AS line_color,
           row_number() OVER (PARTITION BY pl.plan_id ORDER BY pl.role = 'extends' DESC, pl.line_id) AS link_rn
      FROM ap
      JOIN plan_line pl ON pl.plan_id = ap.plan_id AND pl.role IN ('extends', 'new')
                       AND pl.is_representative AND pl.dropped_precision IS NULL
      JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
      LEFT JOIN line pa ON pa.id = l.parent_line_id AND pa.deleted_at IS NULL
  ),
  build AS (   -- 노선 선형이 있는 개통 전(착공 전·공사 중) 노선: 노선마다 따로. 첫 노선은 'plan:<계획>', 나머지는 'plan:<계획>:<노선>'
    SELECT k.*, s.quality, s.odbl, s.geom,
           row_number() OVER (PARTITION BY k.plan_id ORDER BY k.role = 'extends' DESC, k.line_id) AS rn
      FROM links k JOIN v_line_shape s ON s.line_id = k.line_id
     WHERE k.line_status IS NULL OR k.line_status = 'under_construction'
  ),
  upg AS (   -- 공사 단계 개량 계획의 대상 노선 OSM 공사 선형(0049 — v_plan_shape 와 같은 규칙)
    SELECT pl.plan_id, ST_Multi(ST_CollectionExtract(ST_Collect(g.geom), 2)) AS geom
      FROM ap
      JOIN plan_line pl ON pl.plan_id = ap.plan_id AND pl.role = 'upgrades'
      JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
      JOIN osm.v_line_geometry g ON g.line_id = pl.line_id AND g.is_construction
     WHERE EXISTS (SELECT 1 FROM v_plan_stage st WHERE st.plan_id = pl.plan_id AND st.stage = 'construction')
     GROUP BY pl.plan_id
  ),
  plan_features AS (
    -- (가) 노선 단위
    SELECT CASE WHEN b.rn = 1 THEN 'plan:' || b.plan_id ELSE 'plan:' || b.plan_id || ':' || b.line_id END AS feature_id,
           b.line_id, b.plan_id, b.name_ko, 'planned'::text AS status, ap.stage, ap.line_style,
           coalesce(b.line_color, p.color) AS color,
           CASE WHEN b.line_color IS NOT NULL THEN CASE WHEN b.role = 'extends' THEN 'extends_line' ELSE 'line' END
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END AS color_basis,
           b.quality, b.odbl, ap.delayed, ap.target_value, ap.target_precision, true AS passenger, b.geom::geometry AS geom
      FROM build b JOIN ap ON ap.plan_id = b.plan_id JOIN plan p ON p.id = b.plan_id
    UNION ALL
    -- (나) 노선 선형이 없는 계획: 계획 선형(v_plan_shape) 하나. 이름·색은 첫 신설·연장 노선(없으면 계획)
    SELECT 'plan:' || ap.plan_id, k.line_id, ap.plan_id, coalesce(k.name_ko, ap.name_ko), 'planned'::text, ap.stage, ap.line_style,
           coalesce(k.line_color, p.color),
           CASE WHEN k.line_color IS NOT NULL THEN CASE WHEN k.role = 'extends' THEN 'extends_line' ELSE 'line' END
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END,
           sh.quality, coalesce(sh.odbl, false), ap.delayed, ap.target_value, ap.target_precision, true, sh.geom::geometry
      FROM ap JOIN plan p ON p.id = ap.plan_id
      LEFT JOIN links k ON k.plan_id = ap.plan_id AND k.link_rn = 1
      LEFT JOIN v_plan_shape sh ON sh.plan_id = ap.plan_id
     WHERE NOT EXISTS (SELECT 1 FROM build b WHERE b.plan_id = ap.plan_id)
    UNION ALL
    -- (다) 노선 단위로 그린 계획의 기존 노선 구간(개량·선로 공용, 0052): 이름·색·line_id 는 첫 노선(가)과 같게
    SELECT 'plan:' || ap.plan_id || ':' || sec.line_id, b.line_id, ap.plan_id, b.name_ko, 'planned'::text, ap.stage, ap.line_style,
           coalesce(b.line_color, p.color),
           CASE WHEN b.line_color IS NOT NULL THEN CASE WHEN b.role = 'extends' THEN 'extends_line' ELSE 'line' END
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END,
           'osm_existing'::text, true, ap.delayed, ap.target_value, ap.target_precision, true, sec.geom::geometry
      FROM ap JOIN plan p ON p.id = ap.plan_id
      JOIN build b ON b.plan_id = ap.plan_id AND b.rn = 1
      JOIN v_plan_line_section sec ON sec.plan_id = ap.plan_id
    UNION ALL
    -- (마) 노선 단위로 그린 공사 단계 개량 계획의 대상 노선 공사 선형
    SELECT 'plan:' || ap.plan_id || ':upgrade', b.line_id, ap.plan_id, b.name_ko, 'planned'::text, ap.stage, ap.line_style,
           coalesce(b.line_color, p.color),
           CASE WHEN b.line_color IS NOT NULL THEN CASE WHEN b.role = 'extends' THEN 'extends_line' ELSE 'line' END
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END,
           'osm_construction'::text, true, ap.delayed, ap.target_value, ap.target_precision, true, u.geom::geometry
      FROM ap JOIN plan p ON p.id = ap.plan_id
      JOIN build b ON b.plan_id = ap.plan_id AND b.rn = 1
      JOIN upg u ON u.plan_id = ap.plan_id
  ),
  construction_lines AS (
    -- 공사 중이 아닌 노선(운영 중 노선의 개량 공사 등)의 OSM 공사 선형: 그 시점에 반영된 계획 선으로 그려지지 않으면 공사 중으로
    SELECT 'line:' || l.id || ':construction', l.id, NULL::text, l.name_ko, 'under_construction'::text,
           NULL::text, 'solid'::text, l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END,
           'osm'::text, true, false, NULL::text, NULL::text, l.passenger_service, g.geom
      FROM line l
      JOIN osm.v_line_geometry g ON g.line_id = l.id AND g.is_construction
     WHERE l.deleted_at IS NULL AND l.status IS DISTINCT FROM 'under_construction'
       AND l.id NOT IN (SELECT line_id FROM hidden)
       AND NOT EXISTS (SELECT 1 FROM build b WHERE b.line_id = l.id)
       -- 반영 계획이 이 운영 노선을 신설·연장으로 가리키면 그 공사 선로는 계획 선(v_plan_shape)으로 그린다(0067 — GTX-A)
       AND NOT EXISTS (SELECT 1 FROM links k WHERE k.line_id = l.id)
    UNION ALL
    -- 공사 중 노선: 노선 선형(v_line_shape — OSM 공사 ∪ 자체 OSM 밖, 없으면 자체 선형). 반영된 계획 선으로 그려지면 뺀다
    SELECT 'line:' || l.id || ':construction', l.id,
           (SELECT pl.plan_id FROM plan_line pl JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
             WHERE pl.line_id = l.id AND pl.role IN ('new', 'extends') ORDER BY pl.plan_id LIMIT 1),
           l.name_ko, 'under_construction'::text,
           NULL::text, 'solid'::text, l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END,
           CASE WHEN s.quality = 'osm_construction' THEN 'osm' ELSE s.quality END, s.odbl, false, NULL::text, NULL::text,
           l.passenger_service, s.geom::geometry
      FROM line l JOIN v_line_shape s ON s.line_id = l.id
     WHERE l.deleted_at IS NULL AND l.status = 'under_construction'
       AND l.id NOT IN (SELECT line_id FROM hidden)
       AND NOT EXISTS (SELECT 1 FROM build b WHERE b.line_id = l.id)
  )
  SELECT * FROM current_lines WHERE geom IS NOT NULL
  UNION ALL
  SELECT * FROM construction_lines WHERE geom IS NOT NULL
  UNION ALL
  SELECT * FROM plan_features WHERE geom IS NOT NULL
$$;
