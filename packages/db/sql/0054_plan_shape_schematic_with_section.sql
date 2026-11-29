-- 0054 계획 선형(v_plan_shape, 0052) 보정(2026-11-29 — CTX):
-- 0052 는 기본 선형이 개략(schematic)뿐이면 기존 노선 구간으로 "바꿔" 썼다. 기존 선로만 쓰는 사업(충청권 광역철도 1단계)에는 맞지만,
-- 신설·연장 노선이 있는 계획(CTX = 신설 구간 개략 선형 + 경부선 공용 구간)은 신설 구간이 사라졌다.
-- → 개략 선형을 구간으로 바꾸는 것은 신설·연장 노선이 없는 계획만. 신설·연장 노선이 있으면 개략 선형 + 구간을 합치고 품질은 schematic 그대로.
CREATE OR REPLACE VIEW v_plan_shape AS
WITH sec AS (
  SELECT plan_id, ST_Multi(ST_CollectionExtract(ST_Collect(geom), 2)) AS geom FROM v_plan_line_section GROUP BY plan_id
), b AS (
  SELECT v.*,
         -- 개략 선형을 구간으로 바꿔 쓸 수 있는가(신설·연장 노선이 없는 계획의 개략 선형)
         (v.quality = 'schematic'
          AND NOT EXISTS (SELECT 1 FROM plan_line pl WHERE pl.plan_id = v.plan_id AND pl.role IN ('new', 'extends'))) AS replaceable
    FROM v_plan_shape_base v
)
SELECT coalesce(b.plan_id, s.plan_id) AS plan_id,
       CASE WHEN s.plan_id IS NULL OR (b.plan_id IS NOT NULL AND NOT b.replaceable AND b.geom IS NOT NULL) THEN b.quality
            ELSE 'osm_existing' END AS quality,
       (CASE WHEN s.plan_id IS NULL THEN b.geom
             WHEN b.plan_id IS NULL OR b.replaceable OR b.geom IS NULL THEN s.geom
             ELSE ST_Multi(ST_CollectionExtract(ST_Collect(b.geom, s.geom), 2)) END)::geometry(MultiLineString, 4326) AS geom,
       (s.plan_id IS NOT NULL OR coalesce(b.odbl, false)) AS odbl,
       CASE WHEN s.plan_id IS NULL OR NOT b.replaceable THEN b.accuracy_m END AS accuracy_m,
       CASE WHEN s.plan_id IS NULL OR NOT b.replaceable THEN b.source_id END AS source_id
  FROM b
  FULL JOIN sec s ON s.plan_id = b.plan_id;
