-- 0053 검색(mv_search)에 여객역이 아닌 역 그룹(신호장·신호소·조차장 operational, 화물역 freight)도 넣는다
-- (2026-11-29 사용자 지적: "영동선 문단역"이 누락 — 문단신호장은 있었지만 0015 가 kind = 'station' 만 넣어 검색에 안 나왔다.
--  0044 에서 신호장 등이 정거장으로 통합된 뒤로 공개 사이트에 역 그룹 화면이 있으므로 검색에서도 찾을 수 있어야 한다)
-- 여객역보다 순위 가중치를 2 낮춘다(같은 이름이면 여객역이 먼저).
DROP MATERIALIZED VIEW mv_search;

CREATE MATERIALIZED VIEW mv_search AS
WITH names AS (
  -- 역(그룹)
  SELECT s.id AS entity_id, 'station'::text AS type, s.name_ko AS name, 'name'::text AS name_kind, CASE WHEN s.kind = 'station' THEN 10 ELSE 8 END AS rank_boost
    FROM station s WHERE s.deleted_at IS NULL
  UNION ALL SELECT s.id, 'station', s.name_en, 'name_en', CASE WHEN s.kind = 'station' THEN 5 ELSE 3 END FROM station s
   WHERE s.deleted_at IS NULL AND s.name_en IS NOT NULL
  UNION ALL SELECT s.id, 'station', s.name_full, 'name_full', CASE WHEN s.kind = 'station' THEN 5 ELSE 3 END FROM station s
   WHERE s.deleted_at IS NULL AND s.name_full IS NOT NULL
  -- 노선별 역 이름(그룹 결과로 모은다)
  UNION ALL SELECT x.station_id, 'station', x.name_ko, 'line_name', CASE WHEN s.kind = 'station' THEN 6 ELSE 4 END FROM line_station x JOIN station s ON s.id = x.station_id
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
