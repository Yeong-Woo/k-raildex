-- 0090: 운행 노선의 최초 구간 개통일 · 여러 종류 개체에 붙는 외부 코드 체계 — 2026-12-03 (품질 검토 결정 12·13·15)
--
-- 1) service.first_opened(퍼지 날짜): "최초 구간 개통일". 지금까지 service.opened 하나에 두 기준이 섞였다 —
--    경의·중앙선(2014-12-27)·수인·분당선(2020-09-12)은 직결 운행 개시일, 1·3·4호선은 최초 구간 개통일.
--    결정 13: 두 칸으로 나눈다. opened = 운행 개시(지금 이름·형태로 다니기 시작한 날, 관리 앱 라벨 그대로),
--    first_opened = 그 운행 노선에 속하는 구간 가운데 가장 먼저 열차가 다닌 날. 같으면 first_opened 는 비워 둔다.
-- 2) ref_external_system.entity_type 을 비울 수 있게(= 여러 종류의 개체). 위키 문서(결정 15)는 철도 노선·운행 노선·역 그룹·
--    계획·열차 등급·운영기관에 모두 붙는다. 체계 자체(kowiki·librewiki·namuwiki, 역번호의 다른 표기 stn_no_operator·
--    stn_no_service — 결정 12)는 참조 시드(packages/db/src/seed.ts EXTERNAL_SYSTEMS)가 넣는다.

ALTER TABLE service
  ADD COLUMN first_opened_value text,
  ADD COLUMN first_opened_precision text,
  ADD COLUMN first_opened_from date GENERATED ALWAYS AS (fuzzy_from(first_opened_value, first_opened_precision)) STORED,
  ADD COLUMN first_opened_to date GENERATED ALWAYS AS (fuzzy_to(first_opened_value, first_opened_precision)) STORED,
  ADD CONSTRAINT service_first_opened_fuzzy_chk CHECK (fuzzy_valid(first_opened_value, first_opened_precision)),
  ADD CONSTRAINT service_first_opened_precision_chk
    CHECK (first_opened_precision IN ('day', 'month', 'half', 'year', 'unknown'));

ALTER TABLE ref_external_system ALTER COLUMN entity_type DROP NOT NULL;
