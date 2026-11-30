-- 0066 LG.5 전환(docs/03-data-model.md 4-7-1절, 11 문서 8-2절): 지도·목록·품질·연표가 새 뷰(노선 선형 · 계획 = 노선의 합)를 읽는다.
-- 계획의 지도 데이터(plan_geometry·plan_osm_map·plan_station)는 더 쓰지 않는다(계약·적용기에서 뺌). 표와 옛 계산 뷰는
-- LG 이관 도구(lg-migrate)의 입력과 이관 전후 비교(v_plan_shape_legacy)로 남겨 두고, 운영 이관을 적용한 뒤 0067 에서 지운다.

-- 1) 계획 표시 선형: 옛 뷰 → v_plan_shape_legacy, 새 뷰(0064 v_plan_shape_lg) → v_plan_shape
DROP MATERIALIZED VIEW mv_plan_shape_quality;
DROP MATERIALIZED VIEW mv_line_plan_shape_quality;
DROP VIEW v_line_plan_shape;
ALTER VIEW v_plan_shape RENAME TO v_plan_shape_legacy;
ALTER VIEW v_plan_shape_lg RENAME TO v_plan_shape;

-- 2) 목록·품질 요약 물리화(0062 와 같은 이유 — 행마다 계산하면 느림)
CREATE MATERIALIZED VIEW mv_plan_shape_quality AS
SELECT plan_id, quality, odbl FROM v_plan_shape;
CREATE UNIQUE INDEX mv_plan_shape_quality_pk ON mv_plan_shape_quality (plan_id);

-- 노선 표시 선형 품질(v_line_shape 요약 — 좌표 없음): 노선 목록 선형 열·품질 X-construction-no-geometry
CREATE MATERIALIZED VIEW mv_line_shape_quality AS
SELECT line_id, quality, manual, odbl FROM v_line_shape;
CREATE UNIQUE INDEX mv_line_shape_quality_pk ON mv_line_shape_quality (line_id);

-- 3) 미개통 역·노선의 개통 목표: 계획의 역 = v_plan_station(LG-8), 노선 상태 = v_line_status(LG-2, 착공 전은 계산)
CREATE OR REPLACE VIEW v_unopened_target AS
WITH open_plans AS (
  SELECT t.* FROM v_plan_target_open t JOIN v_plan_stage s ON s.plan_id = t.plan_id
   WHERE s.stage IS DISTINCT FROM 'opened' AND s.stage IS DISTINCT FROM 'abandoned'
)
SELECT 'station'::text AS entity_type, st.station_id AS entity_id,
       coalesce((SELECT o.value FROM v_plan_station ps JOIN open_plans o ON o.plan_id = ps.plan_id
                  WHERE ps.station_id = st.station_id ORDER BY o.date_from NULLS LAST LIMIT 1), st.opened_value) AS value,
       coalesce((SELECT o.precision FROM v_plan_station ps JOIN open_plans o ON o.plan_id = ps.plan_id
                  WHERE ps.station_id = st.station_id ORDER BY o.date_from NULLS LAST LIMIT 1), st.opened_precision) AS precision
  FROM v_station_status st WHERE st.status IN ('under_construction', 'planned')
UNION ALL
SELECT 'line', l.id,
       coalesce((SELECT o.value FROM plan_line pl JOIN open_plans o ON o.plan_id = pl.plan_id
                  WHERE pl.line_id = l.id AND pl.role IN ('new', 'extends') ORDER BY o.date_from NULLS LAST LIMIT 1), l.opened_value),
       coalesce((SELECT o.precision FROM plan_line pl JOIN open_plans o ON o.plan_id = pl.plan_id
                  WHERE pl.line_id = l.id AND pl.role IN ('new', 'extends') ORDER BY o.date_from NULLS LAST LIMIT 1), l.opened_precision)
  FROM line l JOIN v_line_status vs ON vs.line_id = l.id
 WHERE l.deleted_at IS NULL AND vs.status IN ('under_construction', 'planned');

-- 4) 자동 연표: 계획 단계 이력의 관련 개체 = 계획 + 노선 + 계획의 역(v_plan_station). 그 밖은 0013 그대로
CREATE OR REPLACE VIEW v_event_derived AS
WITH raw AS (
  -- 1) 노선 개통·폐지
  SELECT 1 AS grp, l.id AS target, 'opened' AS type, l.opened_value AS dv, l.opened_precision AS dp,
         l.name_ko || ' 개통' AS title, NULL::text AS note, ARRAY[l.id] AS targets
    FROM line l WHERE l.deleted_at IS NULL AND l.opened_precision IS NOT NULL AND l.opened_precision <> 'unknown'
     AND fuzzy_from(l.opened_value, l.opened_precision) <= current_date
  UNION ALL
  SELECT 1, l.id, 'closed', l.closed_value, l.closed_precision, l.name_ko || ' 폐지', NULL, ARRAY[l.id]
    FROM line l WHERE l.deleted_at IS NULL AND l.closed_precision IS NOT NULL
  -- 2) 역 개통(운영 중)·폐지(폐역)
  UNION ALL
  SELECT 2, s.id, 'opened', st.opened_value, st.opened_precision, s.name_ko || '역 개통', NULL,
         ARRAY[s.id] || coalesce((SELECT array_agg(v.line_id) FROM v_station_line v WHERE v.station_id = s.id), '{}')
    FROM station s JOIN v_station_status st ON st.station_id = s.id
   WHERE st.status = 'operating' AND st.opened_precision IS NOT NULL AND st.opened_precision <> 'unknown'
     AND fuzzy_from(st.opened_value, st.opened_precision) <= current_date
  UNION ALL
  SELECT 2, s.id, 'closed', st.closed_value, st.closed_precision, s.name_ko || '역 폐지', NULL,
         ARRAY[s.id] || coalesce((SELECT array_agg(v.line_id) FROM v_station_line v WHERE v.station_id = s.id), '{}')
    FROM station s JOIN v_station_status st ON st.station_id = s.id
   WHERE st.status = 'closed' AND st.closed_precision IS NOT NULL
  -- 3) 운행 계통 운행 개시·종료
  UNION ALL
  SELECT 3, sv.id, 'service_started', sv.opened_value, sv.opened_precision, sv.name_ko || ' 운행 개시', NULL,
         ARRAY[sv.id] || coalesce((SELECT array_agg(sl.line_id ORDER BY sl.seq) FROM service_line sl WHERE sl.service_id = sv.id), '{}')
    FROM service sv WHERE sv.deleted_at IS NULL AND sv.opened_precision IS NOT NULL AND sv.opened_precision <> 'unknown'
     AND fuzzy_from(sv.opened_value, sv.opened_precision) <= current_date
  UNION ALL
  SELECT 3, sv.id, 'service_ended', sv.closed_value, sv.closed_precision, sv.name_ko || ' 운행 종료', NULL,
         ARRAY[sv.id] || coalesce((SELECT array_agg(sl.line_id ORDER BY sl.seq) FROM service_line sl WHERE sl.service_id = sv.id), '{}')
    FROM service sv WHERE sv.deleted_at IS NULL AND sv.closed_precision IS NOT NULL
  -- 4) 계획 단계 이력
  UNION ALL
  SELECT 4, p.id,
         CASE e.stage WHEN 'plan_listed' THEN 'plan_listed' WHEN 'opened' THEN 'opened' ELSE 'stage_changed' END,
         e.date_value, e.date_precision,
         p.name_ko || '(' || coalesce((SELECT f.section FROM plan_ref f WHERE f.plan_id = p.id ORDER BY f.seq LIMIT 1), '') || ') ' ||
           CASE e.stage WHEN 'concept' THEN '구상' WHEN 'plan_listed' THEN '상위 계획 반영' WHEN 'prefeasibility' THEN '사전타당성조사'
             WHEN 'feasibility' THEN '예비타당성조사' WHEN 'strategic_eia' THEN '전략환경영향평가' WHEN 'basic_plan' THEN '기본계획'
             WHEN 'basic_design' THEN '기본설계' WHEN 'eia' THEN '환경영향평가' WHEN 'detail_design' THEN '실시설계·실시계획 승인'
             WHEN 'construction' THEN '착공' WHEN 'trial_run' THEN '시운전' WHEN 'opened' THEN '개통' WHEN 'abandoned' THEN '폐기'
             WHEN 'dormant' THEN '휴면' ELSE e.stage END
           || CASE e.kind WHEN 'withdrawn' THEN ' 철회' ELSE '' END,
         e.note,
         ARRAY[p.id] || coalesce((SELECT array_agg(pl.line_id) FROM plan_line pl WHERE pl.plan_id = p.id), '{}')
                     || coalesce((SELECT array_agg(ps.station_id) FROM v_plan_station ps WHERE ps.plan_id = p.id), '{}')
    FROM plan p JOIN plan_stage_event e ON e.plan_id = p.id
   WHERE p.deleted_at IS NULL
), numbered AS (
  SELECT r.*, event_slug(r.type, r.target, r.dv) AS base,
         row_number() OVER (PARTITION BY event_slug(r.type, r.target, r.dv) ORDER BY r.grp, r.target, fuzzy_from(r.dv, r.dp) NULLS LAST, r.title) AS n
    FROM raw r
)
SELECT CASE WHEN n = 1 THEN base ELSE base || '-' || n END AS id,
       type, dv AS date_value, dp AS date_precision, title, note, targets, target AS subject_id
  FROM numbered;

-- 5) 시점별 지도 — 역: 계획의 역 = v_plan_station(LG-8). 폐지 역할(closes)은 쓰이지 않아(0건) 없앤다
CREATE OR REPLACE FUNCTION map_at_stations(y integer, stage_min text DEFAULT 'basic_plan', include_undated boolean DEFAULT false)
RETURNS TABLE(station_id text, name_ko text, status text, future boolean, plan_ids text[], kind text, approximate boolean,
              snapped boolean, geom geometry)
LANGUAGE sql STABLE SET search_path = public, osm, pg_temp AS $$
  WITH ap AS (SELECT * FROM map_at_plans(y, stage_min, include_undated)),
  future_st AS (
    SELECT ps.station_id, array_agg(DISTINCT ps.plan_id) AS plan_ids
      FROM v_plan_station ps JOIN ap ON ap.plan_id = ps.plan_id
     GROUP BY ps.station_id
  )
  SELECT s.id, s.name_ko, st.status,
         (st.status NOT IN ('operating', 'suspended')) AS future,
         coalesce(f.plan_ids, '{}'), s.kind,
         (s.coord_basis IS NOT NULL) AS approximate,
         coalesce(ms.snapped, false) AS snapped,
         coalesce(ms.geom, s.geom::geometry) AS geom
    FROM station s
    JOIN v_station_status st ON st.station_id = s.id
    LEFT JOIN future_st f ON f.station_id = s.id
    LEFT JOIN mv_map_station ms ON ms.station_id = s.id
   WHERE s.deleted_at IS NULL AND s.geom IS NOT NULL AND s.kind = 'station'
     AND (st.status IN ('operating', 'suspended', 'under_construction') OR f.station_id IS NOT NULL
          -- 공사 중 노선의 역(계획 연결 없이 '계획' 상태인 역 포함 — 현재 지도와 같게)
          OR EXISTS (SELECT 1 FROM line_station x JOIN line l ON l.id = x.line_id AND l.deleted_at IS NULL
                      WHERE x.station_id = s.id AND x.deleted_at IS NULL AND l.status = 'under_construction'))
$$;

-- 6) 시점별 지도 — 선: 반영 계획은 대표·미탈락 신설·연장 노선의 노선 선형(v_line_shape)으로 노선마다 그린다(LG).
--    노선 선형이 없으면 계획 선형(v_plan_shape — 기존 노선 구간·공사 단계 개량 대상 노선 공사 선형) 하나.
--    자체 선형의 OSM 밖 부분(0055 (라))은 노선 선형(v_line_shape = OSM 공사 ∪ 자체 OSM 밖)에 들어 있다.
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

-- 7) 공개 사이트에 내보내는 노선(LG.8): 상태는 저장값, 비었으면 계획에서 계산(v_line_status, LG-2).
--    착공 전 노선은 대표·미탈락 신설·연장 연결이 있는 것만(대표가 아닌 안·탈락한 안은 관리 앱에만, LG-1).
--    is_segment = 개통 전 연장·개량 구간 노선(합칠 노선 있음, LG-3) — 노선 목록에서는 빼고 합칠 노선 상세의 하위 노선으로 보인다
CREATE VIEW v_public_line AS
SELECT l.id AS line_id, coalesce(l.status, vs.status) AS status,
       (l.parent_line_id IS NOT NULL AND (l.status IS NULL OR l.status = 'under_construction')) AS is_segment
  FROM line l JOIN v_line_status vs ON vs.line_id = l.id
 WHERE l.deleted_at IS NULL
   AND (l.status IS NOT NULL
        OR EXISTS (SELECT 1 FROM plan_line pl JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
                    WHERE pl.line_id = l.id AND pl.role IN ('new', 'extends') AND pl.is_representative
                      AND pl.dropped_precision IS NULL));

-- 7-1) 공개 사이트에 내보내는 역 그룹(LG.8): 정거장이 없는 역 그룹(단독 상태) 또는 공개 노선(v_public_line)에 정거장이 있는 것.
--      대표가 아닌 안·탈락한 안에만 있는 역 그룹은 관리 앱에만(목록·검색·사이트맵·상세에서 빠진다)
CREATE VIEW v_public_station AS
SELECT s.id AS station_id
  FROM station s
 WHERE s.deleted_at IS NULL
   AND (NOT EXISTS (SELECT 1 FROM line_station x JOIN line l ON l.id = x.line_id AND l.deleted_at IS NULL
                     WHERE x.station_id = s.id AND x.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM line_station x JOIN v_public_line pv ON pv.line_id = x.line_id
                    WHERE x.station_id = s.id AND x.deleted_at IS NULL));

-- 8) 파생 갱신: 옛 계획 자체 선형 OSM 밖 부분(mv_plan_own_gap)은 더 갱신하지 않는다(v_plan_shape_legacy 비교용으로만 남음).
--    노선 선형 요약은 mv_line_own_gap 뒤, 계획 선형 요약은 노선 선형 뒤
CREATE OR REPLACE FUNCTION refresh_derived() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_search;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_station;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_line;
  -- 운행 계통 선형은 역 점(mv_map_station)을 쓴다 → 그 뒤
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_service_segment;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_service_geometry;
  -- 역 그룹 ↔ OSM 역 대응(0059)
  REFRESH MATERIALIZED VIEW CONCURRENTLY osm.mv_station_feature;
  -- 노선 자체 선형의 OSM 밖 부분(0064) — 기존 노선 구간(mv_map_line)을 쓴다 → 그 뒤
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_line_own_gap;
  -- 목록 요약(0062·0066): 노선 선형 → 계획 선형(노선 선형의 합)
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_line_shape_quality;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_plan_shape_quality;
  REFRESH MATERIALIZED VIEW CONCURRENTLY osm.mv_line_geometry_kind;
END $$;

-- 9) 노선 흡수 연산(LG.7 merge_line — 연장 구간 노선을 개통 때 본 노선에 합친다)을 변경 이력에 남길 수 있게
ALTER TABLE change_op DROP CONSTRAINT change_op_op_chk;
ALTER TABLE change_op ADD CONSTRAINT change_op_op_chk
  CHECK (op IN ('create', 'update', 'delete', 'restore', 'purge', 'merge_station', 'merge_line', 'rename_id', 'replace_children'));
