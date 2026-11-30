-- 0058 OSM 역·시설 객체(2026-11-30 사용자 지시 — "역이나 시설에 대한 osm 데이터도 추출해서 저장하고, 우리 시스템과 연결하자.
-- 또한 plan_osm_map 도 line_osm_map 처럼 다양한 정보를 저장").
-- (1) osm.feature: 수집기 osm-rail 이 받는 역(railway=station·halt·tram_stop, public_transport=station, 공사·계획·폐역 접두 태그)과
--     철도 시설(landuse=railway 부지, railway=yard·signal_box 등) 노드·way·relation. 대표점(geom, way·relation 은 중심점)과
--     닫힌 way 의 영역(area). osm 스키마에만 둔다(C-5) — 자체 좌표에 쓰지 않고 표시·검증만.
-- (2) 대응 규칙: station_osm_map(역 그룹, 새 표)·facility_osm_map(열 추가) — 지정 객체(feature_refs, 'n123'·'w45'·'r6')
--     ∪ 자동(이름이 같고 반경 안, 시설은 영역 안도) − 제외(exclude_refs). 결과 뷰 osm.v_station_feature·osm.v_facility_feature.
-- (3) plan_osm_map 확장: relation_ids·bbox·include_construction·exclude_way_ids·auto(이름 자동 대응 끄기).
--     include_construction 이면 지정 이름·relation 의 공사 중 선로도 받아 계획의 OSM 공사 선형(v_plan_osm_construction)에 더한다
--     (노선 레코드가 없는 계획이 착공했을 때).

CREATE TABLE osm.feature (
  osm_type char(1) NOT NULL CHECK (osm_type IN ('n', 'w', 'r')),
  osm_id bigint NOT NULL,
  extract_id bigint REFERENCES osm.extract(id),
  -- station · halt · tram_stop · station_construction · station_proposed · station_disused · rail_area · yard · signal_box · other
  kind text NOT NULL,
  tags jsonb NOT NULL,
  geom geometry(Point, 4326) NOT NULL,
  area geometry(MultiPolygon, 4326),
  PRIMARY KEY (osm_type, osm_id)
);
CREATE INDEX osm_feature_geom_idx ON osm.feature USING gist (geom);
CREATE INDEX osm_feature_area_idx ON osm.feature USING gist (area);
CREATE INDEX osm_feature_kind_idx ON osm.feature (kind);

CREATE OR REPLACE FUNCTION osm.feature_ref(t char, id bigint) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT t || id::text $$;

-- 역 이름 비교용: osm.norm_name + 끝의 "역" 제거(OSM "서울역" ↔ 자체 "서울")
CREATE OR REPLACE FUNCTION osm.norm_station_name(t text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT nullif(regexp_replace(osm.norm_name(t), '역$', ''), '') $$;

CREATE OR REPLACE FUNCTION osm.is_ref_array(a text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(bool_and(x ~ '^[nwr][0-9]+$'), true) FROM unnest(a) AS x $$;

CREATE TABLE station_osm_map (
  station_id text PRIMARY KEY REFERENCES station(id) ON DELETE CASCADE ON UPDATE CASCADE,
  feature_refs text[] NOT NULL DEFAULT '{}' CHECK (osm.is_ref_array(feature_refs)),
  -- 자동 대응에 더 쓸 이름(역 그룹 이름·별칭 외)
  names text[] NOT NULL DEFAULT '{}',
  exclude_refs text[] NOT NULL DEFAULT '{}' CHECK (osm.is_ref_array(exclude_refs)),
  -- 자동 대응 반경(m). 없으면(행이 없으면) 정확 좌표 500, 근사 좌표 3000
  radius_m integer CHECK (radius_m BETWEEN 0 AND 10000),
  auto boolean NOT NULL DEFAULT true,
  note text
);

ALTER TABLE facility_osm_map
  ADD COLUMN feature_refs text[] NOT NULL DEFAULT '{}' CHECK (osm.is_ref_array(feature_refs)),
  ADD COLUMN exclude_refs text[] NOT NULL DEFAULT '{}' CHECK (osm.is_ref_array(exclude_refs)),
  ADD COLUMN feature_auto boolean NOT NULL DEFAULT true;

ALTER TABLE plan_osm_map
  ADD COLUMN relation_ids bigint[] NOT NULL DEFAULT '{}',
  ADD COLUMN bbox numeric[] CHECK (bbox IS NULL OR cardinality(bbox) = 4),
  ADD COLUMN include_construction boolean NOT NULL DEFAULT false,
  ADD COLUMN exclude_way_ids bigint[] NOT NULL DEFAULT '{}',
  ADD COLUMN auto boolean NOT NULL DEFAULT true;

-- 역 그룹 ↔ OSM 역. source = map_ref(지정) | auto_name(이름·반경). 역 종류 객체만 자동
CREATE VIEW osm.v_station_feature AS
WITH st AS (
  SELECT s.id, s.geom, s.coord_basis, m.feature_refs, m.exclude_refs, coalesce(m.auto, true) AS auto,
         coalesce(m.radius_m, CASE WHEN s.coord_basis IS NULL THEN 500 ELSE 3000 END) AS radius_m, m.names
    FROM station s LEFT JOIN station_osm_map m ON m.station_id = s.id
   WHERE s.deleted_at IS NULL
), nm AS (
  SELECT st.id, osm.norm_station_name(n) AS n FROM st CROSS JOIN LATERAL (
    SELECT s.name_ko FROM station s WHERE s.id = st.id
    UNION SELECT e.name FROM entity_name e WHERE e.entity_id = st.id AND e.lang = 'ko'
    UNION SELECT unnest(coalesce(st.names, '{}'))) AS x(n)
), cand AS (
  SELECT st.id AS station_id, f.osm_type, f.osm_id, 'map_ref' AS source, 1 AS rk
    FROM st JOIN osm.feature f ON osm.feature_ref(f.osm_type, f.osm_id) = ANY (st.feature_refs)
  UNION ALL
  SELECT st.id, f.osm_type, f.osm_id, 'auto_name', 2
    FROM st
    JOIN osm.feature f ON f.kind IN ('station', 'halt', 'tram_stop', 'station_construction', 'station_proposed', 'station_disused')
                      AND st.auto AND st.geom IS NOT NULL
                      AND ST_DWithin(f.geom::geography, st.geom, st.radius_m)
   WHERE EXISTS (SELECT 1 FROM nm WHERE nm.id = st.id AND nm.n IS NOT NULL
                   AND nm.n IN (osm.norm_station_name(f.tags->>'name'), osm.norm_station_name(f.tags->>'name:ko'),
                                osm.norm_station_name(f.tags->>'old_name')))
)
SELECT DISTINCT ON (c.station_id, c.osm_type, c.osm_id)
       c.station_id, c.osm_type, c.osm_id, osm.feature_ref(c.osm_type, c.osm_id) AS ref, c.source, f.kind,
       coalesce(f.tags->>'name', f.tags->>'name:ko') AS name,
       CASE WHEN s.geom IS NULL THEN NULL ELSE round(ST_Distance(f.geom::geography, s.geom))::int END AS distance_m,
       f.geom
  FROM cand c
  JOIN osm.feature f ON f.osm_type = c.osm_type AND f.osm_id = c.osm_id
  JOIN station s ON s.id = c.station_id
  LEFT JOIN station_osm_map m ON m.station_id = c.station_id
 WHERE NOT (osm.feature_ref(c.osm_type, c.osm_id) = ANY (coalesce(m.exclude_refs, '{}')))
 ORDER BY c.station_id, c.osm_type, c.osm_id, c.rk;

-- 시설 ↔ OSM 시설 객체. source = map_ref | auto_area(시설 좌표가 영역 안) | auto_name(이름·반경)
CREATE VIEW osm.v_facility_feature AS
WITH fa AS (
  SELECT f.id, f.name_ko, f.geom, coalesce(m.radius_m, 800) AS radius_m, coalesce(m.feature_refs, '{}') AS feature_refs,
         coalesce(m.exclude_refs, '{}') AS exclude_refs, coalesce(m.feature_auto, true) AS auto
    FROM facility f LEFT JOIN facility_osm_map m ON m.facility_id = f.id
   WHERE f.deleted_at IS NULL
), nm AS (
  SELECT fa.id, osm.norm_name(n) AS n FROM fa CROSS JOIN LATERAL (
    SELECT fa.name_ko UNION SELECT e.name FROM entity_name e WHERE e.entity_id = fa.id AND e.lang = 'ko') AS x(n)
), cand AS (
  SELECT fa.id AS facility_id, o.osm_type, o.osm_id, 'map_ref' AS source, 1 AS rk
    FROM fa JOIN osm.feature o ON osm.feature_ref(o.osm_type, o.osm_id) = ANY (fa.feature_refs)
  UNION ALL
  SELECT fa.id, o.osm_type, o.osm_id, 'auto_area', 2
    FROM fa JOIN osm.feature o ON o.kind IN ('rail_area', 'yard') AND fa.auto AND fa.geom IS NOT NULL
                               AND o.area IS NOT NULL AND ST_Intersects(o.area, fa.geom::geometry)
  UNION ALL
  SELECT fa.id, o.osm_type, o.osm_id, 'auto_name', 3
    FROM fa JOIN osm.feature o ON o.kind IN ('rail_area', 'yard', 'signal_box', 'other') AND fa.auto AND fa.geom IS NOT NULL
                               AND ST_DWithin(o.geom::geography, fa.geom, greatest(fa.radius_m, 800))
   WHERE EXISTS (SELECT 1 FROM nm WHERE nm.id = fa.id AND nm.n IS NOT NULL
                   AND nm.n IN (osm.norm_name(o.tags->>'name'), osm.norm_name(o.tags->>'name:ko')))
)
SELECT DISTINCT ON (c.facility_id, c.osm_type, c.osm_id)
       c.facility_id, c.osm_type, c.osm_id, osm.feature_ref(c.osm_type, c.osm_id) AS ref, c.source, o.kind,
       coalesce(o.tags->>'name', o.tags->>'name:ko') AS name,
       CASE WHEN f.geom IS NULL THEN NULL ELSE round(ST_Distance(o.geom::geography, f.geom))::int END AS distance_m,
       o.geom, o.area
  FROM cand c
  JOIN osm.feature o ON o.osm_type = c.osm_type AND o.osm_id = c.osm_id
  JOIN facility f ON f.id = c.facility_id
  JOIN fa ON fa.id = c.facility_id
 WHERE NOT (osm.feature_ref(c.osm_type, c.osm_id) = ANY (fa.exclude_refs))
 ORDER BY c.facility_id, c.osm_type, c.osm_id, c.rk;

-- 계획 ↔ OSM 계획(·공사 중) 선로(0056 확장). source = map_relation | map_name | map_way | auto_name, is_construction 열 추가.
-- 계획 선로는 늘 받고, 공사 중 선로는 include_construction 일 때만(지정 relation·이름). 개별 way 는 태그 무관.
-- bbox 는 relation·이름·자동 후보에, exclude_way_ids 는 모두에 적용. auto = false 면 이름 자동 대응을 쓰지 않는다
CREATE OR REPLACE VIEW osm.v_plan_proposed_way AS
SELECT DISTINCT ON (plan_id, way_id) plan_id, way_id, source, geom, is_construction FROM (
  SELECT m.plan_id, w.id AS way_id, 'map_relation' AS source, w.geom, w.is_construction, m.bbox, m.exclude_way_ids, 1 AS rk
    FROM plan_osm_map m JOIN plan p ON p.id = m.plan_id AND p.deleted_at IS NULL
    JOIN osm.relation_member rm ON rm.relation_id = ANY (m.relation_ids)
    JOIN osm.way w ON w.id = rm.way_id
                  AND (osm.is_proposed_way(w.tags) OR (m.include_construction AND w.is_construction))
  UNION ALL
  SELECT m.plan_id, w.id, 'map_name', w.geom, w.is_construction, m.bbox, m.exclude_way_ids, 2
    FROM plan_osm_map m JOIN plan p ON p.id = m.plan_id AND p.deleted_at IS NULL
    JOIN osm.way w ON (w.tags->>'name' = ANY (m.way_names) OR w.tags->>'name:ko' = ANY (m.way_names))
                  AND (osm.is_proposed_way(w.tags) OR (m.include_construction AND w.is_construction))
  UNION ALL
  -- 개별 지정 way 는 계획 선로가 아니어도 받는다(OSM 이 계획 선로를 다른 태그로 그린 경우)
  SELECT m.plan_id, w.id, 'map_way', w.geom, w.is_construction, NULL::numeric[], m.exclude_way_ids, 3
    FROM plan_osm_map m JOIN plan p ON p.id = m.plan_id AND p.deleted_at IS NULL
    JOIN osm.way w ON w.id = ANY (m.way_ids)
  UNION ALL
  SELECT p.id, w.id, 'auto_name', w.geom, w.is_construction, m.bbox, m.exclude_way_ids, 4
    FROM plan p
    LEFT JOIN plan_osm_map m ON m.plan_id = p.id
    JOIN osm.way w ON osm.is_proposed_way(w.tags)
                  AND osm.norm_name(p.name_ko) IN (osm.norm_name(w.tags->>'name'), osm.norm_name(w.tags->>'name:ko'))
   WHERE p.deleted_at IS NULL AND coalesce(m.auto, true)
     AND NOT EXISTS (SELECT 1 FROM v_plan_stage st WHERE st.plan_id = p.id AND st.stage IN ('opened', 'abandoned'))
) q
WHERE NOT (way_id = ANY (coalesce(exclude_way_ids, '{}')))
  AND (bbox IS NULL
       OR ST_Intersects(ST_PointN(geom, ST_NPoints(geom) / 2 + 1), ST_MakeEnvelope(bbox[1], bbox[2], bbox[3], bbox[4], 4326)))
ORDER BY plan_id, way_id, rk;

-- 계획의 OSM 공사 선형(0057 과 같고, 계획 OSM 대응이 받은 공사 중 선로를 더한다)
CREATE OR REPLACE VIEW v_plan_osm_construction AS
SELECT plan_id, ST_Multi(ST_CollectionExtract(ST_Collect(geom), 2))::geometry(MultiLineString, 4326) AS geom FROM (
  SELECT pl.plan_id, g.geom
    FROM plan_line pl
    JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
    JOIN osm.v_line_geometry g ON g.line_id = pl.line_id
                              AND (g.is_construction OR (pl.role = 'new' AND l.status IN ('under_construction', 'planned')))
   WHERE pl.role = 'new'
      OR (pl.role = 'extends'
          AND (l.status NOT IN ('operating', 'suspended')
               OR EXISTS (SELECT 1 FROM v_plan_stage st WHERE st.plan_id = pl.plan_id AND st.stage = 'construction')))
      OR (pl.role = 'upgrades' AND g.is_construction
          AND EXISTS (SELECT 1 FROM v_plan_stage st WHERE st.plan_id = pl.plan_id AND st.stage = 'construction'))
  UNION ALL
  SELECT v.plan_id, v.geom FROM osm.v_plan_proposed_way v WHERE v.is_construction
) q
GROUP BY plan_id;

-- 기본 선형(0056 과 같고, OSM 계획 선형은 공사 중이 아닌 선로만 — 공사 중은 위 v_plan_osm_construction 으로)
CREATE OR REPLACE VIEW v_plan_shape_base AS
WITH osm_p AS (
  SELECT plan_id, ST_Multi(ST_CollectionExtract(ST_Collect(geom), 2)) AS geom
    FROM osm.v_plan_proposed_way WHERE NOT is_construction GROUP BY plan_id
), pick AS (
  SELECT p.id AS plan_id, o.geom AS c_geom, gap.geom AS gap_geom, pp.geom AS p_geom,
         own.kind, own.geom AS own_geom, own.accuracy_m, own.source_id,
         CASE WHEN o.plan_id IS NOT NULL THEN 'c'
              WHEN own.kind IN ('official', 'traced') THEN 'own'
              WHEN pp.plan_id IS NOT NULL THEN 'p'
              WHEN own.plan_id IS NOT NULL THEN 'own' END AS used
    FROM plan p
    LEFT JOIN v_plan_osm_construction o ON o.plan_id = p.id
    LEFT JOIN v_plan_own_geometry own ON own.plan_id = p.id
    LEFT JOIN v_plan_own_gap gap ON gap.plan_id = p.id
    LEFT JOIN osm_p pp ON pp.plan_id = p.id
   WHERE p.deleted_at IS NULL
)
SELECT plan_id,
       CASE used WHEN 'c' THEN 'osm_construction' WHEN 'p' THEN 'osm_proposed' ELSE kind END AS quality,
       (CASE used WHEN 'c' THEN CASE WHEN gap_geom IS NULL THEN c_geom
                                     ELSE ST_Multi(ST_CollectionExtract(ST_Collect(c_geom, gap_geom), 2)) END
                  WHEN 'p' THEN p_geom
                  ELSE own_geom END)::geometry(MultiLineString, 4326) AS geom,
       (used IN ('c', 'p')) AS odbl,
       CASE WHEN used <> 'p' THEN accuracy_m END AS accuracy_m,
       CASE WHEN used <> 'p' THEN source_id END AS source_id
  FROM pick
 WHERE used IS NOT NULL;

SELECT refresh_derived();
