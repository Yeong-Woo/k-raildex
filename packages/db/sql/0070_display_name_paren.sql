-- 0070 표시 이름 다듬기(0069 배포 뒤 확인, 2026-12-01):
--  ① 저장 이름 끝의 괄호(옛 역 "(구)"·부역명) 앞에 접미사를 끼운다: 해운대(구) → 해운대역(구), 방림(양림역사문화마을) → 방림역(양림역사문화마을)
--  ② 임시 이름(계획 정거장 번호 "114정거장 (장지1교)"·"정거장2 (신당)", 부호 "SB08 (화서동)")에는 "역"을 붙이지 않는다
-- TS 구현(@k-raildex/contracts displayName)도 같이 바꿨다(교차 시험).
CREATE OR REPLACE FUNCTION display_name(base text, suffix text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  WITH p AS (
    SELECT coalesce(substring(base FROM '^(.*?)\s*\([^()]*\)$'), base) AS core,
           coalesce(substring(base FROM '(\s*\([^()]*\))$'), '') AS tail
  )
  SELECT CASE WHEN base IS NULL OR base = '' THEN base
              WHEN suffix = '역' AND (right(p.core, 1) = '역' OR p.core LIKE '%정거장%' OR p.core ~ '^[A-Z]{1,3}[0-9]+$') THEN base
              ELSE p.core || suffix || p.tail END
    FROM p
$$;

-- 검색 색인의 역 그룹 이름 행이 표시 이름이라 다시 만든다(이주 트랜잭션 안이라 CONCURRENTLY 없이)
REFRESH MATERIALIZED VIEW mv_search;
