-- 0071 옛 역 표시(2026-12-01 사용자 결정): 저장 이름 끝의 "(구)"는 도감이 붙인 구분 표시라 표시 이름에서 앞으로 뺀다.
--   해운대(구) → (구)해운대역, 모량(구) → (구)모량역. 저장 이름은 그대로(목록에서 같은 이름 옆에 정렬, 검색은 둘 다).
--   다른 괄호(부역명)는 0070 처럼 괄호 앞에 접미사: 방림(양림역사문화마을) → 방림역(양림역사문화마을)
-- TS 구현(@k-raildex/contracts displayName)도 같이 바꿨다(교차 시험).
CREATE OR REPLACE FUNCTION display_name(base text, suffix text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  WITH o AS (
    SELECT base ~ '\s*\(구\)$' AS old, regexp_replace(base, '\s*\(구\)$', '') AS b
  ), p AS (
    SELECT o.old, o.b, coalesce(substring(o.b FROM '^(.*?)\s*\([^()]*\)$'), o.b) AS core,
           coalesce(substring(o.b FROM '(\s*\([^()]*\))$'), '') AS tail
      FROM o
  )
  SELECT CASE WHEN base IS NULL OR base = '' THEN base
              ELSE CASE WHEN p.old THEN '(구)' ELSE '' END ||
                   CASE WHEN suffix = '역' AND (right(p.core, 1) = '역' OR p.core LIKE '%정거장%' OR p.core ~ '^[A-Z]{1,3}[0-9]+$')
                        THEN p.b ELSE p.core || suffix || p.tail END END
    FROM p
$$;

REFRESH MATERIALIZED VIEW mv_search;
