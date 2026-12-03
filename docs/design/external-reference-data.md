# 외부 기준 자료 보관·대조 — 설계안 (2026-12-03)

공공데이터포털·TAGO·레일포털(KRIC)·서울 열린데이터에서 받은 **기준 자료**(역 정보·주소·위치·역간거리·노선 구성·코드·환승)를 DB 에 정규화해 담고, 우리 자료와 대조해 틀린 값을 고친다. 분기마다 다시 받아 같은 규칙으로 갱신한다.

- 범위 밖(지금): 시간표(서울교통공사·부산·광주·인천·대구 시간표, 코레일 운행계획·실적, KRIC 시간표 3종). 나중에 같은 틀(원본 층)에 얹는다 — 9절.
- 원칙: 이 자료는 **외부 자료의 사본**이지 도감의 사실이 아니다. 도감의 값을 바꾸는 것은 지금처럼 변경 묶음(도메인 적용기)으로만 한다(C-8 — 자동 반영 없음).

## 1. 받은 자료(2026-12-03, `docs/raw-open-api/results/2026-12-03/`)

| 묶음      | API id(카탈로그)                                                                                             | 행           | 레코드 키                   | 우리 쪽 대응                              |
| --------- | ------------------------------------------------------------------------------------------------------------ | ------------ | --------------------------- | ----------------------------------------- |
| 역(코드)  | `kric-station-info` — 이름 6개 언어·도로명·지번·좌표                                                         | 1,108        | 운영기관·선·역 코드         | 정거장(코드 대응)                         |
| 역(코드)  | `tago-subway-station-list` — TAGO 역 id·이름·노선                                                            | 1,108        | 역 id                       | 정거장(`tago_subway` 1,107곳 이미 이어짐) |
| 노선 구성 | `kric-subway-route-info` — 권역·노선 코드·순서                                                               | 1,108        | 노선 코드·순서              | 정거장 순서                               |
| 환승      | `kric-station-transfer-info` — 환승 노선·승차 위치·하차 안내                                                 | 1,049        | 역 코드·환승 노선·하차 안내 | (도감에 칸 없음 — 9절)                    |
| 역(이름)  | `seoul-open-subway-station` — 서울 역 코드·역번호(FR_CODE)·영·중·일 이름                                     | 799          | 서울 역 코드                | 정거장(역번호·노선)                       |
| 주소      | `odcloud-kr-korail-metro-address`·`-busan-address`·`-daegu-address`                                          | 1,150·114·94 | 운영기관·선명·역명          | 정거장(이름 대응)                         |
| 위치      | `odcloud-kr-seoul1/5/9-location`·`-busan1-location`·`-sinbundang-location`·`odcloud-korail-station-location` | 40~202       | 운영기관·선명·역명          | 정거장(이름 대응)                         |
| 역간거리  | `odcloud-kr-korail-station-distance`·`-seoul-metro-station-distance`·`-sinbundang-distance`                  | 447·318·16   | 선명·역명                   | 정거장 km                                 |
| 운행거리  | `odcloud-korail-distance-gyeongbu-hsr`·`-honam-hsr`·`-jeolla`·`-gangneung` — 역×역 표                        | 10~42        | 노선·기준역·역              | 정거장 km                                 |
| KTX 역    | `odcloud-korail-ktx-stations` — 노선별 순번·주소                                                             | 102          | 노선명·순번                 | 운행 노선 정차·주소                       |
| 기차역    | `tago-train-city-stations` — TAGO 기차역 id(NAT…)                                                            | 349          | 역 id                       | 역 그룹(`tago_train` — 아직 0곳)          |
| 노선      | `molit-urban-railway-line` — 노선 id·기점·종점                                                               | 65           | 노선 id                     | 철도 노선·운행 노선 기점·종점             |
| 코드      | `korail-run-codes`·`tago-train-city-codes`·`tago-train-vehicle-kinds`                                        | 164·16·15    | 종류·코드                   | 코드 대응표                               |
| 그 밖     | 화물역·물류기지·역 운영현황·철도 용어해설·철도 용어 사전·철도 유휴부지                                       | 86~36,341    | 자료마다                    | 용어 사전(`glossary_term`) 등 — 10절      |

**코드로 이어지는 자료**: TAGO 지하철 역 id 는 `MTR` + KRIC 운영기관 코드 + 선 코드 + 역 코드다(1,108곳 모두 일치 확인). 우리 정거장 1,107곳이 이미 TAGO id(`tago_subway`)를 갖고 있어 KRIC 역 1,084곳이 이름 대조 없이 정거장에 이어진다. 나머지 자료(국가철도공단·코레일 파일 데이터)는 운영기관·선명·역명으로만 이어진다.

## 2. 층

```
수집(분기) ─► 원본 층 ext.raw_record   — API 응답 행 그대로(jsonb) + 키 + 해시. 최신 한 벌, 처음·마지막으로 본 적재
             │ 변환 규칙(데이터셋마다, 판 번호)
             ▼
             정규화 층 ext.station_record · ext.distance_record · ext.transfer_record · ext.code_record
             │ 대응 규칙(코드 → 이름 → 수동)
             ▼
             대응 ext.match (외부 기록 ↔ 우리 정거장·역 그룹·철도 노선)
             │
             ▼
             대조 뷰 ext.v_*_compare  — 칸마다 같음·다름·우리만 빔·자료만 빔
             │ 사람이 확인
             ▼
             변경 묶음(도메인 적용기) — 출처 = 데이터셋의 source, 위치(locator) = 레코드 키
```

- 원본 층이 있으면 변환 규칙을 고쳐도 API 를 다시 부르지 않고 정규화 층을 다시 만들 수 있다.
- 정규화 층은 데이터셋마다 칸 이름이 달라도 같은 모양(역이면 이름·코드·주소·좌표·km·순서)으로 맞춘다 — 대조 뷰가 한 벌이면 된다.

## 3. 스키마(초안)

새 스키마 `ext`(외부 기준 자료). `osm` 처럼 자체 자료와 나눠 둔다. 공개 API·공개 덤프에 나가지 않는다.

```sql
CREATE SCHEMA ext;

-- 데이터셋 = 외부 API 카탈로그 항목 하나(시트 여러 개를 합친 것도 하나)
CREATE TABLE ext.dataset (
  id text PRIMARY KEY,                       -- ingest.api_endpoint.id 와 같게
  provider text NOT NULL,                    -- data_go_kr · tago · kric · seoul_open
  kind text NOT NULL,                        -- station · route · distance · transfer · code · term · other
  source_id text REFERENCES source(id),      -- 변경 묶음에 붙일 출처
  transform_version int NOT NULL DEFAULT 1,  -- 변환 규칙 판(코드의 판과 같아야 적재한다)
  note text
);

-- 적재 한 번(분기마다, 데이터셋마다)
CREATE TABLE ext.load (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dataset_id text NOT NULL REFERENCES ext.dataset(id),
  run_id bigint REFERENCES ingest.run(id),
  fetched_at timestamptz NOT NULL,           -- API 를 부른 때
  loaded_at timestamptz NOT NULL DEFAULT now(),
  transform_version int NOT NULL,
  params jsonb,                              -- 부른 매개변수(순회한 코드)
  row_count int NOT NULL, added int NOT NULL, changed int NOT NULL, removed int NOT NULL
);

-- 원본 행(최신 한 벌). 이번 적재에 없으면 last_load_id 가 옛 적재에 머문다 = 자료에서 빠진 것
CREATE TABLE ext.raw_record (
  dataset_id text NOT NULL REFERENCES ext.dataset(id),
  record_key text NOT NULL,                  -- 데이터셋마다 정한 키(5절)
  payload jsonb NOT NULL,                    -- 응답 행 그대로
  sha256 text NOT NULL,                      -- 키 순서를 고정한 payload 의 해시
  first_load_id bigint NOT NULL REFERENCES ext.load(id),
  last_load_id bigint NOT NULL REFERENCES ext.load(id),
  changed_load_id bigint NOT NULL REFERENCES ext.load(id),  -- 값이 마지막으로 바뀐 적재
  PRIMARY KEY (dataset_id, record_key)
);

-- 역 기록(자료마다 "역"을 보는 방식을 한 모양으로)
CREATE TABLE ext.station_record (
  dataset_id text NOT NULL, record_key text NOT NULL,
  opr_code text, opr_name text,              -- KRIC 운영기관 코드(AR·KR·S1…)·자료의 운영기관 이름
  line_code text, line_name text,            -- KRIC 선 코드·자료의 선명 원문
  station_code text,                         -- 자료의 역 코드(KRIC 역·TAGO id·서울 역 코드·NAT…)
  kric_key text,                             -- 운영기관|선|역(KRIC·TAGO 에서 계산)
  stn_no text,                               -- 승객용 역번호(서울 FR_CODE 등)
  route_code text, seq int,                  -- 노선 구성(KRIC 노선 정보·KTX 노선별 순번)
  name_ko text NOT NULL, name_sub text,      -- 괄호 부역명은 name_sub 로
  name_en text, name_rom text, name_ja text, name_zh_hans text, name_zh_hant text,
  address_road text, address_jibun text,     -- 정규화한 값(6절). 원문은 raw_record
  geom geography(Point, 4326),
  km numeric(8, 3),                          -- 노선 기점부터 거리(자료에 있으면)
  region text,
  PRIMARY KEY (dataset_id, record_key),
  FOREIGN KEY (dataset_id, record_key) REFERENCES ext.raw_record ON DELETE CASCADE
);

-- 역간거리(역×역 표도 긴 모양으로)
CREATE TABLE ext.distance_record (
  dataset_id text NOT NULL, record_key text NOT NULL,
  line_name text NOT NULL, from_name text, to_name text NOT NULL,
  km numeric(8, 3) NOT NULL,                 -- 역간거리 자료 = 앞 역부터, 운행거리 표 = 기준역부터
  basis text NOT NULL,                       -- 'prev'(앞 역부터) · 'origin'(기준역부터)
  PRIMARY KEY (dataset_id, record_key),
  FOREIGN KEY (dataset_id, record_key) REFERENCES ext.raw_record ON DELETE CASCADE
);

-- 환승(레일포털)
CREATE TABLE ext.transfer_record (
  dataset_id text NOT NULL, record_key text NOT NULL,
  kric_key text NOT NULL, to_line_code text, to_line_text text,
  board_position text, distance_m numeric,
  PRIMARY KEY (dataset_id, record_key),
  FOREIGN KEY (dataset_id, record_key) REFERENCES ext.raw_record ON DELETE CASCADE
);

-- 코드표(코레일 운행정보 코드·TAGO 도시·차량 종류)
CREATE TABLE ext.code_record (
  dataset_id text NOT NULL, record_key text NOT NULL,
  code_type text NOT NULL, code text NOT NULL, value text,
  PRIMARY KEY (dataset_id, record_key),
  FOREIGN KEY (dataset_id, record_key) REFERENCES ext.raw_record ON DELETE CASCADE
);

-- 선명 대응표(파일 자료의 운영기관·선명 → 레일포털 운영기관·선 코드) — 적재 도구가 기본값을 넣고 사람이 고친다.
-- 파일 자료는 이 표로 레일포털 선을 찾고, 그 선의 역 가운데 이름이 같은 역을 거쳐 우리 정거장에 잇는다(7절)
CREATE TABLE ext.line_alias (
  dataset_id text NOT NULL, opr_name text NOT NULL DEFAULT '', line_name text NOT NULL,
  kric_opr_code text NOT NULL, kric_line_code text NOT NULL,   -- 예: (한국철도공사, 수인분당) → (KR, K1)
  note text,
  PRIMARY KEY (dataset_id, opr_name, line_name)
);

-- 대응(외부 기록 ↔ 우리 개체). 수동 대응은 다시 적재해도 남는다
CREATE TABLE ext.match (
  dataset_id text NOT NULL, record_key text NOT NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('line_station', 'station', 'line')),
  entity_id text NOT NULL,
  method text NOT NULL CHECK (method IN ('code', 'name', 'manual')),
  note text, decided_by text, decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (dataset_id, record_key)
);
-- 대응하지 못한 기록·겹치는 후보는 뷰(ext.v_unmatched)로 본다
```

대조 뷰(정규화 층 + 대응 + 우리 값):

- `ext.v_station_compare` — 칸(이름·영문·일·중 이름·도로명·지번·좌표 거리·역번호·km·순서)마다 `same` · `differs` · `ours_blank` · `theirs_blank`. 좌표는 거리(m), 주소는 비교용 정규형(6절)으로 견준다.
- `ext.v_distance_compare` — 정거장 km 차이(앞 역부터 거리를 누적한 값과 견준다).
- `ext.v_unmatched` — 대응하지 못한 외부 기록과 사유(후보 없음·후보 여럿).

## 4. 쓰기 경로

- `ext` 스키마 쓰기는 "기계적 데이터 쓰기 경로"(Q98 A — 시간표·`osm` 과 같은 예외)로 둔다: 적재 도구가 SQL 트랜잭션 하나로 쓰고 `ingest.run` 에 실행을 기록한다. 도감의 사실이 아니므로 변경 묶음을 거치지 않는다.
- 도감 값의 수정은 대조 결과를 사람이 확인한 뒤 변경 묶음으로(출처 = `ext.dataset.source_id`, 위치 = 데이터셋·레코드 키).
- 적재 도구 = `packages/importers` 의 새 작업 `ext-load`(관리 앱 작업 화면에서도 실행). 변환 규칙은 데이터셋마다 TS 모듈 하나(`packages/importers/src/ext/<dataset>.ts`) — 키 규칙·칸 대응·정규화·판 번호.
- 호출 원문: 적재가 끝난 분기 수집 호출은 `ingest.api_call.response_body` 를 비운다(호출 기록은 남긴다) — 같은 자료를 두 번 담지 않는다.

## 5. 레코드 키

| 데이터셋                 | 키           |
| ------------------------ | ------------ |
| KRIC 역 정보·환승        | `운영기관    | 선        | 역`(환승은 `                                           | 환승 노선 | 하차 안내`) |
| KRIC 노선 정보           | `권역        | 노선 코드 | 순서`                                                  |
| TAGO 지하철·기차역       | 역 id        |
| 서울 열린데이터          | `STATION_CD` |
| 국가철도공단·코레일 파일 | `운영기관    | 선명      | 역명`(같은 키가 둘이면 `#2` 를 붙인다 — 보고에 남긴다) |
| 운행거리 표              | `기준역      | 역`       |
| 코드표                   | `종류        | 코드`     |

## 6. 변환 규칙(정규화)

공통: 앞뒤 공백·겹친 공백 정리, 전각 → 반각, 빈 문자열 → NULL, 숫자 문자열 → 숫자(`"8.0"` → 8.0).

- **이름**: 끝의 괄호를 부역명으로 나눈다(`청량리(서울시립대입구)` → 청량리 + 서울시립대입구). `(신호장)`·`(신호소)`·`(보)` 같은 종류 표시는 부역명이 아니라 종류로. 대조할 때는 끝의 "역"을 뗀다(`서울역` ↔ `서울`).
- **주소**: 시·도 이름을 지금 이름으로(`서울시` → 서울특별시, `강원도` → 강원특별자치도, `전라북도` → 전북특별자치도). 괄호 참고항목 뒤의 덧붙임을 뗀다(`… (동자동) 공항철도 서울역` → `… (동자동)`). 비교용 정규형 = 괄호 참고항목·공백을 모두 뺀 것(`지하 92` = `지하92`).
- **좌표**: (0, 0)·한국 범위(위도 33~39, 경도 124~132) 밖은 버린다. 코레일 역 위치 정보(`odcloud-korail-station-location`)는 역마다 정밀도가 달라(202곳 중 46곳이 소수 2자리 — 1km 단위) **위도·경도 모두 소수 5자리 이상**인 것만 좌표로 쓴다(끝의 0 은 채움으로 보고 뺀다, 2026-12-03 사용자 결정).
- **선명**: `ext.line_alias` 로 레일포털 운영기관·선 코드에 잇는다(`한국철도공사`·`코레일` → KR, `1호선(경부선)`·`1호선(경인선)` → KR 1, `서해`·`서해선` → KR WS, `신분당선` → DX D1). 대응표에 없는 선명은 보고서에 올린다.
- **역×역 표**: `기준역명` 행마다 다른 역 칸을 (기준역, 역, km) 로 편다. 대각선(0)은 버린다.

## 7. 대응 규칙

1. **코드**: KRIC·TAGO 기록 — `kric_key` 로 만든 TAGO id 가 우리 정거장의 `tago_subway` 와 같으면 그 정거장(1,084곳).
2. **레일포털을 거쳐**: 선명이 있는 파일 데이터(주소·위치·역간거리)와 서울 열린데이터 — `line_alias` 로 레일포털 선을 찾고, 그 선의 역 가운데 정규화 이름이 같은 역 하나 → 그 역의 대응(1번)을 따른다. 레일포털은 공식 역명이라 이름이 흔들리지 않고, 한 선 안에서만 찾아 동명 역이 섞이지 않는다.
   - 한 선명이 레일포털 선 여럿을 가리킬 수 있다(0004 — 서울 열린데이터 "01호선" = 코레일 1호선 + 서울교통공사 1호선, 33행). 같은 이름 역이 여럿이면 역번호(자료의 역번호 = 레일포털 역 코드)가 같은 것 하나로 좁힌다.
   - 서울 열린데이터의 역번호(FR_CODE)만으로 찾던 규칙(`kric_stn_no`)은 없앴다 — 레일포털 역 코드와 다른 노선이 많다(2026-12-03 Q170).
3. **이름**: 선명이 없는 기록(코레일 주소데이터의 일반철도 역 828곳·코레일 역 위치·KTX 역·화물역·TAGO 기차역) — 정규화 이름이 같은 역 그룹이 하나뿐이면 그 역 그룹(`entity_type = station`). 둘 이상이면 자료의 **운영기관**(`ext.operator_alias` — 그 운영기관의 정거장이 있는 역 그룹)과 **지역**(TAGO 도시 코드 → 이름, 시·도 이름 또는 `ext.region_alias` — 화물역 현황의 "수도서부"·"대전충남" 같은 본부 표기)으로 좁혀 하나가 남으면 그것(0004). 그래도 여럿이면 대응하지 않고 `v_unmatched` 로.
4. **수동**: 관리 앱(또는 SQL)에서 사람이 정한 대응. 다시 적재해도 유지한다.
5. 대응이 바뀌면(자료의 역 코드가 바뀜 등) 보고서에 올린다.

## 8. 분기 갱신 절차

1. `tools/api-snapshot/snapshot.py`(목록형)·`kric_by_station.py`(레일포털 역 단위) 로 받는다.
2. `ext-load` — 원본 층 갱신(해시로 새로·바뀜·빠짐 계산) → 정규화 층 다시 변환 → 대응 다시 계산(수동 대응 유지) → `ext.load` 에 건수.
3. 대조 뷰에서 **이번 적재로 새로 생긴 차이**만 본다(`changed_load_id` = 이번 적재).
4. 사람이 확인한 것만 변경 묶음으로 고친다.

## 9. 나중에 얹을 것

- **시간표**: 원본 층(`ext.raw_record`)에 같은 방식으로 담고, 정규화는 열차 단위 시간표(`timetable_edition`·`train_trip`)와 견주는 뷰로. 행 수가 많아(130만 행 이상) 별도 단계.
  - 첫 대상(Q172): 레일포털 3종. 2026-12-03 받은 것을 견줘 보니 **사실상 같은 자료**다 — (운영기관·선·역·요일·열차번호·도착·출발)이 674,725행 같고, 역사별만 44행·열차별만 2행·급행판만 44행 다르다(받은 시각 차이로 보임). 역사별(`stationTimetable`)에는 기점·종점 역 코드가, 급행판(`subwayTimetableExp`)에는 급행 표시(`exptCd` = 1, 17,590행)가 더 있다. → 역사별 + 급행판 둘로 충분하다(열차별 `subwayTimetable` 은 같은 내용).
- **환승 정보·출구·편의시설**: 도감에 칸이 없다 — 보여 줄지부터 정한다.

## 10. 결정(2026-12-03 사용자 확인 — 모두 추천안)

| 번호  | 무엇                                                          | 결정                                                                                                                                                            |
| ----- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EXT-1 | 자리                                                          | 새 스키마 `ext`. `ingest`(수집 실행 기록)와 나눈다                                                                                                              |
| EXT-2 | 쓰기 경로                                                     | 기계적 데이터 쓰기 경로(Q98 A 예외에 `ext` 를 더한다) — 도감 사실이 아니므로                                                                                    |
| EXT-3 | 이력                                                          | 최신 한 벌 + 처음·마지막으로 본·마지막으로 바뀐 적재. 바뀌기 전 값은 남기지 않는다                                                                              |
| EXT-4 | 원본 파일                                                     | DB 에 넣은 자료의 파일은 지우고(README 는 남김), 아직 DB 에 없는 시간표 파일은 gzip 으로 남긴다                                                                 |
| EXT-5 | 그 밖 자료(용어 해설·용어 사전·유휴부지·물류기지·역 운영현황) | 원본 층에만 넣는다. 화물역은 역 기록으로 정규화. 용어 사전은 `glossary_term` 대조를 따로                                                                        |
| EXT-6 | 자료끼리 값이 다를 때                                         | 우선순위 = 레일포털(KRIC) > 국가철도공단·코레일 파일 > TAGO. 보고서에 둘 다 보이고 사람이 고른다                                                                |
| EXT-7 | 우리 값을 고치는 기준                                         | 우리 값이 비었으면 우선순위 자료로 채운다. 다르면 보고서로 원인을 본 뒤 우리 값이 틀린 것만 교체 — 더 정확한 근거(고시 등)가 있는 값은 두고, 애매한 것은 묻는다 |

## 11. 구현 기록

- **1단계(2026-12-03)**: 마이그레이션 `0002_ext_schema.sql`(표·비교 함수·선명 대응 기본값 45행·대조 뷰), 적재 도구 `ext-load`(`packages/importers/src/ext/` — `datasets.ts` 데이터셋 정의 31개, `normalize.ts` 변환 규칙, `load.ts` 적재·대응), 시험(정규화 단위 시험, 두 번 적재하는 통합 시험).
- 설계와 달라진 점: `ext.line_alias` 는 우리 철도 노선이 아니라 **레일포털 선 코드**를 가리킨다(파일 자료의 선명이 레일포털 선에 1:1 로 대응한다 — 45쌍 확인). 운행거리 표는 원본 한 행이 거리 기록 여러 개가 되어 `distance_record` 의 키에 도착역을 넣었다. 대응 방법에 `kric`(레일포털 경유)을 더했다.
- 다음: 운영 DB 에 적재 → 데이터셋마다 대조(주소·좌표·이름·역번호 → 역간거리) → 틀린 값 교체(변경 묶음).
- **2단계(2026-12-03, review-261203 답 반영)**:
  - `0004_ext_match_aliases.sql`: 선명 대응표가 선 여럿을 가리킬 수 있게(기본 키에 레일포털 선), 서울 열린데이터 33행, `ext.operator_alias`·`ext.region_alias`, 원본 층의 자료 안 순서 `ext.raw_record.ord`.
  - 원본 층에서 다시 변환: `ext-load --from-db [--datasets …]` — 받은 파일 없이 최신 한 벌을 다시 변환·대응한다(규칙을 고친 뒤). 원본 층에는 수집 도구가 붙인 `_` 칸을 넣지 않되, 데이터셋이 `keepParams` 로 고른 요청 인자는 `_params` 로 남긴다(TAGO 기차역의 도시 코드). 역간거리처럼 순서가 뜻이 있는 자료는 `ord` 가 없으면 다시 변환하지 않는다.
  - `0005_ext_distance_compare.sql`: 역간거리 대조 뷰 `ext.v_distance_points`·`v_distance_groups`·`v_distance_compare` — 묶음(앞 역부터 = 운영기관·선명, 기준역부터 = 선명·기준역)마다 누적해 이름이 가장 많이 맞는 철도 노선의 정거장 km 와 견주고, 우리 km 가 있는 점이 5개 이상이며 (우리 km − 누적)이 중앙값에서 0.2 km 안이면 "기준 같음", 그 묶음의 빈 km 를 `fill_km` 으로 낸다.
  - 결과: 대응 5,329 → 6,176, 남은 문제 1,143 → 296. 역간거리 "기준 같음" 묶음의 정거장은 km 가 이미 다 있어 채울 칸 0(Q169). 보고서 `docs/review/ext-remaining-2026-12-03.md`.
