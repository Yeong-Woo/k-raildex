-- 0002: 외부 기준 자료 스키마 ext(2026-12-03, docs/design/external-reference-data.md · 결정 EXT-1~7).
-- 공공데이터포털·TAGO·레일포털·서울 열린데이터의 기준 자료(역·주소·위치·역간거리·노선 구성·코드·환승)를
-- 원본 층(raw_record) + 정규화 층(*_record)으로 담고, 우리 정거장·역 그룹에 대응(match)해 대조 뷰로 본다.
-- 쓰기는 기계적 데이터 쓰기 경로(Q98 A — 적재 도구 ext-load 가 SQL 한 트랜잭션, ingest.run 기록). 도감 사실이 아니다.
-- 공개 API·공개 덤프에 나가지 않는다.

CREATE SCHEMA ext;

-- 비교용 정규형 ------------------------------------------------------------------------------------------
-- 역 이름: 괄호(부역명)·공백·가운뎃점·마침표·하이픈·끝 "역" 을 뺀다(서울역 = 서울, 청량리(서울시립대입구) = 청량리)
CREATE FUNCTION ext.name_key(t text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN nullif(regexp_replace(regexp_replace(regexp_replace(coalesce(t, ''), '\([^)]*\)', '', 'g'), '[[:space:]·.\-]', '', 'g'), '역$', ''), '');

-- 주소: 시·도 이름을 지금 이름으로, 괄호 참고항목·공백·"번지" 를 뺀다(지하 92 = 지하92)
CREATE FUNCTION ext.addr_key(t text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN nullif(
    replace(regexp_replace(regexp_replace(
      regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
        btrim(coalesce(t, '')),
        '^서울시[[:space:]]', '서울특별시 '), '^인천시[[:space:]]', '인천광역시 '), '^부산시[[:space:]]', '부산광역시 '),
        '^대구시[[:space:]]', '대구광역시 '), '^대전시[[:space:]]', '대전광역시 '), '^광주시[[:space:]]', '광주광역시 '),
        '^강원도[[:space:]]', '강원특별자치도 '), '^전라북도[[:space:]]', '전북특별자치도 '),
      '\([^)]*\)', '', 'g'), '[[:space:]]', '', 'g'), '번지', ''),
    '');

-- 데이터셋·적재 --------------------------------------------------------------------------------------------
CREATE TABLE ext.dataset (
  id text PRIMARY KEY,                       -- ingest.api_endpoint.id 와 같게(파일만 있는 자료는 자체 id)
  provider text NOT NULL,                    -- data_go_kr · tago · kric · seoul_open
  kind text NOT NULL CHECK (kind IN ('station', 'distance', 'transfer', 'code', 'raw')),
  name_ko text NOT NULL,
  source_id text REFERENCES public.source(id) ON DELETE SET NULL,   -- 변경 묶음에 붙일 출처
  priority int NOT NULL DEFAULT 50,          -- 자료끼리 다를 때 먼저 믿는 순서(작을수록 먼저, EXT-6)
  transform_version int NOT NULL DEFAULT 1,  -- 변환 규칙 판
  note text
);

CREATE TABLE ext.load (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dataset_id text NOT NULL REFERENCES ext.dataset(id),
  run_id bigint REFERENCES ingest.run(id) ON DELETE SET NULL,
  fetched_at timestamptz,                    -- API 를 부른 때
  loaded_at timestamptz NOT NULL DEFAULT now(),
  transform_version int NOT NULL,
  params jsonb,                              -- 부른 매개변수 요약
  row_count int NOT NULL DEFAULT 0,
  added int NOT NULL DEFAULT 0,
  changed int NOT NULL DEFAULT 0,
  removed int NOT NULL DEFAULT 0
);
CREATE INDEX load_dataset_idx ON ext.load (dataset_id, id DESC);

-- 원본 층: 최신 한 벌(EXT-3). 이번 적재에 없으면 last_load_id 가 옛 적재에 머문다 = 자료에서 빠진 것
CREATE TABLE ext.raw_record (
  dataset_id text NOT NULL REFERENCES ext.dataset(id),
  record_key text NOT NULL,
  payload jsonb NOT NULL,
  sha256 text NOT NULL,                      -- 키 순서를 고정한 payload 의 해시
  first_load_id bigint NOT NULL REFERENCES ext.load(id),
  last_load_id bigint NOT NULL REFERENCES ext.load(id),
  changed_load_id bigint NOT NULL REFERENCES ext.load(id),   -- 값이 마지막으로 바뀐 적재
  PRIMARY KEY (dataset_id, record_key)
);

-- 정규화 층(지금 자료에 있는 기록만 — 적재 때 데이터셋마다 다시 만든다) ----------------------------------
CREATE TABLE ext.station_record (
  dataset_id text NOT NULL,
  record_key text NOT NULL,
  opr_code text, opr_name text,              -- 레일포털 운영기관 코드(AR·KR·S1…)·자료의 운영기관 이름
  line_code text, line_name text,            -- 레일포털 선 코드·자료의 선명 원문
  station_code text,                         -- 자료의 역 코드(레일포털 역·TAGO id·서울 역 코드·NAT…)
  kric_key text,                             -- 운영기관|선|역(레일포털·TAGO 에서 계산)
  stn_no text,                               -- 승객용 역번호(레일포털 역 코드·서울 FR_CODE)
  route_code text, seq int,                  -- 노선 구성(레일포털 노선 정보·KTX 노선별 순번)
  name_ko text NOT NULL,
  name_sub text,                             -- 괄호 부역명
  name_en text, name_rom text, name_ja text, name_zh_hans text, name_zh_hant text,
  address_road text, address_jibun text,     -- 정규화한 값(원문은 raw_record)
  geom geography(Point, 4326),
  region text,
  name_key text GENERATED ALWAYS AS (ext.name_key(name_ko)) STORED,
  PRIMARY KEY (dataset_id, record_key),
  FOREIGN KEY (dataset_id, record_key) REFERENCES ext.raw_record ON DELETE CASCADE
);
CREATE INDEX station_record_kric_idx ON ext.station_record (kric_key);
CREATE INDEX station_record_line_name_idx ON ext.station_record (opr_code, line_code, name_key);
CREATE INDEX station_record_name_idx ON ext.station_record (name_key);

CREATE TABLE ext.distance_record (
  dataset_id text NOT NULL,
  record_key text NOT NULL,
  opr_name text, line_name text NOT NULL,
  from_name text, to_name text NOT NULL,
  km numeric(8, 3) NOT NULL,
  basis text NOT NULL CHECK (basis IN ('prev', 'origin')),   -- prev = 앞 역부터, origin = 기준역부터
  ord int,                                   -- 자료 안의 순서(선 안에서)
  -- 역×역 운행거리 표는 원본 한 행(기준역)이 기록 여러 개가 된다 — 도착역까지 키에 넣는다
  PRIMARY KEY (dataset_id, record_key, to_name),
  FOREIGN KEY (dataset_id, record_key) REFERENCES ext.raw_record ON DELETE CASCADE
);

CREATE TABLE ext.transfer_record (
  dataset_id text NOT NULL,
  record_key text NOT NULL,
  kric_key text NOT NULL,
  to_line_code text, to_line_text text,
  board_position text,
  distance_m numeric,
  PRIMARY KEY (dataset_id, record_key),
  FOREIGN KEY (dataset_id, record_key) REFERENCES ext.raw_record ON DELETE CASCADE
);

CREATE TABLE ext.code_record (
  dataset_id text NOT NULL,
  record_key text NOT NULL,
  code_type text NOT NULL,
  code text NOT NULL,
  value text,
  PRIMARY KEY (dataset_id, record_key),
  FOREIGN KEY (dataset_id, record_key) REFERENCES ext.raw_record ON DELETE CASCADE
);

-- 대응 ---------------------------------------------------------------------------------------------------
-- 파일 자료의 운영기관·선명 → 레일포털 운영기관·선 코드(그 선의 역 가운데 이름이 같은 역을 거쳐 정거장에 잇는다)
CREATE TABLE ext.line_alias (
  dataset_id text NOT NULL,
  opr_name text NOT NULL DEFAULT '',
  line_name text NOT NULL,
  kric_opr_code text NOT NULL,
  kric_line_code text NOT NULL,
  note text,
  PRIMARY KEY (dataset_id, opr_name, line_name)
);

-- 외부 기록 ↔ 우리 개체. method = code(레일포털·TAGO 코드) · kric(레일포털을 거침) · name(이름) · manual(사람)
-- 수동 대응은 다시 적재해도 남는다
CREATE TABLE ext.match (
  dataset_id text NOT NULL,
  record_key text NOT NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('line_station', 'station')),
  entity_id text NOT NULL,
  method text NOT NULL CHECK (method IN ('code', 'kric', 'name', 'manual')),
  note text,
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (dataset_id, record_key)
);
CREATE INDEX match_entity_idx ON ext.match (entity_type, entity_id);

-- 대응하지 못한 기록(적재 때마다 다시 만든다). reason = no_candidate · ambiguous · no_alias · not_matched_upstream
CREATE TABLE ext.match_issue (
  dataset_id text NOT NULL,
  record_key text NOT NULL,
  reason text NOT NULL,
  candidates text[],
  PRIMARY KEY (dataset_id, record_key)
);

INSERT INTO ext.line_alias (dataset_id, opr_name, line_name, kric_opr_code, kric_line_code) VALUES
  ('odcloud-kr-korail-metro-address', '한국철도공사', '1호선', 'KR', '1'),
  ('odcloud-kr-korail-metro-address', '한국철도공사', '3호선', 'KR', '3'),
  ('odcloud-kr-korail-metro-address', '한국철도공사', '4호선', 'KR', '4'),
  ('odcloud-kr-korail-metro-address', '한국철도공사', '경강', 'KR', 'K5'),
  ('odcloud-kr-korail-metro-address', '한국철도공사', '경의중앙', 'KR', 'K4'),
  ('odcloud-kr-korail-metro-address', '한국철도공사', '경춘', 'KR', 'K2'),
  ('odcloud-kr-korail-metro-address', '한국철도공사', '대경선', 'KR', 'K7'),
  ('odcloud-kr-korail-metro-address', '한국철도공사', '동해', 'KR', 'K6'),
  ('odcloud-kr-korail-metro-address', '한국철도공사', '서해', 'KR', 'WS'),
  ('odcloud-kr-korail-metro-address', '한국철도공사', '수인분당', 'KR', 'K1'),
  ('odcloud-kr-busan-address', '부산교통공사', '1호선', 'BS', '1'),
  ('odcloud-kr-busan-address', '부산교통공사', '2호선', 'BS', '2'),
  ('odcloud-kr-busan-address', '부산교통공사', '3호선', 'BS', '3'),
  ('odcloud-kr-busan-address', '부산교통공사', '4호선', 'BS', '4'),
  ('odcloud-kr-daegu-address', '대구교통공사', '1호선', 'DG', '1'),
  ('odcloud-kr-daegu-address', '대구교통공사', '2호선', 'DG', '2'),
  ('odcloud-kr-daegu-address', '대구교통공사', '3호선', 'DG', '3'),
  ('odcloud-kr-seoul-metro-station-distance', '서울교통공사', '1호선', 'S1', '1'),
  ('odcloud-kr-seoul-metro-station-distance', '서울교통공사', '2호선', 'S1', '2'),
  ('odcloud-kr-seoul-metro-station-distance', '서울교통공사', '3호선', 'S1', '3'),
  ('odcloud-kr-seoul-metro-station-distance', '서울교통공사', '4호선', 'S1', '4'),
  ('odcloud-kr-seoul-metro-station-distance', '서울교통공사', '5호선', 'S1', '5'),
  ('odcloud-kr-seoul-metro-station-distance', '서울교통공사', '6호선', 'S1', '6'),
  ('odcloud-kr-seoul-metro-station-distance', '서울교통공사', '7호선', 'S1', '7'),
  ('odcloud-kr-seoul-metro-station-distance', '서울교통공사', '8호선', 'S1', '8'),
  ('odcloud-kr-korail-station-distance', '코레일', '1호선(경부선)', 'KR', '1'),
  ('odcloud-kr-korail-station-distance', '코레일', '1호선(경인선)', 'KR', '1'),
  ('odcloud-kr-korail-station-distance', '코레일', '1호선(광명선)', 'KR', '1'),
  ('odcloud-kr-korail-station-distance', '코레일', '1호선(서동탄선)', 'KR', '1'),
  ('odcloud-kr-korail-station-distance', '코레일', '3호선', 'KR', '3'),
  ('odcloud-kr-korail-station-distance', '코레일', '4호선', 'KR', '4'),
  ('odcloud-kr-korail-station-distance', '코레일', '경강', 'KR', 'K5'),
  ('odcloud-kr-korail-station-distance', '코레일', '경의중앙', 'KR', 'K4'),
  ('odcloud-kr-korail-station-distance', '코레일', '경춘', 'KR', 'K2'),
  ('odcloud-kr-korail-station-distance', '코레일', '대경선', 'KR', 'K7'),
  ('odcloud-kr-korail-station-distance', '코레일', '동해', 'KR', 'K6'),
  ('odcloud-kr-korail-station-distance', '코레일', '서해선', 'KR', 'WS'),
  ('odcloud-kr-korail-station-distance', '코레일', '수인분당', 'KR', 'K1'),
  ('odcloud-kr-seoul1-location', '서울교통공사', '1호선', 'S1', '1'),
  ('odcloud-kr-seoul1-location', '한국철도공사', '1호선', 'KR', '1'),
  ('odcloud-kr-seoul5-location', '서울교통공사', '5호선', 'S1', '5'),
  ('odcloud-kr-seoul9-location', '서울시메트로9호선주식회사', '9호선', 'S9', '9'),
  ('odcloud-kr-busan1-location', '부산교통공사', '1호선', 'BS', '1'),
  ('odcloud-kr-sinbundang-location', '네오트랜스주식회사', '신분당선', 'DX', 'D1'),
  ('odcloud-kr-sinbundang-distance', '네오트랜스주식회사', '신분당', 'DX', 'D1');

-- 대조 뷰 ------------------------------------------------------------------------------------------------
-- 대응한 역 기록마다 칸을 펴서 우리 값과 견준다. status = same · differs · ours_blank · theirs_blank
-- 좌표는 거리(m, 100m 안이면 same), 주소는 ext.addr_key, 이름은 ext.name_key, 영문은 영숫자만 소문자로 견준다
CREATE VIEW ext.v_station_compare AS
WITH m AS (
  SELECT r.*, d.provider, d.priority, mt.entity_type, mt.entity_id, mt.method,
         CASE WHEN mt.entity_type = 'line_station' THEN ls.station_id ELSE mt.entity_id END AS stn_id,
         ls.name_ko AS ls_name_ko, ls.name_en AS ls_name_en, ls.station_code AS ls_code
    FROM ext.station_record r
    JOIN ext.dataset d ON d.id = r.dataset_id
    JOIN ext.match mt ON mt.dataset_id = r.dataset_id AND mt.record_key = r.record_key
    LEFT JOIN public.line_station ls ON mt.entity_type = 'line_station' AND ls.id = mt.entity_id AND ls.deleted_at IS NULL
), o AS (
  SELECT m.*, s.name_ko AS s_name_ko, s.name_en AS s_name_en,
         coalesce(lp.geom, sp.geom) AS o_geom,
         coalesce(lp.address_road, sp.address_road) AS o_road,
         coalesce(lp.address_jibun, sp.address_jibun) AS o_jibun,
         (lp.borrowed_from_id IS NOT NULL) AS o_borrowed,
         (SELECT array_agg(x.code) FROM public.external_ref x
           WHERE x.entity_id = m.entity_id AND x.system IN ('stn_no_service', 'stn_no_operator')) AS o_codes,
         (SELECT n.name FROM public.entity_name n WHERE n.entity_id = m.stn_id AND n.kind = 'translation' AND n.lang = 'ja' ORDER BY n.ord LIMIT 1) AS o_ja,
         (SELECT n.name FROM public.entity_name n WHERE n.entity_id = m.stn_id AND n.kind = 'translation' AND n.lang = 'zh-Hans' ORDER BY n.ord LIMIT 1) AS o_zh_hans,
         (SELECT n.name FROM public.entity_name n WHERE n.entity_id = m.stn_id AND n.kind = 'translation' AND n.lang = 'zh-Hant' ORDER BY n.ord LIMIT 1) AS o_zh_hant
    FROM m
    JOIN public.station s ON s.id = m.stn_id AND s.deleted_at IS NULL
    LEFT JOIN public.v_line_station_point lp ON m.entity_type = 'line_station' AND lp.line_station_id = m.entity_id
    LEFT JOIN public.v_station_point sp ON m.entity_type = 'station' AND sp.station_id = m.entity_id
), f AS (
  SELECT o.dataset_id, o.record_key, o.provider, o.priority, o.entity_type, o.entity_id, o.stn_id, o.method, o.o_borrowed,
         v.field, v.theirs, v.ours, v.theirs_key, v.ours_key, v.distance_m
    FROM o
    CROSS JOIN LATERAL (VALUES
      ('name', o.name_ko, coalesce(nullif(o.ls_name_ko, ''), o.s_name_ko), ext.name_key(o.name_ko), ext.name_key(coalesce(nullif(o.ls_name_ko, ''), o.s_name_ko)), NULL::float8),
      ('name_en', o.name_en, coalesce(nullif(o.ls_name_en, ''), o.s_name_en),
         lower(regexp_replace(o.name_en, '[^A-Za-z0-9]', '', 'g')), lower(regexp_replace(coalesce(nullif(o.ls_name_en, ''), o.s_name_en), '[^A-Za-z0-9]', '', 'g')), NULL),
      ('name_ja', o.name_ja, o.o_ja, replace(o.name_ja, ' ', ''), replace(o.o_ja, ' ', ''), NULL),
      ('name_zh_hans', o.name_zh_hans, o.o_zh_hans, o.name_zh_hans, o.o_zh_hans, NULL),
      ('name_zh_hant', o.name_zh_hant, o.o_zh_hant, o.name_zh_hant, o.o_zh_hant, NULL),
      ('stn_no', o.stn_no, o.ls_code, o.stn_no,
         CASE WHEN o.stn_no = o.ls_code OR o.stn_no = ANY (coalesce(o.o_codes, '{}')) THEN o.stn_no ELSE o.ls_code END, NULL),
      ('address_road', o.address_road, o.o_road, ext.addr_key(o.address_road), ext.addr_key(o.o_road), NULL),
      ('address_jibun', o.address_jibun, o.o_jibun, ext.addr_key(o.address_jibun), ext.addr_key(o.o_jibun), NULL),
      ('geom',
         CASE WHEN o.geom IS NULL THEN NULL ELSE round(ST_Y(o.geom::geometry)::numeric, 6) || ',' || round(ST_X(o.geom::geometry)::numeric, 6) END,
         CASE WHEN o.o_geom IS NULL THEN NULL ELSE round(ST_Y(o.o_geom::geometry)::numeric, 6) || ',' || round(ST_X(o.o_geom::geometry)::numeric, 6) END,
         NULL, NULL,
         CASE WHEN o.geom IS NULL OR o.o_geom IS NULL THEN NULL ELSE ST_Distance(o.geom, o.o_geom) END)
    ) AS v(field, theirs, ours, theirs_key, ours_key, distance_m)
   WHERE v.theirs IS NOT NULL OR v.ours IS NOT NULL
)
SELECT f.*,
       CASE WHEN f.theirs IS NULL THEN 'theirs_blank'
            WHEN f.ours IS NULL THEN 'ours_blank'
            WHEN f.field = 'geom' THEN CASE WHEN f.distance_m <= 100 THEN 'same' ELSE 'differs' END
            WHEN f.theirs_key IS NOT DISTINCT FROM f.ours_key THEN 'same'
            ELSE 'differs' END AS status
  FROM f;

-- 대응하지 못한 역 기록
CREATE VIEW ext.v_unmatched AS
SELECT i.dataset_id, i.record_key, i.reason, i.candidates, r.opr_name, r.line_name, r.name_ko, r.station_code
  FROM ext.match_issue i
  LEFT JOIN ext.station_record r ON r.dataset_id = i.dataset_id AND r.record_key = i.record_key;
