-- 0003: 외부 기준 자료 주소 비교 규칙 다듬기(2026-12-03, docs/design/external-reference-data.md 6절).
-- 첫 적재 대조에서 "대구광역시 수성구 …" ↔ "수성구 …"(시·도 생략), "충남" ↔ "충청남도"(줄임) 같은 표기 차이가 차이로 잡혔다.
-- 비교용 정규형은 맨 앞의 시·도 이름(정식·옛·줄임 표기)을 떼고 시·군·구부터 견준다.
CREATE OR REPLACE FUNCTION ext.addr_key(t text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN nullif(
    replace(regexp_replace(regexp_replace(
      regexp_replace(btrim(coalesce(t, '')),
        '^(서울특별시|서울시|서울|부산광역시|부산시|부산|대구광역시|대구시|대구|인천광역시|인천시|인천|광주광역시|광주시|대전광역시|대전시|대전|'
        '울산광역시|울산시|울산|세종특별자치시|세종시|세종|경기도|경기|강원특별자치도|강원도|강원|충청북도|충북|충청남도|충남|'
        '전북특별자치도|전라북도|전북|전라남도|전남|전남광주통합특별시|경상북도|경북|경상남도|경남|제주특별자치도|제주도|제주)[[:space:]]+', ''),
      '\([^)]*\)', '', 'g'), '[[:space:]]', '', 'g'), '번지', ''),
    '');
