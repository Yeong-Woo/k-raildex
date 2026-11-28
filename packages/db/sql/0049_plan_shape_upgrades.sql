-- 0049 계획 선형(v_plan_shape) 보완(2026-11-29 사용자 지시 — V-S12·X-construction-no-geometry 의 OSM 선형):
-- 공사 단계인 개량 계획(upgrades: 장항선 복선전철·평택~오송 2복선 등)은 그 노선의 OSM 공사 선로를 계획 선형으로 쓴다.
CREATE OR REPLACE VIEW v_plan_shape AS
WITH osm_c AS (
  SELECT pl.plan_id, ST_Multi(ST_CollectionExtract(ST_Collect(g.geom), 2)) AS geom
    FROM plan_line pl
    JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
    -- 공사 선로, 또는 아직 개통 전인 신설 노선이면 OSM 이 완공 선로로 그린 것도(시운전 중 등, 0048)
    JOIN osm.v_line_geometry g ON g.line_id = pl.line_id
                              AND (g.is_construction OR (pl.role = 'new' AND l.status IN ('under_construction', 'planned')))
   -- 개량(upgrades) 계획도 공사 단계면 그 노선의 공사 선로(복선화·고속화 공사 구간)를 쓴다(0049)
   WHERE pl.role IN ('new', 'extends')
      OR (pl.role = 'upgrades' AND g.is_construction
          AND EXISTS (SELECT 1 FROM v_plan_stage st WHERE st.plan_id = pl.plan_id AND st.stage = 'construction'))
   GROUP BY pl.plan_id
), own AS (
  SELECT DISTINCT ON (pg.plan_id) pg.plan_id, pg.kind, pg.geom, pg.accuracy_m, pg.source_id
    FROM plan_geometry pg WHERE pg.deleted_at IS NULL
   ORDER BY pg.plan_id, CASE pg.kind WHEN 'official' THEN 0 WHEN 'traced' THEN 1 ELSE 2 END, pg.id DESC
)
SELECT p.id AS plan_id,
       CASE WHEN o.plan_id IS NOT NULL THEN 'osm_construction' ELSE own.kind END AS quality,
       coalesce(o.geom, own.geom)::geometry(MultiLineString, 4326) AS geom,
       (o.plan_id IS NOT NULL) AS odbl,
       own.accuracy_m, own.source_id
  FROM plan p
  LEFT JOIN osm_c o ON o.plan_id = p.id
  LEFT JOIN own ON own.plan_id = p.id
 WHERE p.deleted_at IS NULL AND (o.plan_id IS NOT NULL OR own.plan_id IS NOT NULL);
