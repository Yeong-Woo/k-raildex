-- 0004: 외부 기준 자료 대응 규칙 보강(2026-12-03, review-261203 Q170 — docs/design/external-reference-data.md 7절).
-- 1) 선명 대응표: 한 선명이 레일포털 선 여럿을 가리킬 수 있게(서울 열린데이터 "01호선" = 코레일 1호선 + 서울교통공사 1호선).
-- 2) 운영기관 대응표·지역 대응표: 이름이 같은 역 그룹이 여럿일 때 자료의 운영기관·지역으로 좁힌다.

ALTER TABLE ext.line_alias DROP CONSTRAINT line_alias_pkey;
ALTER TABLE ext.line_alias ADD PRIMARY KEY (dataset_id, opr_name, line_name, kric_opr_code, kric_line_code);

-- 서울 열린데이터(운영기관 없음) 노선명 → 레일포털 선(이름이 같은 레일포털 역으로 센 결과, 2026-12-03 적재 기준)
INSERT INTO ext.line_alias (dataset_id, opr_name, line_name, kric_opr_code, kric_line_code) VALUES
  ('seoul-open-subway-station', '', '01호선', 'KR', '1'), ('seoul-open-subway-station', '', '01호선', 'S1', '1'),
  ('seoul-open-subway-station', '', '02호선', 'S1', '2'),
  ('seoul-open-subway-station', '', '03호선', 'S1', '3'), ('seoul-open-subway-station', '', '03호선', 'KR', '3'),
  ('seoul-open-subway-station', '', '04호선', 'S1', '4'), ('seoul-open-subway-station', '', '04호선', 'KR', '4'),
  ('seoul-open-subway-station', '', '04호선', 'NU', '4'),
  ('seoul-open-subway-station', '', '05호선', 'S1', '5'), ('seoul-open-subway-station', '', '06호선', 'S1', '6'),
  ('seoul-open-subway-station', '', '07호선', 'S1', '7'), ('seoul-open-subway-station', '', '07호선', 'IC', '7'),
  ('seoul-open-subway-station', '', '08호선', 'S1', '8'), ('seoul-open-subway-station', '', '08호선', 'GU', '8'),
  ('seoul-open-subway-station', '', '08호선', 'NU', '8'),
  ('seoul-open-subway-station', '', '09호선', 'S9', '9'),
  ('seoul-open-subway-station', '', '경강선', 'KR', 'K5'), ('seoul-open-subway-station', '', '경의선', 'KR', 'K4'),
  ('seoul-open-subway-station', '', '경춘선', 'KR', 'K2'), ('seoul-open-subway-station', '', '수인분당선', 'KR', 'K1'),
  ('seoul-open-subway-station', '', '서해선', 'SW', 'WS'), ('seoul-open-subway-station', '', '서해선', 'KR', 'WS'),
  ('seoul-open-subway-station', '', '신림선', 'SL', 'L1'), ('seoul-open-subway-station', '', '인천선', 'IC', 'I1'),
  ('seoul-open-subway-station', '', '인천2호선', 'IC', 'I2'), ('seoul-open-subway-station', '', '공항철도', 'AR', 'A1'),
  ('seoul-open-subway-station', '', '신분당선', 'DX', 'D1'), ('seoul-open-subway-station', '', '용인경전철', 'EV', 'E1'),
  ('seoul-open-subway-station', '', '김포도시철도', 'GM', 'G1'), ('seoul-open-subway-station', '', '의정부경전철', 'UL', 'U1'),
  ('seoul-open-subway-station', '', '우이신설경전철', 'UI', 'UI'),
  ('seoul-open-subway-station', '', 'GTX-A', 'GX', 'A'), ('seoul-open-subway-station', '', 'GTX-A', 'SR', 'A');

-- 자료의 운영기관 이름 → 우리 운영기관
CREATE TABLE ext.operator_alias (
  opr_name text NOT NULL,
  operator_id text NOT NULL,
  PRIMARY KEY (opr_name, operator_id)
);
INSERT INTO ext.operator_alias (opr_name, operator_id) VALUES
  ('한국철도공사', 'op-korail'), ('코레일', 'op-korail'), ('서울교통공사', 'op-seoul-metro'),
  ('부산교통공사', 'op-busan-transit'), ('대구교통공사', 'op-daegu-transit'),
  ('서울시메트로9호선주식회사', 'op-seoul-metro9'), ('네오트랜스주식회사', 'op-neotrans');

-- 자료의 지역 표기 → 시·도 코드(ref_region 의 이름과 같은 표기는 따로 적지 않는다). 한 표기가 여러 시·도일 수 있다
CREATE TABLE ext.region_alias (
  region_text text NOT NULL,
  region_code text NOT NULL,
  PRIMARY KEY (region_text, region_code)
);
INSERT INTO ext.region_alias (region_text, region_code) VALUES
  -- TAGO 도시 이름(광주·전남은 통합특별시)
  ('광주광역시', '12'), ('전라남도', '12'),
  -- 코레일 화물역 현황의 지역(본부) 표기
  ('서울', '11'), ('충북', '43'), ('경북', '47'), ('강원', '51'), ('전남', '12'), ('광주', '12'), ('전북', '52'), ('대구', '27'),
  ('부산경남', '26'), ('부산경남', '48'), ('대전충남', '30'), ('대전충남', '44'),
  ('수도서부', '11'), ('수도서부', '28'), ('수도서부', '41'), ('수도동부', '11'), ('수도동부', '41');

-- 원본 층의 자료 안 순서(파일의 행 순서) — 원본 층에서 다시 변환할 때(ext-load --from-db) 순서가 필요한 자료(역간거리) 때문
ALTER TABLE ext.raw_record ADD COLUMN ord int;
