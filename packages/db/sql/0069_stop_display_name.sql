-- 0069 역 그룹·정거장 표시 이름(2026-12-01 사용자 결정, docs/03-data-model.md 2-4절).
-- 저장 이름(station.name_ko·line_station.name_ko)에는 정거장 접미사(역·조차장·신호장·신호소)를 넣지 않는다.
-- 화면의 표시 이름 = 저장 이름 + 접미사. 접미사는 정거장의 코레일 정거장 등급(korail_class)에서 계산한다 —
-- 등급이 바뀌어도 이름을 고치지 않는다. TS 구현: @k-raildex/contracts display-name.ts(교차 시험).

-- 정거장 등급 → 접미사(조차장·신호장·신호소 외에는 모두 "역" — 관리역·보통역·간이역·위탁발매소·임시승강장·등급 없음)
CREATE FUNCTION stop_name_suffix(korail_class text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE korail_class WHEN 'yard' THEN '조차장' WHEN 'signal_station' THEN '신호장' WHEN 'signal_post' THEN '신호소' ELSE '역' END
$$;

-- 접미사 순위(작을수록 높음): 역 > 조차장 > 신호장 > 신호소
CREATE FUNCTION stop_name_suffix_rank(suffix text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE suffix WHEN '역' THEN 0 WHEN '조차장' THEN 1 WHEN '신호장' THEN 2 WHEN '신호소' THEN 3 ELSE 9 END
$$;

-- 표시 이름 = 저장 이름 + 접미사(이미 "역"으로 끝나면 — 역 이름을 딴 노면전차 정거장 "서대전역" — 덧붙이지 않음)
CREATE FUNCTION display_name(base text, suffix text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN base IS NULL OR base = '' THEN base
              WHEN suffix = '역' AND right(base, 1) = '역' THEN base
              ELSE base || suffix END
$$;

-- 부역명 병기 정식 이름에 접미사 끼우기: "대사(충남대병원)" → "대사역(충남대병원)"
CREATE FUNCTION display_name_full(base text, full_name text, suffix text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN full_name IS NULL THEN NULL
              WHEN base <> '' AND left(full_name, length(base)) = base
                THEN public.display_name(base, suffix) || substr(full_name, length(base) + 1)
              ELSE full_name END
$$;

-- 역 그룹 표시 이름: 접미사 = 등급 있는 정거장 중 현재(운영·휴업·공사·계획) 정거장을 먼저, 그중 가장 높은 것. 없으면 "역"
CREATE VIEW v_station_display AS
WITH g AS (
  SELECT DISTINCT ON (x.station_id) x.station_id, stop_name_suffix(x.korail_class) AS suffix
    FROM line_station x
   WHERE x.deleted_at IS NULL AND x.korail_class IS NOT NULL
   ORDER BY x.station_id,
            (x.status IN ('operating', 'suspended', 'under_construction', 'planned')) DESC,
            stop_name_suffix_rank(stop_name_suffix(x.korail_class))
)
SELECT s.id AS station_id, coalesce(g.suffix, '역') AS suffix,
       display_name(s.name_ko, coalesce(g.suffix, '역')) AS display_name,
       display_name_full(s.name_ko, s.name_full, coalesce(g.suffix, '역')) AS display_name_full
  FROM station s
  LEFT JOIN g ON g.station_id = s.id
 WHERE s.deleted_at IS NULL;

-- 정거장 표시 이름: 접미사 = 정거장 등급의 접미사, 등급이 없으면 역 그룹 접미사
CREATE VIEW v_line_station_display AS
SELECT x.id AS line_station_id, x.station_id, coalesce(x.name_ko, s.name_ko) AS name_ko,
       CASE WHEN x.korail_class IS NOT NULL THEN stop_name_suffix(x.korail_class) ELSE d.suffix END AS suffix,
       display_name(coalesce(x.name_ko, s.name_ko),
                    CASE WHEN x.korail_class IS NOT NULL THEN stop_name_suffix(x.korail_class) ELSE d.suffix END) AS display_name
  FROM line_station x
  JOIN station s ON s.id = x.station_id AND s.deleted_at IS NULL
  JOIN v_station_display d ON d.station_id = s.id
 WHERE x.deleted_at IS NULL;

-- OSM 이름 자동 대응: OSM "모량신호장"·"대전조차장" 이 저장 이름 "모량"·"대전" 과 맞도록 접미사도 뗀다(전에는 "역"만)
CREATE OR REPLACE FUNCTION osm.norm_station_name(t text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT nullif(regexp_replace(osm.norm_name(t), '(역|신호장|신호소|조차장)$', ''), '') $$;

REFRESH MATERIALIZED VIEW osm.mv_station_feature;

-- 검색(mv_search, 0053 정의): 역 그룹·정거장 이름 행을 표시 이름으로("모량신호장"으로 찾고 결과에도 표시 이름). 저장 이름 "모량"은 부분 일치로 찾힌다
DROP MATERIALIZED VIEW mv_search;

CREATE MATERIALIZED VIEW mv_search AS
WITH names AS (
  -- 역(그룹)
  SELECT s.id AS entity_id, 'station'::text AS type, d.display_name AS name, 'name'::text AS name_kind, CASE WHEN s.kind = 'station' THEN 10 ELSE 8 END AS rank_boost
    FROM station s JOIN v_station_display d ON d.station_id = s.id WHERE s.deleted_at IS NULL
  UNION ALL SELECT s.id, 'station', s.name_en, 'name_en', CASE WHEN s.kind = 'station' THEN 5 ELSE 3 END FROM station s
   WHERE s.deleted_at IS NULL AND s.name_en IS NOT NULL
  UNION ALL SELECT s.id, 'station', d.display_name_full, 'name_full', CASE WHEN s.kind = 'station' THEN 5 ELSE 3 END
    FROM station s JOIN v_station_display d ON d.station_id = s.id
   WHERE s.deleted_at IS NULL AND s.name_full IS NOT NULL
  -- 노선별 역 이름(그룹 결과로 모은다)
  UNION ALL SELECT x.station_id, 'station', d.display_name, 'line_name', CASE WHEN s.kind = 'station' THEN 6 ELSE 4 END
    FROM line_station x JOIN station s ON s.id = x.station_id JOIN v_line_station_display d ON d.line_station_id = x.id
   WHERE x.deleted_at IS NULL AND s.deleted_at IS NULL AND x.name_ko IS NOT NULL
  -- 노선·운행 계통·계획
  UNION ALL SELECT l.id, 'line', l.name_ko, 'name', 8 FROM line l WHERE l.deleted_at IS NULL
  UNION ALL SELECT l.id, 'line', l.name_full, 'name_full', 5 FROM line l WHERE l.deleted_at IS NULL AND l.name_full IS NOT NULL
  UNION ALL SELECT sv.id, 'service', sv.name_ko, 'name', 7 FROM service sv WHERE sv.deleted_at IS NULL
  UNION ALL SELECT p.id, 'plan', p.name_ko, 'name', 6 FROM plan p WHERE p.deleted_at IS NULL
  UNION ALL SELECT p.id, 'plan', p.name_full, 'name_full', 4 FROM plan p WHERE p.deleted_at IS NULL AND p.name_full IS NOT NULL
  UNION ALL SELECT f.plan_id, 'plan', f.section, 'section', 2 FROM plan_ref f JOIN plan p ON p.id = f.plan_id
   WHERE p.deleted_at IS NULL AND f.section IS NOT NULL
  UNION ALL SELECT g.id, 'glossary_term', g.term_ko, 'name', 3 FROM glossary_term g WHERE g.deleted_at IS NULL
  -- 별칭(내부 표기 포함 — 화면에는 내부 표기를 별칭으로 보이지 않게 name_kind 로 구분)
  UNION ALL SELECT
      CASE WHEN e.type = 'line_station' THEN (SELECT x.station_id FROM line_station x WHERE x.id = en.entity_id) ELSE en.entity_id END,
      CASE WHEN e.type = 'line_station' THEN 'station' ELSE e.type END,
      en.name, 'alias_' || en.kind, 3
    FROM entity_name en JOIN entity e ON e.id = en.entity_id AND e.deleted_at IS NULL
   WHERE e.type IN ('station', 'line_station', 'line', 'service', 'plan', 'glossary_term')
), codes AS (
  SELECT x.station_id AS entity_id, string_agg(DISTINCT x.station_code, ' ') AS code
    FROM line_station x WHERE x.deleted_at IS NULL AND x.station_code IS NOT NULL GROUP BY x.station_id
)
SELECT row_number() OVER () AS row_id,
       n.entity_id, n.type, n.name, n.name_kind, hangul_chosung(n.name) AS chosung, c.code, n.rank_boost,
       CASE n.type WHEN 'station' THEN sa.areas WHEN 'line' THEN la.areas WHEN 'service' THEN va.areas WHEN 'plan' THEN pa.areas
                   ELSE '{}'::text[] END AS area_codes,
       CASE n.type WHEN 'station' THEN '/stations/' || n.entity_id || '/' WHEN 'line' THEN '/lines/' || n.entity_id || '/'
                   WHEN 'service' THEN '/services/' || n.entity_id || '/' WHEN 'plan' THEN '/plans/' || n.entity_id || '/'
                   WHEN 'glossary_term' THEN '/terms/#' || n.entity_id END AS url_path
  FROM names n
  LEFT JOIN codes c ON c.entity_id = n.entity_id AND n.type = 'station'
  LEFT JOIN v_station_area sa ON sa.station_id = n.entity_id
  LEFT JOIN v_line_area la ON la.line_id = n.entity_id
  LEFT JOIN v_service_area va ON va.service_id = n.entity_id
  LEFT JOIN v_plan_area pa ON pa.plan_id = n.entity_id
 WHERE n.entity_id IS NOT NULL AND n.name IS NOT NULL AND n.name <> '';

CREATE UNIQUE INDEX mv_search_row_idx ON mv_search (row_id);
CREATE INDEX mv_search_name_trgm_idx ON mv_search USING gin (name gin_trgm_ops);
CREATE INDEX mv_search_chosung_trgm_idx ON mv_search USING gin (chosung gin_trgm_ops);
CREATE INDEX mv_search_code_idx ON mv_search USING gin (code gin_trgm_ops);
