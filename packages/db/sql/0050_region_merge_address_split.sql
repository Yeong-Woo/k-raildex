-- 0050 (2026-11-29 사용자 지시) 시·도 통합과 주소 분리
--
-- 1) 전남광주통합특별시: 「전남광주통합특별시 설치를 위한 특별법」(법률 제21446호, 2026-03-05 제정, 2026-07-01 시행)으로
--    전라남도(46)·광주광역시(29)를 폐지하고 통합특별시를 둔다. 시·도 코드 12 = 행정안전부 법정동코드
--    (jscode20260701, 1200000000 전남광주통합특별시, 생성 2026-07-01). 시·도 코드는 코드 체계(참조 표)라
--    개체 행의 region_code 를 여기서 옮긴다(옛 코드 행을 지우므로 외래 키를 먼저 옮겨야 한다).
--    새 DB(시드 전 — 참조 표가 비어 있음)에서는 시드가 12 를 넣으므로 건너뛴다.
--    지연 제약 트리거가 남으면 뒤의 ALTER TABLE 이 막히므로 제약을 바로 검사한다.
SET CONSTRAINTS ALL IMMEDIATE;
INSERT INTO ref_region (code, name_ko, short_ko, slug, area_code, ord)
SELECT '12', '전남광주통합특별시', '전남광주', 'jeonnam-gwangju', 'honam', 14
 WHERE EXISTS (SELECT 1 FROM ref_area WHERE code = 'honam')
ON CONFLICT (code) DO NOTHING;

UPDATE station SET region_code = '12' WHERE region_code IN ('29', '46');
UPDATE facility SET region_code = '12' WHERE region_code IN ('29', '46');
UPDATE plan_program SET region_code = '12' WHERE region_code IN ('29', '46');
UPDATE transfer_center SET region_code = '12' WHERE region_code IN ('29', '46');
INSERT INTO line_region (line_id, region_code)
SELECT DISTINCT line_id, '12' FROM line_region WHERE region_code IN ('29', '46')
ON CONFLICT DO NOTHING;
DELETE FROM line_region WHERE region_code IN ('29', '46');
INSERT INTO plan_region (plan_id, region_code)
SELECT DISTINCT plan_id, '12' FROM plan_region WHERE region_code IN ('29', '46')
ON CONFLICT DO NOTHING;
DELETE FROM plan_region WHERE region_code IN ('29', '46');
DELETE FROM ref_region WHERE code IN ('29', '46');

-- 2) 주소를 도로명주소·지번주소로 나눈다(역 그룹·시설). 기존 한 칸 주소는 모양으로 나눈다:
--    "…로|길 [지하] 번호" = 도로명, 나머지(동·리 지번, "○○동 일원" 같은 구역 표기 포함) = 지번.
--    빈 쪽은 관리 앱 주소 변환(행정안전부 도로명주소 API·VWorld)으로 채운다 — 품질 V-S15.
ALTER TABLE station ADD COLUMN address_road text, ADD COLUMN address_jibun text;
ALTER TABLE facility ADD COLUMN address_road text, ADD COLUMN address_jibun text;
UPDATE station SET address_road = address WHERE address ~ '(로|길)\s*(지하\s*)?[0-9]';
UPDATE station SET address_jibun = address WHERE address IS NOT NULL AND address_road IS NULL;
UPDATE facility SET address_road = address WHERE address ~ '(로|길)\s*(지하\s*)?[0-9]';
UPDATE facility SET address_jibun = address WHERE address IS NOT NULL AND address_road IS NULL;
UPDATE record_source SET field = 'address_road' WHERE field = 'address';
ALTER TABLE station DROP COLUMN address;
ALTER TABLE facility DROP COLUMN address;

REFRESH MATERIALIZED VIEW mv_map_station;
REFRESH MATERIALIZED VIEW mv_search;
