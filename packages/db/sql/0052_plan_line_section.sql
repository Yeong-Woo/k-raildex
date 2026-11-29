-- 0052 기존 노선 구간(2026-11-29 사용자 지시 — 충청권 광역철도 1단계처럼 기존 선로를 그대로 쓰는 사업)
-- 개량(upgrades)·선로 공용(shares) 계획 노선에 구간(plan_line.from_line_station_id ~ to_line_station_id)을 적으면
-- 그 노선의 OSM 선형을 두 정거장 사이에서 잘라 계획 선형으로 쓴다(품질 osm_existing "기존 노선 구간", ODbL).
-- OSM 좌표는 저장하지 않고 뷰에서만 계산한다(C-5). 미래 지도에는 기존 노선 옆에 계획 선으로 덧그린다(결정 (가), 06 문서).
--
-- 자르기(line_section_geom, 노선 OSM 선형 = mv_map_line): 구간 안 정거장(양 끝 + 운영·휴업 중이고 근사 좌표가 아닌 정거장)을 기준점으로 삼아
-- 이웃한 기준점 쌍마다, 두 점에서 500m 안을 지나는 OSM 선형 조각(ST_LineMerge 결과 — 상·하행 선로가 따로 나온다) 중
-- 가장 가까운 것을 두 점 사이에서 자른다. 맞는 조각이 없으면 두 점을 직선으로 잇고 gaps 로 센다(관리 앱이 보여 준다).

CREATE OR REPLACE FUNCTION line_section_geom(p_line_id text, p_from text, p_to text)
RETURNS TABLE (geom geometry(MultiLineString, 4326), anchors integer, gaps integer)
LANGUAGE sql STABLE SET search_path = public, osm, pg_temp AS $$
  WITH ends AS (
    SELECT least(a.seq, b.seq) AS s0, greatest(a.seq, b.seq) AS s1, a.branch AS ba, b.branch AS bb
      FROM line_station a, line_station b
     WHERE a.id = p_from AND b.id = p_to AND a.id <> b.id
       AND a.line_id = p_line_id AND b.line_id = p_line_id
       AND a.deleted_at IS NULL AND b.deleted_at IS NULL
  ),
  anchor AS (
    SELECT x.seq, coalesce(x.geom, s.geom)::geometry AS pt
      FROM ends
      JOIN line_station x ON x.line_id = p_line_id AND x.deleted_at IS NULL AND x.seq BETWEEN ends.s0 AND ends.s1
      JOIN station s ON s.id = x.station_id AND s.deleted_at IS NULL
     WHERE coalesce(x.geom, s.geom) IS NOT NULL
       AND (x.id IN (p_from, p_to)
            OR (x.status IN ('operating', 'suspended')
                AND (x.geom IS NOT NULL OR s.coord_basis IS NULL)
                AND (x.branch IS NULL OR x.branch IS NOT DISTINCT FROM ends.ba OR x.branch IS NOT DISTINCT FROM ends.bb)))
  ),
  pairs AS (
    SELECT seq, pt AS a, lead(pt) OVER (ORDER BY seq) AS b FROM anchor
  ),
  -- 노선 OSM 선형은 현재 지도 물리화 뷰(mv_map_line, OSM 수집 뒤 refresh_derived 로 갱신)에서, 구간 둘레만 잘라 쓴다
  box AS (
    SELECT ST_Expand(ST_Envelope(ST_Collect(pt)), 0.02) AS b FROM anchor
  ),
  parts AS (
    SELECT (ST_Dump(ST_LineMerge(ST_ClipByBox2D(m.geom, box.b)))).geom AS p
      FROM mv_map_line m, box
     WHERE m.line_id = p_line_id AND NOT m.is_construction AND m.geom && box.b
  ),
  seg AS (
    SELECT pr.seq, pr.a, pr.b, best.piece
      FROM pairs pr
      LEFT JOIN LATERAL (
        SELECT c.piece
          FROM (SELECT ST_LineSubstring(pt.p, least(f.fa, f.fb), greatest(f.fa, f.fb)) AS piece,
                       ST_Distance(pt.p::geography, pr.a::geography) + ST_Distance(pt.p::geography, pr.b::geography) AS d
                  FROM parts pt
                  CROSS JOIN LATERAL (SELECT ST_LineLocatePoint(pt.p, pr.a) AS fa, ST_LineLocatePoint(pt.p, pr.b) AS fb) f
                 -- 먼저 경위도로 거칠게(약 650m), 다음에 미터로
                 WHERE ST_DWithin(pt.p, pr.a, 0.006) AND ST_DWithin(pt.p, pr.b, 0.006)
                   AND ST_DWithin(pt.p::geography, pr.a::geography, 500)
                   AND ST_DWithin(pt.p::geography, pr.b::geography, 500)
                   AND f.fa <> f.fb) c
         -- 되돌아 나가는 조각(한 조각이 상·하행을 이어 돈 경우)은 버린다: 직선거리의 2.5배 + 2km 이하만
         WHERE ST_Length(c.piece::geography) <= 2.5 * ST_Distance(pr.a::geography, pr.b::geography) + 2000
         ORDER BY c.d
         LIMIT 1
      ) best ON true
     WHERE pr.b IS NOT NULL
  )
  SELECT ST_Multi(ST_CollectionExtract(ST_Collect(coalesce(seg.piece, ST_MakeLine(seg.a, seg.b)) ORDER BY seg.seq), 2))
           ::geometry(MultiLineString, 4326),
         (SELECT count(*) FROM anchor)::int,
         (count(*) FILTER (WHERE seg.piece IS NULL))::int
    FROM seg
$$;

-- 계획 노선 구간 선형(개량·선로 공용 + 구간 지정). 관리 앱 미리 보기·지도·계획 선형이 같이 쓴다
CREATE VIEW v_plan_line_section AS
SELECT pl.plan_id, pl.line_id, pl.role, pl.from_line_station_id, pl.to_line_station_id,
       s.geom, s.anchors, s.gaps,
       round((ST_Length(s.geom::geography) / 1000)::numeric, 2) AS length_km
  FROM plan_line pl
  JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
  JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
  CROSS JOIN LATERAL line_section_geom(pl.line_id, pl.from_line_station_id, pl.to_line_station_id) s
 WHERE pl.role IN ('upgrades', 'shares')
   AND pl.from_line_station_id IS NOT NULL AND pl.to_line_station_id IS NOT NULL
   AND s.geom IS NOT NULL;

-- 0049 의 v_plan_shape(OSM 공사 선형 > 자체 계획 선형) = 기본 선형
CREATE VIEW v_plan_shape_base AS
WITH osm_c AS (
  SELECT pl.plan_id, ST_Multi(ST_CollectionExtract(ST_Collect(g.geom), 2)) AS geom
    FROM plan_line pl
    JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
    JOIN osm.v_line_geometry g ON g.line_id = pl.line_id
                              AND (g.is_construction OR (pl.role = 'new' AND l.status IN ('under_construction', 'planned')))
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

-- 계획 선형 = 기본 선형 + 기존 노선 구간.
--   기본 선형이 개략(schematic)뿐이거나 없으면 구간만(quality osm_existing), 그 밖이면 둘을 합치고 기본 선형의 품질을 그대로 쓴다
--   (예: GTX-C = 신설 노선 OSM 공사 선형 + 경부선 공용 구간)
CREATE OR REPLACE VIEW v_plan_shape AS
WITH sec AS (
  SELECT plan_id, ST_Multi(ST_CollectionExtract(ST_Collect(geom), 2)) AS geom FROM v_plan_line_section GROUP BY plan_id
)
SELECT coalesce(b.plan_id, s.plan_id) AS plan_id,
       CASE WHEN s.plan_id IS NULL OR (b.plan_id IS NOT NULL AND b.quality <> 'schematic') THEN b.quality
            ELSE 'osm_existing' END AS quality,
       (CASE WHEN s.plan_id IS NULL THEN b.geom
             WHEN b.plan_id IS NULL OR b.quality = 'schematic' OR b.geom IS NULL THEN s.geom
             ELSE ST_Multi(ST_CollectionExtract(ST_Collect(b.geom, s.geom), 2)) END)::geometry(MultiLineString, 4326) AS geom,
       (s.plan_id IS NOT NULL OR coalesce(b.odbl, false)) AS odbl,
       CASE WHEN s.plan_id IS NULL OR b.quality <> 'schematic' THEN b.accuracy_m END AS accuracy_m,
       CASE WHEN s.plan_id IS NULL OR b.quality <> 'schematic' THEN b.source_id END AS source_id
  FROM v_plan_shape_base b
  FULL JOIN sec s ON s.plan_id = b.plan_id;

-- 공사 중 노선의 계획 선형(0027)은 기본 선형만 쓴다(공용 구간은 그 노선의 선로가 아니다)
CREATE OR REPLACE VIEW v_line_plan_shape AS
SELECT DISTINCT ON (l.id) l.id AS line_id, pl.plan_id, sh.quality, coalesce(sh.odbl, false) AS odbl, sh.geom::geometry AS geom
  FROM line l
  JOIN plan_line pl ON pl.line_id = l.id AND pl.role IN ('new', 'extends')
  JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
  JOIN v_plan_shape_base sh ON sh.plan_id = pl.plan_id AND sh.geom IS NOT NULL
 WHERE l.deleted_at IS NULL AND l.status = 'under_construction'
   AND plan_current_stage(pl.plan_id) = 'construction'
   AND NOT EXISTS (SELECT 1 FROM osm.v_line_geometry g WHERE g.line_id = l.id AND g.is_construction)
   AND (SELECT count(*) FROM plan_line q WHERE q.plan_id = pl.plan_id AND q.role IN ('new', 'extends')) = 1
 ORDER BY l.id, sh.quality = 'schematic', pl.plan_id;

-- 미래 지도(0027 의 map_at_lines + (다)): 노선 단위로 그린 계획(신설·연장 노선 OSM 공사 선형이 있는 GTX-B·C 등)은
-- v_plan_shape 를 쓰지 않으므로 기존 노선 구간을 따로 'plan:<계획>:<공용 노선>' 으로 더한다. 이름·색은 그 계획의 첫 노선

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
