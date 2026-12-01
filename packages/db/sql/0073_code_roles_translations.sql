-- 0073 노선번호·노선코드·역코드 구분 + 외국어 역명(2026-12-01 사용자 지시 — 코레일 엑셀 4종 대조)
--
-- 1) 외부 코드 체계의 역할 ref_external_system.code_role(contracts externalCodeRole):
--    line_no   노선번호 — 국토교통부 고시 사업용철도노선 번호(인천국제공항선 322)
--    line_code 노선코드 — 철도 공공데이터의 노선 식별 코드(인천국제공항선 I28A1)
--    stn_code  역코드   — 한국철도공사 전산 역 코드(역 그룹 단위)
--    역번호(1호선 신도림 140)는 노선별 값이라 line_station.station_code 칸이다(외부 코드 아님).
--    원천 자료의 열 이름("노선번호"·"역번호")은 이 구분과 다를 수 있다 — 체계 이름(name_ko)에 실제 뜻을 적는다.
-- 2) 별칭 entity_name: 종류 translation(외국어 표기) · 언어 ja·zh-Hans·zh-Hant.
--    영어·한자 이름은 개체 칸(name_en·name_hanja)이고, 일본어·중국어는 별칭 표에 둔다.

ALTER TABLE ref_external_system ADD COLUMN code_role text;
ALTER TABLE ref_external_system ADD CONSTRAINT ref_external_system_code_role_chk
  CHECK (code_role IN ('line_no', 'line_code', 'stn_code'));

-- 역할과 이름(시드 seedReference 도 같은 값을 쓴다 — 시드는 마이그레이션 뒤에 돈다)
UPDATE ref_external_system SET code_role = 'line_no',   name_ko = '노선번호 — 사업용철도노선 고시(국토교통부)' WHERE code = 'molit_line_no';
UPDATE ref_external_system SET code_role = 'line_no',   name_ko = '노선번호 — 국가철도공단 자료' WHERE code = 'kr_line_no';
UPDATE ref_external_system SET code_role = 'line_code', name_ko = '노선코드 — 전국도시철도역사정보 표준데이터' WHERE code = 'kric_station_std_line';
UPDATE ref_external_system SET code_role = 'line_code', name_ko = '노선코드 — 국가철도공단 도시광역철도 노선정보' WHERE code = 'kric_metro_line_info';
UPDATE ref_external_system SET code_role = 'stn_code',  name_ko = '역코드 — 한국철도공사 전산' WHERE code = 'korail_stn_cd';
UPDATE ref_external_system SET name_ko = '표준데이터 정거장 키(4자리 역사 코드@노선코드 — 원문 열 이름 "역번호")' WHERE code = 'kric_station_std';

ALTER TABLE entity_name DROP CONSTRAINT entity_name_kind_chk;
ALTER TABLE entity_name ADD CONSTRAINT entity_name_kind_chk
  CHECK (kind IN ('alias', 'former', 'sub', 'internal', 'abbr', 'legal', 'source_raw', 'translation'));
ALTER TABLE entity_name DROP CONSTRAINT entity_name_lang_chk;
ALTER TABLE entity_name ADD CONSTRAINT entity_name_lang_chk
  CHECK (lang IN ('ko', 'en', 'hanja', 'ja', 'zh-Hans', 'zh-Hant'));
-- 외국어 표기는 외국어로만, 다른 종류는 한국어로 쓰던 그대로(영어·한자 별칭은 허용)
ALTER TABLE entity_name ADD CONSTRAINT entity_name_translation_lang_chk
  CHECK ((kind = 'translation') = (lang IN ('ja', 'zh-Hans', 'zh-Hant')));

-- 역할별 외부 코드(공개 노선·역 화면, 관리 앱 식별자 표시)
CREATE VIEW v_entity_code AS
SELECT e.entity_id, r.code_role, e.code, e.system, e.is_primary
  FROM external_ref e JOIN ref_external_system r ON r.code = e.system
 WHERE r.code_role IS NOT NULL;
