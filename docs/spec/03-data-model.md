# 03. 데이터 모델 — DB 스키마 전체

> **마이그레이션 번호**: 2026-12-03 에 0001~0092 를 기준선 `0001_baseline.sql` 로 합쳤다. 본문의 "(0072)"·"0085" 같은 번호는 합치기 전 파일 번호(git 이력)이고, 새 변경은 `0002_…` 부터다.
>
> 이 문서가 구현의 기준이다. SQL 마이그레이션(`packages/db/sql`)과 zod 계약(`packages/contracts`)은 이 문서와 일치해야 하며, 바꿀 때는 이 문서를 먼저 고친다.
> round-01·02 결정 반영(2026-11-20, [decisions.md](../decisions.md)). 아직 열린 질문은 `(→ R-Qn)` 로 표시한다(review/round-03.md).

## 1. 설계 원칙

| ID        | 원칙                                                                                                                                                                                                                                                                                                                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-DM-001 | **정규화 관계형.** 조회·필터·관계에 쓰는 모든 값은 열 또는 관계 테이블로 둔다. `jsonb` 는 부가 정보(`extra`)·외부 원본 스냅샷·감사 전/후 값에만 쓴다. (Q15)                                                                                                                                                                                                                                        |
| FR-DM-002 | **DB 가 무결성을 보장한다.** 참조는 FK, 값 범위는 CHECK, 유일성은 UNIQUE. 앱 검증은 DB 가 표현할 수 없는 규칙(8절)만.                                                                                                                                                                                                                                                                              |
| FR-DM-003 | **원천 데이터만 저장, 파생 값은 뷰.** 역의 권역·소속 철도 노선·정차 운행 노선 종류·상태·개통일(정거장에서 계산), 노선의 권역, 상속 검수 상태, 개체 필드에서 나오는 연표 이벤트, 계획 현재 단계·개통 목표, 시점별 지도는 뷰로 계산한다(6절). (Q26·Q27·Q28·Q71)                                                                                                                                      |
| FR-DM-004 | **보정(override) 계층 없음.** 공공데이터에서 온 값도 이관 후에는 개체 행의 값이다. 외부 데이터셋과의 대응은 `external_ref` 로만. (Q20·Q21)                                                                                                                                                                                                                                                         |
| FR-DM-005 | **모든 큐레이션 개체는 출처 ≥ 1, `checked_at` 필수**(C-1).                                                                                                                                                                                                                                                                                                                                         |
| FR-DM-006 | **전역 ID 레지스트리** `entity` 로 개체 간 다형 참조(출처 연결, 별칭, 외부 코드, 첨부, 이벤트 대상, 감사)에도 FK 를 건다. 삭제된 id 도 레지스트리에 남아 **영구 예약**된다.                                                                                                                                                                                                                        |
| FR-DM-007 | 모든 쓰기 가능한 개체 테이블은 `version`(낙관적 잠금)·생성·수정·**소프트 삭제** 메타를 가진다. (Q37·Q38·Q74)                                                                                                                                                                                                                                                                                       |
| FR-DM-008 | OSM(ODbL) 데이터는 스키마 `osm` 에만 둔다. `public` 스키마의 자체 데이터 테이블은 `osm` 을 FK 로 참조하지 않는다(매핑 표는 OSM id 숫자만 보관)(C-6, Q31).                                                                                                                                                                                                                                          |
| FR-DM-009 | **역은 2단계**(용어 2026-11-27): `station` = **역 그룹**(이용자가 "소사역"이라 부르는 장소, 환승역이면 환승 그룹, 아니어도 반드시 존재, 공개 역 페이지 단위) / `line_station` = **정거장**(한 철도 노선·한 운영기관의 역 — 이름·운영기관·상태·개통일·역번호·외부 코드·코레일 정거장 등급·소속 관리역). 문서·관리 앱에서 "역"을 단독 용어로 쓰지 않는다(이름 안에서만: "소사역"). (Q25 B → Q70~Q72) |

## 2. 공통 규약

### 2-1. 식별자 (Q16 C → Q69 A)

- 개체 PK 는 `id text`. 형식 `<접두사>-<슬러그>`(소문자·숫자·하이픈). 기존 ID 승계(C-9) — 단 아래 두 종류만 바꾸고 `id_redirect` 에 남긴다.

| 개체       | 접두사  | 예 / 비고                                                                                                                   |
| ---------- | ------- | --------------------------------------------------------------------------------------------------------------------------- |
| 출처       | `src-`  | `src-molit-nrp4-notice`                                                                                                     |
| 출처 계열  | `sg-`   | `sg-molit-notice` (출처 상위 계층, 0051)                                                                                    |
| 운영기관   | `op-`   | `op-korail` (신설)                                                                                                          |
| 역         | `stn-`  | `stn-seoul`                                                                                                                 |
| 정거장     | `ls-`   | `ls-gyeongbu--seoul` (`ls-<노선 id 꼬리>--<역 id 꼬리>`, 같은 노선에 같은 역이 두 번이면 `-2`). **내부 id — 공개 URL 없음** |
| 노선       | `line-` | `line-gyeongbu`                                                                                                             |
| 열차 등급  | `tc-`   | `tc-ktx`                                                                                                                    |
| 운행 노선  | `svc-`  | `svc-sudogwon-1`                                                                                                            |
| 상위 계획  | `pp-`   | **변경**: `national_rail_4` → `pp-national-rail-4`, `metro_seoul_2` → `pp-metro-seoul-2` (밑줄 → 하이픈 + 접두사)           |
| 계획 사업  | `plan-` | `plan-honam-hsr-gomagwon-imseongri`                                                                                         |
| 반영 항목  | `pi-`   | `pi-national-rail-2-gyeonggang-yeoju-wonju` (`pi-<상위 계획 꼬리>-<사업 꼬리>[-n]`, 0009 PL — 상위 계획 문서의 사업 한 줄)  |
| 이벤트     | `evt-`  | `evt-opened-gtx-a-2024-03-30`                                                                                               |
| 열차번호대 | `tnr-`  |                                                                                                                             |
| 차량번호대 | `rsn-`  |                                                                                                                             |
| 환승센터   | `xc-`   | **변경**: `tc-daegok` → `xc-daegok` (열차 등급 `tc-` 와 구분. 실제 충돌은 0건이었음)                                        |
| 노선도     | `map-`  |                                                                                                                             |
| 용어       | `term-` |                                                                                                                             |

- 관계 테이블(정차 패턴 역, 계획 반영 내역 등)은 `id bigint generated always as identity` 대리키.
- ID 변경은 `id_redirect(old_id, new_id, changed_at, reason)` 에 남기고 공개 사이트는 경로·쿼리 값은 301, 앵커(`#national_rail_4`)는 페이지 스크립트로 새 앵커에 연결한다(06 문서 FR-WEB-004).

### 2-2. 전역 개체 레지스트리

```sql
CREATE TABLE entity (
  id          text PRIMARY KEY,
  type        text NOT NULL,          -- 5절 entity_type
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz              -- 소프트 삭제 시각(개체 테이블과 동기). 행은 지우지 않는다 = id 영구 예약
);
-- 각 개체 테이블: id text PRIMARY KEY REFERENCES entity(id) ...
-- 개체 행 INSERT 전에 entity 행을 같은 트랜잭션에서 만든다(도메인 적용기).
-- 트리거 entity_type_guard: entity.type 과 개체 테이블 일치.
```

### 2-3. 퍼지 날짜 (Q18 A)

`FUZZY(x)` 는 다음 네 열을 뜻한다.

```sql
x_value      text,   -- day: YYYY-MM-DD / month: YYYY-MM / half: YYYY-H1|H2 / year: YYYY / unknown: NULL
x_precision  text,   -- 'day'|'month'|'half'|'year'|'unknown'  (NULL = 값 자체가 없음)
x_from       date GENERATED ALWAYS AS (fuzzy_from(x_value, x_precision)) STORED,
x_to         date GENERATED ALWAYS AS (fuzzy_to(x_value, x_precision)) STORED
CHECK (fuzzy_valid(x_value, x_precision))
```

- `precision='unknown'` = 날짜가 있었으나 모름, 네 열 모두 NULL = 해당 없음. `FUZZY(x) NOT NULL` = `x_precision NOT NULL`.
- 정렬: `x_from` 오름차순, 같으면 정밀도 높은 것 먼저, unknown 은 맨 뒤.

> **DDL 약식 표기**: `FUZZY(x)` 는 위 네 열, `name_ko, name_en, …` 처럼 열 이름만 나열한 줄은 2-4절, `REC` 는 2-5절, `META` 는 2-6절의 열 묶음. 실제 마이그레이션은 Drizzle 공용 헬퍼(`fuzzy('x')`, `names()`, `rec()`, `meta()`)로 펼친다.

### 2-4. 이름

```sql
name_ko     text NOT NULL CHECK (name_ko <> ''),   -- 역은 "역" 접미사 없이
name_en     text,      -- 기관 공개 영문명만. 추정 로마자 금지
name_hanja  text,
name_full   text       -- 정식 명칭 병기(GTX-A → 수도권광역급행철도 A노선)
```

별칭·옛 이름·부역명·내부 표기는 `entity_name`(3-1절).

**역 그룹·정거장 이름의 접미사(2026-12-01 사용자 결정, 0069).** 저장하는 이름(`station.name_ko`·`line_station.name_ko`)에는 "역"·"신호장"·"신호소"·"조차장" 같은 **정거장 접미사를 넣지 않는다**(모량신호장 → `모량`). 화면에 보이는 **표시 이름**(`display_name`)은 저장 이름 + 접미사로 뷰가 계산한다 — 정거장 등급이 바뀌어도 이름을 고치지 않는다.

| 접미사 | 정거장의 코레일 정거장 등급(`korail_class`)                                                                       |
| ------ | ----------------------------------------------------------------------------------------------------------------- |
| 역     | 관리역·보통역·운전간이역·배치간이역·갑종 위탁발매소·무배치간이역·임시승강장, 등급 없음(코레일이 아닌 정거장 포함) |
| 조차장 | 조차장                                                                                                            |
| 신호장 | 신호장                                                                                                            |
| 신호소 | 신호소                                                                                                            |

- 정거장의 접미사 = 그 정거장 등급의 접미사. 등급이 없으면 역 그룹의 접미사.
- 역 그룹의 접미사 = 등급이 있는 정거장 중 현재(운영·휴업·공사·계획) 정거장을 먼저 보고, 그중 가장 높은 것(역 > 조차장 > 신호장 > 신호소). 등급 있는 정거장이 없으면 "역".
- 저장 이름이 이미 "역"으로 끝나면 "역"을 덧붙이지 않는다(역 이름을 딴 노면전차 정거장 "서대전역").
- 저장 이름 끝의 옛 역 구분 "(구)"(도감이 붙인 표시)는 표시 이름에서 앞으로 뺀다(해운대(구) → (구)해운대역, 0071 — 2026-12-01 사용자 결정, 저장 이름은 그대로). 끝의 다른 괄호(부역명)는 그 앞에 접미사를 끼운다(방림(양림역사문화마을) → 방림역(양림역사문화마을), 0070). 임시 이름(계획 정거장 번호 "114정거장 (장지1교)"·"정거장2 (신당)", 부호 "SB08 (화서동)")에는 "역"을 붙이지 않는다(0070).
- "화물"은 접미사가 아니라 이름이다(군산화물 → 표시 "군산화물역"). 화물 취급만 하는 역도 공식 이름에 "화물"이 없으면 그대로다(도담 → "도담역", 오봉 → "오봉역").
- 부역명이 있는 정식 이름(`name_full`, "대사(충남대병원)")은 저장 이름 뒤에 접미사를 끼워 `display_name_full`("대사역(충남대병원)")로 보인다.
- 영문 이름(`name_en`)은 기관 공개 표기를 그대로 둔다(이 규칙 밖).
- 공개 사이트의 역 페이지 제목·목록·검색·지도 이름표가 표시 이름을 쓴다(2026-12-01 사용자 선택 — 지도 이름표 포함).
- 뷰 `v_station_display`·`v_line_station_display`(파생, 저장하지 않음). 같은 규칙의 TS 구현(`@k-raildex/contracts` `stopNameSuffix`·`displayName`)은 교차 시험으로 맞춘다. 품질 X-stop-name-suffix: 저장 이름이 접미사로 끝남.

### 2-5. 큐레이션 메타 `REC`

```sql
checked_at       date NOT NULL,                 -- 출처와 마지막으로 대조한 날 (C-1)
provenance_note  text,                          -- 출처 메모(공개)
review_status    text NOT NULL DEFAULT 'unverified',  -- verified|unverified|flagged (Q35)
reviewed_at      timestamptz,
editor_note      text,                          -- 내부 메모(비공개). 기존 YAML 주석 이관처 (Q41)
extra            jsonb NOT NULL DEFAULT '{}',
META
```

출처 목록은 `record_source`(3-3절). "출처 ≥ 1" 은 지연 제약 트리거로 커밋 시점에 검사한다.

### 2-6. 쓰기 메타 `META` (모든 쓰기 가능 테이블)

```sql
version          integer NOT NULL DEFAULT 1,    -- 낙관적 잠금 (Q38)
created_at       timestamptz NOT NULL DEFAULT now(),
updated_at       timestamptz NOT NULL DEFAULT now(),
created_by       uuid REFERENCES app_user(id),  -- 관리자 / system / agent 서비스 계정
updated_by       uuid REFERENCES app_user(id),
last_changeset_id text REFERENCES changeset(id),
deleted_at       timestamptz,                   -- 소프트 삭제 (Q74)
deleted_by       uuid REFERENCES app_user(id),
delete_reason    text
```

### 2-7. 코드값 (Q19 A)

- DB 는 `text + CHECK (x IN (...))`. 값 목록·한국어 라벨·순서·설명의 단일 정의는 `packages/contracts/src/codes.ts`, CHECK 는 거기서 생성. 값 목록은 5절.

### 2-8. 좌표·선형

- 점 `geography(Point,4326)`(열 `geom`, 위도 33~39·경도 124~132 CHECK), 선 `geometry(MultiLineString,4326)`.

## 3. 공통 테이블

### 3-1. 별칭 `entity_name` (Q24 A)

```sql
CREATE TABLE entity_name (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity_id  text NOT NULL REFERENCES entity(id),
  name       text NOT NULL,
  kind       text NOT NULL,   -- alias|former|sub|internal|abbr|legal|source_raw|translation(0073)
  lang       text NOT NULL DEFAULT 'ko',   -- ko|en|hanja|ja|zh-Hans|zh-Hant(0073)
  FUZZY(valid_from), FUZZY(valid_to),
  source_id  text REFERENCES source(id),
  note       text,
  ord        integer NOT NULL DEFAULT 0,
  UNIQUE (entity_id, name, kind, lang)   -- 0074: 언어 포함(간체·번체가 같은 글자)
);
CREATE INDEX ON entity_name USING gin (name gin_trgm_ops);
```

- `internal`: RAFIS 내부 표기("S동탄") — 검색만, 화면에 별칭으로 안 보임. `source_raw`: 데이터셋 원문 이름.
- `translation`(외국어 표기, 0073 — 2026-12-01): 운영기관이 정한 일본어·중국어(간체·번체) 이름. 언어는 `ja`·`zh-Hans`·`zh-Hant` 만(CHECK `entity_name_translation_lang_chk` — 외국어 표기 ⇔ 이 세 언어). 영어·한자는 개체 칸(`name_en`·`name_hanja`)이다. 공개 역 페이지는 별칭과 따로 "외국어 표기"로 보인다. 역 접미사(驛·站·駅)는 빼고 저장한다.
- `sub`(부역명): 운영기관이 지정한 부역명("가능역(을지대병원)"의 "을지대병원"). 역 그룹에 둔다.
- 정거장(`ls-`)의 별칭도 여기에(노선별 표기 차이: "총신대입구(이수)").

### 3-2. 외부 코드 `external_ref` (Q21 A)

```sql
CREATE TABLE external_ref (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity_id  text NOT NULL REFERENCES entity(id),
  system     text NOT NULL REFERENCES ref_external_system(code),
  code       text NOT NULL,
  label      text,           -- 그 데이터셋의 원문 이름
  is_primary boolean NOT NULL DEFAULT false,
  source_id  text REFERENCES source(id),
  note       text,
  UNIQUE (system, code, entity_id)
);
CREATE TABLE ref_external_system (
  code text PRIMARY KEY, name_ko text NOT NULL, source_id text REFERENCES source(id),
  entity_type text,                      -- station | line_station | line | ... · NULL = 여러 종류의 개체(0090 — 위키 문서)
  multi_per_entity boolean NOT NULL DEFAULT true,
  multi_entity_per_code boolean NOT NULL DEFAULT false
);
```

- **위키 문서**(0090, 2026-12-03 결정 15): 체계 `kowiki`·`librewiki`·`namuwiki`, 코드 = 문서 제목. 철도 노선·운행 노선·역 그룹·계획·열차 등급·운영기관에 붙는다. 값의 근거가 아니라 대조·참고용 링크다(위키는 보조 출처 — C-2). 문서 하나가 여러 개체에 붙을 수 있다(KTX 운행 노선들 → "한국고속철도").
- **역번호의 다른 표기**(0090, 결정 12): 정거장의 `station_code` 는 도감 표기 하나를 유지하고, 다른 표기는 외부 코드로 둔다 — `stn_no_operator`(운영기관이 쓰는 표기가 다를 때: GTX-A X101, 인천 2호선 I201, 자기부상 M01, 부산 1호선 095, 신분당선 D11, 서울 2호선 지선 211-1), `stn_no_service`(선로를 같이 쓰는 다른 운행 노선의 번호: 안산선 초지의 수인·분당선 K254). 공식 자료로 확인한 것만 넣는다.
- 노선 문맥이 있는 코드(TAGO 역 id `tago_subway`, 표준데이터 행 `kric_std`)는 **정거장**에 붙인다. 노선 문맥이 없는 코드(RAFIS 역, 역키로정 역명)는 역에.

#### 3-2-1. 노선번호·노선코드·역번호·역코드 (0073, 2026-12-01 사용자 정의)

원천 자료의 열 이름("노선번호"·"역번호"·"역코드")은 뜻이 제각각이다(한국철도공사 노선정보의 "노선번호" 열 = I4101 노선코드, 표준데이터의 "역번호" 열 = 4자리 역사 코드, 다국어 목록의 "역코드" 열 = 역번호). 도감은 다음 네 가지로 나눈다.

| 용어         | 뜻                                                               | 예                   | 단위    | 저장                                                                                                     |
| ------------ | ---------------------------------------------------------------- | -------------------- | ------- | -------------------------------------------------------------------------------------------------------- |
| **노선번호** | 국토교통부 고시 사업용철도노선 번호(본선 세 자리·지선 다섯 자리) | 인천국제공항선 322   | 노선    | `external_ref` 역할 `line_no`(`molit_line_no`·`kr_line_no`)                                              |
| **노선코드** | 철도 공공데이터의 노선 식별 코드                                 | 인천국제공항선 I28A1 | 노선    | `external_ref` 역할 `line_code`(`kric_station_std_line`·`kric_metro_line_info`·`korail_metro_line_info`) |
| **역번호**   | 노선마다 붙는 역의 번호(같은 역 그룹도 노선별로 다름)            | 1호선 신도림 140     | 정거장  | 칸 `line_station.station_code`(외부 코드가 아님)                                                         |
| **역코드**   | 한국철도공사 전산의 역 코드                                      | 신도림 823           | 역 그룹 | `external_ref` 역할 `stn_code`(`korail_stn_cd`)                                                          |

- 역할은 `ref_external_system.code_role`(contracts `externalCodeRole`), 뷰 `v_entity_code(entity_id, code_role, code, system, is_primary)` 가 역할 있는 외부 코드만 모은다. 공개 노선 상세 `line_codes`·공개 역 상세 `stn_codes` 가 이 뷰를 쓴다(노선번호는 `line_no` — 고시 `molit_line_no`).
- 4자리 역사 코드(신도림 경부선 1007)는 위 넷 중 어느 것도 아니다 — 자료별 정거장 키(`kric_station_std`·`korail_metro_station`, 값 `1007@I4101`)로 둔다.
- 체계 이름(`name_ko`)은 "노선번호 — 사업용철도노선 고시(국토교통부)"처럼 역할을 앞에 쓴다(관리 앱 외부 코드 편집기에 그대로 보인다).
- 병합 금지 지시(`no_merge`)는 `ingest.match_rule`(08 문서).

### 3-3. 출처 연결 `record_source` (Q17 A)

```sql
CREATE TABLE record_source (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity_id  text NOT NULL REFERENCES entity(id),
  source_id  text NOT NULL REFERENCES source(id),
  field      text,     -- NULL = 레코드 전체 / 'color','name_en','opened','rail_class','is_wide_area','status','name_ko' …
  locator    text,     -- 쪽·표·조항
  note       text,
  ord        integer NOT NULL DEFAULT 0,
  UNIQUE (entity_id, source_id, field)
);
```

- 정거장은 노선의 출처를 따른다. 노선과 다른 출처가 필요할 때만 정거장 id 로 행을 둔다.

### 3-4. 첨부 `entity_attachment` (Q47 B → Q77 A)

근거 원문 발췌·관련 링크·이미지(위치도·조감도·노선도)·문서를 **모든 개체**에 붙인다.

```sql
CREATE TABLE entity_attachment (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity_id   text NOT NULL REFERENCES entity(id),
  kind        text NOT NULL,       -- quote(원문 발췌) | link | image | document
  title       text,                -- 화면 제목·설명
  quote       text,                -- kind quote 본문
  url         text,                -- kind link 또는 원문 위치
  document_id uuid REFERENCES document(id),   -- image·document·quote 의 원문(쪽·잘라 낸 그림은 파생 문서)
  page        integer,             -- 원문 쪽
  source_id   text REFERENCES source(id),
  is_public   boolean NOT NULL DEFAULT false, -- 공개 사이트 노출. document 가 publishable 이 아니면 true 불가(트리거)
  origin      text NOT NULL DEFAULT 'manual', -- manual | agent
  ord         integer NOT NULL DEFAULT 0,
  META,
  CHECK (kind <> 'quote' OR quote IS NOT NULL),
  CHECK (kind <> 'link' OR url IS NOT NULL),
  CHECK (kind NOT IN ('image','document') OR document_id IS NOT NULL)
);
CREATE INDEX ON entity_attachment (entity_id, ord);
```

- `record_source` 는 "이 값의 근거가 어느 출처인가"(필수·짧음), 첨부는 "화면에 보여 줄 근거 자료"(선택·풍부)다.
- 에이전트가 PDF 에서 잘라 낸 도표·사진 = 파생 문서(4-3절) + 첨부(origin agent). 승인 전에는 변경 묶음 근거(`change_evidence`)에만 있고, 승인 때 첨부로 옮겨진다.

### 3-5. ID 리다이렉트

```sql
CREATE TABLE id_redirect (old_id text PRIMARY KEY, new_id text NOT NULL REFERENCES entity(id), changed_at timestamptz NOT NULL DEFAULT now(), reason text);
```

## 4. 개체 테이블

### 4-1. 참조 테이블 (Q33 A)

```sql
CREATE TABLE ref_area (code text PRIMARY KEY, name_ko text NOT NULL, name_en text, ord integer NOT NULL);
  -- capital, southeast, daegyeong, chungcheong, honam, gangwon, jeju, national
CREATE TABLE ref_region (
  code text PRIMARY KEY,           -- 행정표준코드 2자리
  name_ko text NOT NULL UNIQUE, short_ko text NOT NULL, slug text NOT NULL UNIQUE,
  area_code text NOT NULL REFERENCES ref_area(code), ord integer NOT NULL
);
```

시·도 통합(0050, 2026-11-29): 「전남광주통합특별시 설치를 위한 특별법」(2026-07-01 시행)으로 전라남도(46)·광주광역시(29)를 지우고
전남광주통합특별시(12 = 행정안전부 법정동코드 1200000000, 슬러그 `jeonnam-gwangju`, 권역 honam)를 둔다. 개체의 region_code·line_region·plan_region 은 12 로 옮겼다.
옛 이름은 이관 별칭(`REGION_ALIASES`)과 주소 정규화에서 12 로 읽는다. 공개 사이트 옛 지역 주소(`/stations/region/gwangju|jeonnam/`)는 301 로 옮긴다.

### 4-2. 출처 `source` — 두 계층(0051, 2026-11-29)

출처는 두 계층이다.

- **상위 = 출처 계열 `source_group`**(id `sg-`): 발행 기관 또는 매체 묶음.
  - 예: 국토교통부 고시, 대도시권광역교통위원회 고시, 지방자치단체 발표, 한국철도공사, KRIC(레일포털), 언론 기사, 위키·공동 편집·개인 자료(위키백과·나무위키·리브레 위키·OSM·개인 블로그를 한 계열로).
  - 등급 `tier`(legal 법령·고시 > official 공식 기관 > press 언론·학술 > auxiliary 보조 — C-1 우선순위)·종류 `kind`·기본 라이선스를 가진다.
  - 기관 이름이 바뀌어도(건설교통부 → 국토해양부 → 국토교통부, 한국철도시설공단 → 국가철도공단) 계열은 계보 하나다. 당시 이름은 하위 출처 `publisher` 에 적는다.
  - 출처 연결(record_source)을 요구하지 않는다(entity_table.curated = false).
- **하위 = 출처 `source`**: 어떤 자료인지(제목·자료 종류 `type`·고시 번호·발행일·주소).
  - 환경영향평가·예비타당성조사는 계열이 아니라 자료 종류다(발행 기관 = 계열, 예: 서울특별시 → 지방자치단체 발표 + `type` eia).
  - 지방자치단체 계열(`kind` local_government)이면 `region_code`(시·도)를 적는다(V-S17). 계열이 없으면 V-S16.
  - 같은 문서가 여러 곳에 실리면(국토교통부 보도자료의 정책브리핑 게재본 등) 계열은 발행 주체, 실린 곳은 `url` 에만.

```sql
CREATE TABLE source_group (
  id text PRIMARY KEY REFERENCES entity(id),   -- sg-...
  name_ko text NOT NULL,                       -- 삭제 안 된 것 중 유일
  kind text NOT NULL,     -- central_government|local_government|legislature|public_agency|operator|research|media|academic|community|internal
  tier text NOT NULL,     -- legal|official|press|auxiliary
  issuer text,            -- 발행 기관 정식 이름(언론 기사·위키 같은 묶음이면 NULL)
  operator_id text REFERENCES operator(id),
  homepage text, default_license text, default_license_class text, default_attribution text,
  description text, ord integer NOT NULL DEFAULT 0,
  REC
);

CREATE TABLE source (
  id            text PRIMARY KEY REFERENCES entity(id),   -- src-...
  group_id      text REFERENCES source_group(id),          -- 상위 계층(0051)
  title         text NOT NULL,
  publisher     text NOT NULL,  -- 당시 발행처 이름(부서·언론사·관보 호수)
  type          text NOT NULL,  -- 자료 종류: dataset_file|dataset_api|notice|law|press_release|official_page|news|map_image|manual|wiki
                                --   |report|eia(환경영향평가)|feasibility(예비타당성조사)|minutes(회의록)|map_data(OSM 등)|blog (0051)
  region_code   text REFERENCES ref_region(code),          -- 지방자치단체 계열이면 시·도(0051)
  url           text,
  license       text NOT NULL,
  license_class text NOT NULL,  -- 원문 공개 판정용 (Q75): public_work(저작권법 제7조: 법령·고시·공고·관보) | kogl_1..kogl_4 | open(ODbL·CC 등) | restricted | unknown
  attribution   text,
  FUZZY(published), published_raw text,
  data_as_of    text,
  retrieved_at  date NOT NULL,
  refresh       text,           -- yearly|quarterly|monthly|on_event|once
  notice_number text,
  dataset_key   text,
  download      jsonb,
  note          text,
  REC
);
CREATE TABLE source_document (
  source_id text REFERENCES source(id),
  document_id uuid REFERENCES document(id),
  role text NOT NULL,              -- original|text_extract|snapshot|attachment
  PRIMARY KEY (source_id, document_id)
);
```

`source` 는 `record_source` 를 요구하지 않는다.

### 4-3. 원문 문서 `document` (Q39 A, Q75 A, Q76 A, Q77 A)

```sql
CREATE TABLE document (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_key  text NOT NULL UNIQUE,    -- 오브젝트 키
  filename     text NOT NULL,
  mime         text NOT NULL,
  size_bytes   bigint NOT NULL,
  sha256       text NOT NULL,
  origin_url   text,
  retrieved_at timestamptz,
  kind         text NOT NULL,           -- original | text_extract | snapshot | page_image | figure_crop | upload
  parent_document_id uuid REFERENCES document(id),  -- 파생 문서의 원본 (text_extract·page_image·figure_crop)
  page         integer,                 -- 파생: 원본 쪽
  bbox         numeric[4],              -- 파생 figure_crop: 쪽 안의 영역(0~1 비율 x0,y0,x1,y1)
  license_class text NOT NULL,          -- 출처에서 상속(다르면 개별 지정)
  publishable  boolean NOT NULL DEFAULT false,  -- 공개 다운로드·이미지 노출 허용 (아래 규칙)
  text_content text,
  text_tsv     tsvector,
  pages        integer,
  meta         jsonb NOT NULL DEFAULT '{}',     -- manifest(title, published, viewer_url …), 추출 방법·모델
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES app_user(id),
  deleted_at   timestamptz
);
CREATE INDEX ON document (sha256);
```

- **공개 규칙(Q75 A)**: `license_class` 가 `public_work`·`kogl_1~4`·`open` 이면 `publishable` 을 켤 수 있다(kogl_4 는 변경 금지·비상업 문구 표시, 잘라 낸 그림(`figure_crop`)은 변경에 해당하므로 kogl_3·4 원본에서 나온 것은 공개 불가). `restricted`·`unknown` 은 관리 앱에서만 열람하고 공개 사이트에는 원문 링크만.
- 노선도 이미지·첨부 이미지도 `document`(kind upload/original).

### 4-4. 운영기관 `operator` (Q32 A — 공개 페이지 없음)

```sql
CREATE TABLE operator (
  id        text PRIMARY KEY REFERENCES entity(id),  -- op-korail …
  name_ko, name_en, name_full,
  short_ko  text,
  kind      text NOT NULL,     -- national_corp|local_corp|private|government|other
  status    text NOT NULL,     -- active|merged|dissolved
  merged_into_id text REFERENCES operator(id),
  FUZZY(founded), FUZZY(ended),
  homepage  text,
  REC
);
```

### 4-5. 역 `station` (역 = 환승 그룹, Q70 A·Q71 A)

```sql
CREATE TABLE station (
  id              text PRIMARY KEY REFERENCES entity(id),   -- stn-… (공개 역 페이지)
  name_ko, name_en, name_hanja, name_full,                  -- 대표 이름(접미사 없이, 2-4절)
  kind            text NOT NULL DEFAULT 'station',          -- station|freight|operational
  region_code     text REFERENCES ref_region(code),         -- 시·도(대표점 기준, 2026-12-01 — 역 그룹에 유지)
  region_basis    text,            -- address|interpolated|manual
  rep_line_station_id text REFERENCES line_station(id),     -- 대표 정거장 수동 지정(0072, 비우면 규칙 — 4-6-1절, V-H24)
  grade           text, history_text text, intro_text text,   -- 철도역 정보 원문
  merge_into_id   text REFERENCES station(id),   -- 공사 중 분리 정거장(환승 미확정) → 개통 때 병합할 역 (Q73 A)
  -- 단독 상태: 정거장이 하나도 없는 역에서만 쓴다. 정거장이 있으면 NULL(V-H13)
  own_status      text,
  FUZZY(own_opened), FUZZY(own_closed),
  REC,
  CHECK (merge_into_id <> id)
);
-- 좌표·주소·OSM 대응(옛 geom·coord_*·address_*·station_osm_map)은 0072 에서 정거장으로 옮겼다(4-6-1절).
-- 역 그룹의 대표점·주소는 뷰 v_station_point(대표 정거장의 값)
CREATE INDEX ON station USING gin (name_ko gin_trgm_ops);
```

- **모든 역은 station 행을 가진다**(환승역이 아니어도, Q71 답변). 환승역이면 여러 정거장을 묶는다.
- **그룹 기준(Q72 A)**: 공식 환승역(운영기관 안내·노선도의 환승 표시). 이름이 달라도 하나의 역, 노선별 표기는 정거장 이름·별칭으로 보존. 이름이 같아도 떨어진 역(신촌(2호선)·신촌(경의선))은 별개 역.
- 역의 **상태·개통일·폐지일은 뷰**(`v_station_status`): 정거장이 있으면 하나라도 operating → operating, 개통 = 가장 이른 노선별 개통, 폐지 = 모두 closed 일 때 가장 늦은 폐지. 없으면 `own_*`.
- 기존 `line_ids`·`line_classes`·`service_kinds`·`areas`·상속 review·`transfer_group` 은 저장하지 않는다(6절).

### 4-6. 정거장 `line_station` (Q70 A·Q71 A·Q22 A)

```sql
CREATE TABLE line_station (
  id              text PRIMARY KEY REFERENCES entity(id),   -- ls-…(내부 id)
  line_id         text NOT NULL REFERENCES line(id),
  station_id      text NOT NULL REFERENCES station(id),
  seq             integer NOT NULL,
  branch          text,
  branch_from_id  text REFERENCES line_station(id),   -- 지선이 갈라져 나오는 정거장(지선 행만, 정거장 4-19-1절, 0042)
  km              numeric(7,2),
  station_code    text,                      -- 이 노선의 역번호(K409, D011, 133) — 역코드(한국철도공사 전산, 역 그룹 external_ref stn_code)와 다름(3-2-1절)
  order_confirmed boolean NOT NULL DEFAULT true,
  gap_confirmed_prev_id text,                -- V-S04 거리 확인: 확인할 때의 앞 정거장 id(앞 역이 바뀌면 효력 없음, 0030)
  name_ko         text,                      -- 역 대표 이름과 다를 때만(노선별 표기)
  name_en         text,
  operator_id     text REFERENCES operator(id),   -- 이 노선 구간 운영기관(노선 운영기관과 다를 때 필수 아님 → NULL 이면 노선 운영기관)
  -- 한국철도공사 정거장 등급(직제상 지위, 직제규정 시행세칙 — 0032, 2026-11-27). station.kind(시설 기능)와 별개.
  -- 운영기관(v_line_station_operator)이 한국철도공사인 정거장만(V-H18)
  korail_class    text,            -- korailStationClass 코드
  korail_mgmt_grade smallint,      -- 관리역 1~3급(korail_class = management 일 때만)
  managed_by_id   text REFERENCES line_station(id),   -- 이 정거장을 관할하는 관리역(정거장, 예: 경인선 부천)
  status          text NOT NULL,             -- 이 노선에서의 상태(연장 공사 구간 표현 = Q22 A)
  FUZZY(opened), FUZZY(closed),              -- 이 노선에서의 영업 개시·종료
  -- 위치·주소(0072, 4-6-1절 — 2026-12-01 역 그룹에서 옮김)
  geom            geography(Point,4326),     -- 이 정거장(노선 건물·승강장)의 좌표, 출처 field='geom'
  coord_source    text,                      -- official|manual|derived (osm·구글 금지, C-5)
  coord_basis     text,                      -- parcel|district|township|existing_station(derived 일 때만)
  coord_query     text,
  coord_same_as_id text REFERENCES line_station(id),   -- 같은 시설을 쓰는 같은 역 그룹 정거장의 좌표·주소를 빌림(V-H23)
  coord_note      text,
  address_road    text,                      -- 도로명주소(노선별 역사 건물)
  address_jibun   text,                      -- 지번주소
  note            text,
  META,
  UNIQUE (line_id, seq) DEFERRABLE INITIALLY DEFERRED,
  CHECK ((geom IS NULL) = (coord_source IS NULL)),
  CHECK (coord_basis IS NULL OR coord_source = 'derived'),
  CHECK (coord_same_as_id IS NULL OR geom IS NULL),     -- 빌리면 자기 좌표 없음
  CHECK (coord_same_as_id <> id)
);
CREATE INDEX ON line_station (station_id);
CREATE INDEX ON line_station USING gist (geom);
-- 정거장 OSM 대응(0072 — 옛 station_osm_map 을 옮김, 계약 line_station.osm_map)
CREATE TABLE line_station_osm_map (
  line_station_id text PRIMARY KEY REFERENCES line_station(id) ON DELETE CASCADE ON UPDATE CASCADE,
  feature_refs text[] NOT NULL DEFAULT '{}',   -- 지정 'n123'·'w45'·'r6'
  names        text[] NOT NULL DEFAULT '{}',   -- 자동 대응에 더 쓸 이름
  exclude_refs text[] NOT NULL DEFAULT '{}',
  radius_m     int,                            -- 비우면 정확 좌표 300 · 근사 좌표 3000
  auto         boolean NOT NULL DEFAULT true,
  note         text, META
);
```

- 공개 URL 은 없고 역 페이지의 "노선별" 절·철도 노선 페이지의 정거장 순서에 보인다.
- 별칭·외부 코드·출처·첨부는 `ls-` id 로 공통 테이블에.

### 4-6-1. 정거장 위치·주소·OSM 대응 (2026-12-01 사용자 결정, 0072)

**역 그룹은 논리 계층, 정거장은 물리 계층이다.** 한 역 그룹의 정거장들은 노선마다 건물·승강장이 달라 좌표·주소가 다를 수 있고(서울역 1호선·4호선·공항철도), 여러 정거장이 같은 시설을 함께 쓰기도 한다(경부선·경의선 서울역). 그래서 좌표·주소·OSM 대응은 정거장에 두고 역 그룹은 계산한다. 스키마(역 그룹·정거장 두 단계)는 그대로다.

- **정거장 좌표**: `geom` + `coord_source`·`coord_basis`·`coord_query`·`coord_note`(규칙은 옛 역 그룹 좌표와 같음 — 공식·수기·추정, 추정만 근거). 출처는 정거장 `sources` 의 field `geom`.
- **같은 시설 빌리기**: `coord_same_as_id` = 같은 역 그룹의 다른 정거장(V-H23 — 그 정거장은 자기 좌표가 있고 빌리지 않음, 연쇄 없음). 빌린 정거장은 자기 좌표를 두지 않고 대상의 좌표·주소를 쓴다(대상을 고치면 함께 바뀜). 다른 역 그룹의 좌표를 쓰려면 값을 복사하고 `derived` + `existing_station` 으로 적는다(메모에 대상).
- **정거장 주소**: `address_road`·`address_jibun`(노선별 역사 건물 주소). 빌린 정거장은 비우면 대상의 주소.
- **정거장 위치 뷰** `v_line_station_point(line_station_id, station_id, line_id, geom, coord_source, coord_basis, borrowed_from_id, address_road, address_jibun)` — 자기 값, 없으면 빌린 정거장의 값.
- **역 그룹 대표점** `v_station_point(station_id, line_station_id, geom, coord_source, coord_basis, approximate, address_road, address_jibun)` — 대표 정거장의 위치. 대표 정거장 = `station.rep_line_station_id`(V-H24 — 그 역 그룹의 정거장, 위치가 있을 때) 또는 규칙: 위치 있는 정거장 중 ① 상태(운영 > 휴업 > 공사 > 계획 > 폐지·폐기) ② 여객 정거장(조차장·신호장·신호소 등급이 아님) ③ 자기 좌표(빌리지 않음) ④ 노선 법적 분류(고속철도 > 일반철도 > 도시철도) ⑤ 정거장 id. 목록·권역·역 그룹 거리 비교(V-S09 등)·멀리서 보는 지도·공개 역 좌표는 이 점을 쓴다. 시·도(`region_code`)는 역 그룹에 유지한다(대표점 기준).
- **OSM 대응**: `line_station_osm_map`(옛 `station_osm_map` 과 같은 칸). 결과 `osm.v_line_station_feature(line_station_id, station_id, osm_type, osm_id, ref, source, kind, name, distance_m, geom)` — 지정(`map_ref`) ∪ 자동(아래) − 제외. 역 그룹 대응 `osm.v_station_feature` 는 정거장 대응을 모은 것(같은 객체는 한 번). 같은 OSM 객체를 여러 정거장이 가리켜도 된다(같은 시설).
  - 자동 대응 근거(강한 것부터): `route_stop`(그 노선 OSM relation 의 정차 구성원 — role stop·platform·stop_entry_only 등, 이름이 맞고 반경 안) · `line_stop`(그 노선에 배정된 OSM 선로에서 50m 안의 정차 위치·승강장, 이름이 맞음) · `stop_area`(이름이 맞는 역 묶음 relation 과 그 구성원) · `auto_name`(역 종류 객체, 이름·반경 — 옛 규칙). 반경은 `radius_m`, 없으면 정확 좌표 300m·근사 3000m(옛 역 그룹 500m — 정거장 단위라 좁힘).
- **이관(0072, 구조 이관 — 사실 변경 아님, 0050 주소 나누기와 같은 기계적 옮김)**: 역 그룹 좌표·좌표 출처·근거·메모·주소와 그 필드 출처(`record_source` field geom·address_road·address_jibun)를 **대표 정거장**(위 규칙, 정거장 위치가 아직 없으므로 ③ 제외)으로, 같은 역 그룹의 나머지 정거장은 대표 정거장을 빌림(`coord_same_as_id`). 다른 역 그룹 좌표를 빌리던 역 그룹(옛 `station.coord_same_as_id`)은 값을 복사해 `derived` + `existing_station`. `station_osm_map` → 대표 정거장의 `line_station_osm_map`. 삭제된 역 그룹·정거장도 같은 규칙(되살릴 때 위치 유지). 정거장이 하나도 없는(삭제된 정거장 포함) 역 그룹에 좌표·주소가 있으면 이관을 멈춘다 — 2026-12-01 기준 없음(SB08 화서동은 정거장 목록 교체로 지운 정거장으로 옮긴다). 품질 `X-stop-coord-borrowed`(빌린 좌표 — 정거장별 건물 좌표 미확인)가 노선별 공식 좌표로 보강할 목록이다.

### 4-7. 철도 노선 `line`

```sql
CREATE TABLE line (
  id                 text PRIMARY KEY REFERENCES entity(id),
  name_ko, name_en, name_hanja, name_full,
  category           text NOT NULL,   -- high_speed|conventional|metro|light_rail|tram|monorail|maglev
  rail_class         text NOT NULL,   -- high_speed|conventional|urban (법적 분류)
  is_wide_area       boolean,
  wide_area_note     text,
  passenger_service  boolean NOT NULL DEFAULT true,
  line_role          text,            -- depot_line|connecting_line|wye
  status             text NOT NULL,
  owner              text,
  start_station_id   text REFERENCES station(id),
  end_station_id     text REFERENCES station(id),
  length_km          numeric(7,2) CHECK (length_km >= 0),
  FUZZY(opened), FUZZY(closed),
  track text, electrification text, gauge_mm integer, design_speed_kmh integer,
  color              text CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  description        text,
  parent_line_id     text REFERENCES line(id),  -- 기존 공사 구간 노선 → 합칠 노선 (Q22 A, 점진 통합)
  branch_of_id       text REFERENCES line(id),  -- 지선의 본선 수동 지정(노선번호 본선이 없을 때만 — 북영주·금장삼각선 → 중앙선, Q153 B, 0037)
  REC
);
CREATE TABLE line_region   (line_id text REFERENCES line(id), region_code text REFERENCES ref_region(code), PRIMARY KEY (line_id, region_code));
CREATE TABLE line_operator (line_id text REFERENCES line(id), operator_id text REFERENCES operator(id), role text NOT NULL DEFAULT 'operator', ord int NOT NULL DEFAULT 0, note text, PRIMARY KEY (line_id, operator_id, role));
CREATE TABLE line_osm_map (
  line_id text PRIMARY KEY REFERENCES line(id),
  relation_ids bigint[] NOT NULL DEFAULT '{}',
  way_names text[] NOT NULL DEFAULT '{}',
  bbox numeric[4],
  priority integer NOT NULL DEFAULT 0,
  include_construction boolean NOT NULL DEFAULT true,   -- 공사 중 way 포함(미래 지도)
  way_ids bigint[] NOT NULL DEFAULT '{}',                -- 개별 지정 way(relation·이름으로 잡히지 않는 짧은 구간, 0020)
  share_with text[] NOT NULL DEFAULT '{}',              -- 공용 구간: 이 노선 후보 way 를 여기 적힌 노선이 먼저 차지해도 함께 배정(0019)
  connect_terminals boolean NOT NULL DEFAULT false,    -- OSM 선형이 끝 역 앞에서 끊겼을 때 본선 첫·끝 역(자체 좌표)까지 직선으로 잇는다(표시만, 5 m~2 km, 0025)
  note text
);
```

### 4-7-1. 노선 선형·계획 연결 재설계 LG (2026-11-30 결정 LG-1~9 — 0063~0066 구현, 운영 이관 전)

> 이 절은 LG 작업(11 문서 8-2절)이 끝나면 4-7·4-11 절 본문에 녹이고 지운다. 그때까지 4-11 절의 `plan_geometry`·`plan_osm_map`·`plan_station`·`v_plan_shape` 설명이 **현재** 동작이다.

**원칙.** "어디로 지나는가"는 철도 노선의 사실이다. 계획 사업은 "어느 노선을 언제·어떻게 만들거나 고치는가"만 말하고 지도 정보(자체 선형·OSM 대응)를 갖지 않는다. 계획 ↔ 노선은 다대다(`plan_line`)다.

- **계획이 만드는 노선**(`role new`·`extends`): 신설 노선, 연장 구간 노선(`parent_line_id` = 연장 대상, LG-3), 단계 사업의 단계별 노선. 착공 전에는 이 노선들이 **계획안**이다(LG-6 — 필드 없이 착공 전 상태로 안다). 신설·연장 계획은 선형이 없어도 노선을 가진다(LG-4).
- **계획이 영향을 주는 노선**(`role upgrades`·`shares`·`replaces`): 기존 노선. 선형은 그 노선 것이고 계획은 구간(시작·끝 정거장, 0052)만 가리킨다. 역 하나만 짓거나 고치는 사업(scope `station`)은 그 정거장을 시작·끝으로 하는 `upgrades` 연결로 나타낸다(임시 가정 — review notes).
- **여러 안**은 구조가 막지 않는 예외다(LG). 안마다 노선 하나, 안끼리 역 그룹을 공유하고 정거장은 노선마다 둔다. 공개 사이트에는 대표안만 나간다.

```sql
-- 노선 자체 선형(plan_geometry 를 옮긴다 — 같은 열)
CREATE TABLE line_geometry (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  line_id     text NOT NULL REFERENCES line(id),
  kind        text NOT NULL,       -- schematic(경유역, LG-7) | traced(도면 추출) | official(공식 좌표)
  via_station_ids text[],          -- schematic: 경유 역 그룹 순서(정거장 순서와 별개 — 정차하지 않는 경유점 가능)
  geom        geometry(MultiLineString,4326),
  accuracy_m  integer, method_note text,
  source_id   text NOT NULL REFERENCES source(id),
  note        text,
  META,
  CHECK (kind <> 'schematic' OR via_station_ids IS NOT NULL)
);
ALTER TABLE line
  ADD COLUMN alternative_name     text,   -- 안 이름(선택, LG-6): 'A안'·'예타 대안 2'. 있을 때만 "OO선 · A안"
  ADD COLUMN geometry_source      text,   -- 선형 출처 수동 지정(선택, LG-9): osm|osm_construction|official|traced|osm_proposed|schematic
  ADD COLUMN geometry_source_note text;   -- 수동 지정 근거(geometry_source 가 있으면 필수)
-- line.status: 착공 이후 값만 저장(under_construction|operating|suspended|closed). 착공 전 노선은 NULL — v_line_status 가 계산(LG-2)
-- line.category·rail_class: 착공 전 노선은 모르면 NULL(0065 — CHECK status IS NULL OR 둘 다 있음)
ALTER TABLE line_osm_map
  ADD COLUMN exclude_way_ids bigint[] NOT NULL DEFAULT '{}',  -- 뺄 way(plan_osm_map 에서 옮김)
  ADD COLUMN auto boolean NOT NULL DEFAULT true;              -- 착공 전 노선: 노선 이름 ↔ OSM 계획 선로 이름 자동 대응(LG-5)
ALTER TABLE plan_line
  ADD COLUMN is_representative boolean NOT NULL DEFAULT true, -- 대표안(LG-1) — 계획이 만드는 노선(new·extends)에만 뜻이 있음
  ADD COLUMN representative_source_id text REFERENCES source(id),
  ADD COLUMN representative_note text,   -- 대표가 아닌 안이 있는 계획: 대표 쪽에 출처 또는 메모 필수
  ADD COLUMN FUZZY(dropped),             -- 안 탈락(사실, LG-2): 날짜·출처
  ADD COLUMN dropped_source_id text REFERENCES source(id);
-- 폐지: plan_geometry → line_geometry, plan_osm_map → line_osm_map, plan_station → line_station(LG-8).
--   0066 부터 계약·적용기 밖(이관 도구 입력으로만 남음) → 운영 이관 적용 뒤 0068 에서 지움(2026-11-30, 옛 계산 뷰 포함)
```

**파생 뷰(저장하지 않음).**

- `v_line_status(line_id, status, basis)`: 저장된 `line.status` 가 있으면 그것(`basis = stored`). NULL(착공 전)이면 계획에서 계산 — 이 노선을 만드는(new·extends) 연결 중 탈락하지 않았고 계획 현재 단계가 `abandoned` 가 아닌 것이 하나라도 있으면 `planned`, 없으면 `abandoned`(`basis = plan`). 역 그룹 상태(`v_station_status`)·목록·공개 사이트·품질 규칙은 `line.status` 대신 이 뷰를 쓴다.
- `v_line_shape(line_id, source, quality, odbl, geom)`: 노선 하나의 표시 선형. 후보 = OSM 완공(운영·휴업·폐선 노선 — `osm.v_line_geometry` 공사 아님) · OSM 공사(개통 전 노선 — 그 노선 OSM 선형 전부, 시운전처럼 OSM 이 완공으로 그린 구간 포함) · official · traced · OSM 계획 선로(`osm.v_line_proposed_way`) · schematic(경유역 보간). **기본 우선순위**(LG-9): OSM 완공 > OSM 공사 > official > traced > OSM 계획 > schematic. `geometry_source` 가 있으면 그 후보(있을 때만 — 없으면 기본 순서로 내려가고 품질 규칙이 알림). OSM 공사가 고른 후보이면 자체 선형(official 우선, 없으면 traced) 중 그 노선 OSM 선형과 그 노선을 만드는 계획의 기존 노선 구간에서 300m 밖 부분(500m 이상 조각)을 더한다(0055 를 노선 단위로 — 물리화 `mv_line_own_gap`, `refresh_derived`). TS 구현 `lineStatus`·`pickLineShape`(calc.ts)와 교차 시험.
- `v_plan_shape(plan_id, quality, odbl, geom)`(0064 `v_plan_shape_lg` → 0066 에서 이름 교체, 옛 뷰는 `v_plan_shape_legacy` 로 이관 비교에만 남기고 0068 에서 지움): 계획의 대표·미탈락 노선들의 `v_line_shape` 합 + 공사 단계 개량 계획의 대상 노선 OSM 공사 선형(0049 유지) + 영향 노선 구간(0052 `v_plan_line_section`). 품질 = 대표 노선 중 가장 낮은 품질(schematic < osm_proposed < traced < official < osm_construction < osm), 만드는 노선 선형이 없으면 구간만(`osm_existing`). 계획이 선형을 저장하지 않으므로 0057·`v_line_plan_shape`·`v_plan_shape_base`·`v_plan_own_gap` 류 예외는 없어진다.
- `v_plan_station(plan_id, station_id, role)`: 계획이 만드는 대표·미탈락 노선의 정거장 → 역 그룹. role = 역 그룹 상태가 착공 전이면 `new`, 아니면 `existing`(LG-8). `plan_station` 표를 대신한다.
- 현재 지도: OSM 공사 선형이 없는 공사 중 노선은 `v_line_shape`(옛 `v_line_plan_shape` 대신, 0066). 시점별 지도(`map_at_lines`, 0066): 계획 P 를 적용할 때 P 의 대표·미탈락 만드는 노선 중 개통 전 노선을 `v_line_shape` 로 노선 단위로 그린다(`plan:<계획>` / `plan:<계획>:<노선>` 이름 규칙 그대로 — 연장(extends) 구간 노선은 합칠 노선의 이름·색). 그런 노선이 없으면 `v_plan_shape` 하나, 있으면 기존 노선 구간(`:<노선>`)·공사 단계 개량 대상 공사 선형(`:upgrade`)을 더한다. 자체 선형의 OSM 밖 부분(옛 `:own`)은 노선 선형에 들어 있다. 반영되지 않은 공사 중 노선은 `line:<노선>:construction` = `v_line_shape`.
- **0085(2026-12-03) — 시점별 지도의 선은 철도 노선**(`design/map-line-unification.md`): `map_at_lines` 는 계획 선(`plan:<계획>`)을 만들지 않고 운영 중 노선 + 공사 선형 + `map_at_line_links` 가 고른 미개통 노선(구간 지정 연결은 구간별, 그 밖은 개통 목표가 가장 이른 계획, 단계 없는 노선은 목표 미정 칸의 가는 점선)을 `line:<노선>[:<계획>|:construction]` 로 낸다. `plan_id` = 선 모양·색을 준 계획. 노선의 계획 목록·요약은 `v_line_plan_summary`. `map_at_stations` 는 실린 미개통 노선의 정거장을 더한다. 위·아래 항목의 "계획 선" 서술은 0085 전의 이력이다.
- `v_public_line(line_id, status, is_segment)`(0066, LG.8): 공개 사이트가 내보내는 노선 — 상태 = `v_line_status`, 착공 전 노선은 대표·미탈락 만드는 연결이 있는 것만(대표가 아닌 안·탈락한 안은 관리 앱에만). `is_segment` = 개통 전 연장·개량 구간 노선(합칠 노선 있음): 공개 노선 목록·권역·홈 집계에서 빼고 합칠 노선 상세의 하위 노선(`child_lines`)·관련 계획으로 보인다. 공개 계획의 노선 목록도 신설·연장은 대표·미탈락 안만.
- 목록·품질 요약 물리화(0066): `mv_line_shape_quality(line_id, quality, manual, odbl)` · `mv_plan_shape_quality`(새 `v_plan_shape`). 옛 `mv_line_plan_shape_quality`·`v_line_plan_shape` 는 지웠다. 연표(`v_event_derived`)·개통 목표(`v_unopened_target`)·시점별 지도 역(`map_at_stations`)은 `plan_station` 대신 `v_plan_station`, 노선 개통 목표는 `v_line_status`.
- `osm.v_line_proposed_way(line_id, way_id, source, geom)`(0064): 개통 전 노선(착공 전 + 공사 중 — OSM 이 공사 시작 뒤에도 계획 선로로 두는 경우)의 OSM 계획 선로(`osm.is_proposed_way`) — 지정(`relation_ids` 구성 way `map_relation` · `way_names` `map_name` · `way_ids` `map_way`) ∪ 자동(`auto`, 노선 이름 `osm.norm_name` = 선로 이름 `auto_name`), `exclude_way_ids` 로 뺀다. 안끼리 같은 계획 선로를 가질 수 있다(공유). `osm.v_line_way`(완공·공사 선로 배정)는 계획 선로를 받지 않는 채로 두고(섞으면 `v_line_geometry` 가 계획 선로를 완공으로 센다) `exclude_way_ids` 만 반영한다. 운영·휴업 노선은 계획 선로를 받지 않는다.

**검증(추가, 0063 구현).** Hard: V-H21 착공 전(`status` NULL) 노선은 만드는 연결(new·extends)이 하나 이상 / `geometry_source` 가 있으면 `geometry_source_note` 필수(CHECK) / V-H22 대표가 아닌 안이 있는 계획은 대표 연결에 근거(출처 또는 메모) / 탈락 연결은 탈락 출처 필수(CHECK). Soft: 지정한 `geometry_source` 후보가 없음 / 착공 전 노선의 정거장 역 그룹이 다른 안과만 공유되고 대표안에 없음(검토용).

**이관(LG.4, 한 변경 묶음씩 미리 보기 → 승인).** ① 만드는 노선이 없는 신설·연장 계획에 계획안 노선을 만든다(연장 = 연장 구간 노선 + `parent_line_id`, 지금 운영 노선에 붙은 개통 전 `extends` 28건은 그 구간 노선으로 연결을 옮긴다). 개통 전 개량 계획에는 **개량 구간 노선**을 만든다(`parent_line_id` = 개량 대상 노선, 계획은 개량 대상 `upgrades` + 구간 노선 `new`) — 자체 선형·신설 정거장이 없어도 만든다(2026-11-30 사용자 결정: 개량은 일부 기존선 + 일부 신설 선로라 결국 별도 노선이 필요). 착공 단계 구간 노선은 본 노선에 공사 단계 계획이 그 하나뿐일 때 본 노선의 OSM 공사 선로를 옮겨 받는다. ② `plan_geometry` → 그 계획의 만드는 노선 `line_geometry`(만드는 노선이 둘 이상이면 수동 목록). ③ `plan_osm_map` → `line_osm_map`. ④ `plan_station role new` → 만드는 노선 정거장(없으면 계획 상태 정거장을 만든다). ⑤ 착공 전 노선의 `status` → NULL. 이관 전후로 공개 미래 지도·계획 선형 스냅숏을 비교한다.

### 4-8. 열차 등급 `train_class`

```sql
CREATE TABLE train_class (
  id text PRIMARY KEY REFERENCES entity(id),
  name_ko, name_en, name_hanja, name_full,
  tier text, status text NOT NULL DEFAULT 'active',   -- tier: 공식 근거가 없으면 비움(미확인, 0079 — 누리로)
  successor_id text REFERENCES train_class(id),
  max_speed_kmh integer,
  FUZZY(started), FUZZY(ended),
  description text,
  REC
);
```

### 4-9. 운행 노선 `service`

```sql
CREATE TABLE service (
  id text PRIMARY KEY REFERENCES entity(id),
  name_ko, name_en, name_hanja, name_full,
  kind text NOT NULL,             -- high_speed|intercity|wide_area|metro|tourist
  train_class_id text REFERENCES train_class(id),
  status text NOT NULL, color text,
  FUZZY(opened), FUZZY(first_opened), FUZZY(closed),   -- opened = 운행 개시(지금 이름·형태), first_opened = 최초 구간 개통(0090 — 다를 때만)
  successor_id text REFERENCES service(id),
  description text,
  REC
);
CREATE TABLE service_line (
  service_id text REFERENCES service(id), line_id text REFERENCES line(id),
  seq integer NOT NULL,
  PRIMARY KEY (service_id, line_id), UNIQUE (service_id, seq) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE stop_pattern (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  service_id text NOT NULL REFERENCES service(id),
  code text NOT NULL, name_ko text NOT NULL, name_en text,
  type text NOT NULL,             -- local|express|rapid|limited|through
  is_loop boolean NOT NULL DEFAULT false,   -- 순환(0006): 정거장 목록은 시작과 같은 역 그룹의 정거장으로 끝난다(V-H05c)
  direction text,                 -- 순환 방향 up|down|inner|outer|unknown (코드값 direction — 열차 운행과 같은 값, 0006)
  seq integer NOT NULL, note text,
  UNIQUE (service_id, code)
);
CREATE TABLE stop_pattern_stop (           -- 정차역 = 정거장 (Q72 A)
  pattern_id      bigint REFERENCES stop_pattern(id) ON DELETE CASCADE,
  seq             integer NOT NULL,
  line_station_id text NOT NULL REFERENCES line_station(id),
  PRIMARY KEY (pattern_id, seq)
);
```

- 정차 패턴 역 ≥ 2. 정차 패턴이 없으면 소속 노선 모든 역 정차로 가정하는 규칙은 뷰에서 유지.
- **재설계(0075, 2026-12-01 ST-1~ST-27 — `design/service-timetable-redesign.md`)**: 간선 운행 노선은 KTX / 일반열차 × 노선축(코레일 시간표 시트 단위 — "KTX 경부선", "경부선"), 등급은 열차 운행의 속성(`train_class_id` 는 도시·광역 운행 노선의 대표 등급만). 정차 패턴은 열차 자료가 없는 운행 노선(관광열차·계획)에만 남긴다(ST-12). 기존 등급 × 노선축·수서발 운행 노선의 병합은 데이터 작업(미실시).
  - `service.up_line_station_id` 상행 방면 정거장(ST-26 — 이 운행 노선의 "상행"이 향하는 끝, 1호선 = 연천). 비면 자료의 방향.
  - `service_source_route(service_id, dataset_key, source_code, label, note, ord)` 운행 노선 대응표(ST-15) — 자료의 노선코드·시트·호선 → 후보 운행 노선. 같은 `(dataset_key, source_code)` 에 후보가 여럿일 수 있다(0076 — 코레일 운행정보 I4101 = 1호선 + 대경선 열차): 수집기가 정차 정거장이 운행 노선의 철도 노선 위에 있는 쪽을 고른다. 계약 `service.source_routes`.
  - `service_route_label(service_id, direction, origin_station_id, dest_station_id, run_type, path_key, name_ko, name_en, ord, note)` 운행구간 이름 보정(ST-2·ST-16 — "종점행 + 유형", 기점만 다르면 "(용산발)"). 키는 계산 운행구간 `v_service_route` 와 같다. 계약 `service.route_labels`.
  - `stop_pattern.type` 에 `through`(직통) — 운행유형과 같은 목록.
- **순환 정차 패턴(0006, 2026-12-04)**: 기점 = 종점인 패턴(서해·장항선 순환, 서울 2호선 내선·외선). `is_loop` + `direction`. 계약은 순환이면 정거장 3개 이상을 요구하고(superRefine), 검증 V-H05c 가 끝 정거장이 시작과 같은 역 그룹인지 DB 에서 본다(서해선 홍성 → … → 장항선 홍성처럼 철도 노선이 달라도 된다). 관리 앱 정차 패턴 표에서는 순환 패턴을 읽기 전용으로 보인다(정거장 순서가 철도 노선 순서와 달라서).

### 4-10. 상위 계획 `plan_program`

```sql
CREATE TABLE plan_program (
  id text PRIMARY KEY REFERENCES entity(id),      -- pp-national-rail-4
  kind text NOT NULL,   -- territorial|national_rail|metro_network|wide_area_transport|wide_area_improvement|transfer_center|other
  name_ko, name_en, name_full,
  short text NOT NULL, round integer CHECK (round >= 1),
  region_code text REFERENCES ref_region(code),
  period_from integer, period_to integer,
  issuer text, legal_basis text,
  status text NOT NULL,  -- current|superseded|draft
  parent_id text REFERENCES plan_program(id),
  summary text, document_note text,
  ord integer NOT NULL,
  REC
);
CREATE TABLE plan_program_notice (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program_id text NOT NULL REFERENCES plan_program(id),
  kind text NOT NULL, title text NOT NULL, number text,
  FUZZY(date) NOT NULL, note text,
  source_id text NOT NULL REFERENCES source(id), seq integer NOT NULL
);
CREATE TABLE plan_program_point  (program_id text REFERENCES plan_program(id), seq int, text text NOT NULL, PRIMARY KEY (program_id, seq));
CREATE TABLE plan_program_figure (program_id text REFERENCES plan_program(id), seq int, label text NOT NULL, value text NOT NULL, source_id text REFERENCES source(id), PRIMARY KEY (program_id, seq));
-- 0011: 추진방향(원문 번호 no 가 키 — 계약 plan_program.directions[], 번호 순). 세부추진방향은 두지 않는다(2026-12-04 사용자 결정)
CREATE TABLE plan_program_direction (program_id text REFERENCES plan_program(id) ON DELETE CASCADE, no int CHECK (no >= 1), name text NOT NULL,
  task_name text /* 과제별 사업계획의 절 제목(원문 — 추진방향 이름과 다를 때) */, locator text, note text, PRIMARY KEY (program_id, no));
```

### 4-10-1. 반영 항목·계보 PL (0009, 2026-12-04 결정 L1~L6 — `docs/design/plan-lineage-redesign.md`)

> `plan_ref`(계획 사업의 하위 행)를 **반영 항목 개체 `plan_item`** 으로 바꿨다. 아래 4-11절의 `plan_ref` 표는 이제 같은 열의 **읽기 전용 호환 뷰**다(항목 ⨝ 사업 연결, 삭제된 항목 제외, `seq` = 사업마다 상위 계획 순·문서 순). `plan.refs` 필드는 없어졌다.

- **원칙**: 반영 항목 = 상위 계획 문서에 실린 사업 한 줄(문서 값만 — 사업명·구간·내용·구분·연장·사업비·쪽). 계획 사업 = 절차(예타·기본계획·실시계획·착공·개통)를 따로 받는 추진 단위(L1 — 복선화 ≠ 전철화, 단계 사업은 단계마다). 단선 ↔ 복선 같은 변경은 사업 내용의 이력(L3a). 항목 ↔ 사업은 다대다(L2), 모든 항목은 사업을 하나 이상 가리킨다(L5). 사업이 통합되면 옛 사업은 끝나고 새 사업을 만든다(L2).
- **계보 간선**: 앞 회차 항목 → 뒤 회차 항목, 분할·통합은 회차 사이에서만(L3). 근거는 상위 계획 문서 자체(L4 — 간선에 출처 없음). 같은 사업을 가리키는 항목 사이(이월·이름 변경·회차 건너뜀)는 **저장하지 않고 계산**한다 — 저장 간선 = 서로 다른 사업 사이의 분할·통합.

```sql
CREATE TABLE plan_item (            -- 개체(entity_table curated = false: 자기 출처 열 source_id)
  id text PRIMARY KEY REFERENCES entity(id),       -- pi-…
  program_id text NOT NULL REFERENCES plan_program(id),
  edition, title(문서의 사업명), line_name(원문 노선명 — 0011, 원문 "-" 이면 비움), section, content,
  class text NOT NULL,      -- 문서 표기 new 신규|carried 이월(원문 "*" — 앞 회차 기포함, 0011)|continued 기시행|review 추가검토 — 계보 구분은 뷰(L6)
  category(구분 고속·일반·광역·도시), timing(소분류 — 원문 소제목, 예 3차 "계획중 사업"),
  direction_no int,         -- 0011: → plan_program_direction(program_id, no) (외래 키 DEFERRABLE INITIALLY DEFERRED). 추가검토는 비움
  length_km, cost_100m_krw,
  source_id text NOT NULL REFERENCES source(id), locator, ord(문서 순서), note,
  REC
);
CREATE TABLE plan_item_plan (item_id → plan_item ON DELETE CASCADE, plan_id → plan, part text, ord, PRIMARY KEY (item_id, plan_id));
CREATE TABLE plan_item_link (from_item_id → plan_item, to_item_id → plan_item, note, PRIMARY KEY (from_item_id, to_item_id), CHECK (from <> to));
```

- 계약 `plan_item`: `plans[] {plan_id, part}`, `predecessors[] {from_item_id, note}`(뒤 항목이 앞 항목을 가리킨다).
- 0011(2026-12-04, `docs/design/plan-program-page.md`): **분류는 원문 기준으로 저장**한다 — 이월 = 원문 "*"(앞 회차 신규사업에 기포함)만. 추가검토에서 올라온 사업은 신규(공식). 계보(앞 회차와의 연결)는 우리 시스템 안의 표현이라 분류를 바꾸지 않는다. 3차 "계획중 사업"은 신규 + 소분류 "계획중 사업". 옛 `task_group`(과제 이름 글자)은 추진방향으로 옮기고 없앴다(호환 뷰 `plan_ref.task_group` = 추진방향의 과제 이름, 없으면 이름; `plan_ref` 에 `line_name`·`direction_no`·`direction_name` 열 추가). 잔여 사업비·진행사항(기시행 표)은 그 시점의 자료라 두지 않는다.
- 검증: V-PL04(0011) 항목의 추진방향 번호는 그 상위 계획의 추진방향에 있어야 함(추진방향을 지울 때도) · 계약: 추가검토는 추진방향 없음 · V-PL01 항목은 살아 있는 사업을 하나 이상 · V-PL02 간선은 같은 `kind`·`round` 있는 상위 계획의 앞 회차 → 뒤 회차만(한쪽 방향 — 사이클 불가) · V-PL03 같은 사업을 가리키는 두 항목 사이 간선 금지 · V-H04b 항목을 지우거나 끊어 노선 단위 사업에 항목이 남지 않으면 거부.
- 사업 삭제(적용기): 그 사업만 가리키는 항목은 함께 휴지통으로(`delete_reason = '사업 삭제(<id>)'`), 사업 복구 때 함께 되살린다. 다른 사업도 가리키는 항목의 연결은 삭제를 막는다(V-H12).
- 뷰: `v_plan_item_node`(살아 있는 항목·사업·회차) · `v_plan_item_edge`(저장 `stored` ∪ 계산 `same_plan` — 사업의 회차 r 항목 → 그 사업이 다음으로 나오는 회차의 항목) · `v_plan_item_lineage`(항목별 `first|carried|reappeared|split_from|merged_from|succeeded_from`, 앞 항목 id·회차) · `v_plan_lineage`(사업 → 사업, split·merge·succession) · `v_plan_end`(분할·통합으로 끝난 사업: 그 종류의 마지막 항목 회차에서 다른 사업으로 가는 저장 간선이 있고 뒤 회차 자기 항목이 없음).
- 이관(0009): `plan_ref` 행마다 항목 1 + 연결 1(삭제된 사업의 행은 삭제된 항목). `plan_relation` 의 `succeeded_by`·`part_of` 9건 → 회차가 맞는 8건은 간선, 1건(용산~청량리 2복선 → GTX-B, 앞 사업 항목이 뒤 사업보다 늦음)은 `related` + 메모. `plan_relation.relation` 은 `same_corridor|related` 만 남는다.

- 상위 계획 정리(2026-12-04): 회차 있는 계획에 묶이지 않는 사업은 `pp-standalone`(kind other, "개별 추진 사업(상위 계획 없음)") 한 곳에 반영 항목으로 둔다 — 기본계획마다 상위 계획을 만들지 않는다. 하위 사업이 실리지 않는 계획(국토종합계획 등)은 상위 계획으로 두지 않는다(kind `territorial` 코드값은 남김, 쓰는 상위 계획 없음).

### 4-11. 계획 사업 `plan`

> **0013(2026-12-04, `docs/design/plan-stage-procedure.md`)**: 단계 코드 — 구상 · 상위계획 반영(계산) / 민간제안 · 사전타당성조사 · 예비타당성조사 / 적격성조사 · 전략환경영향평가 · 기본계획 / 제3자 제안공고 · 협상대상자 지정 · 실시협약 체결 · 기본설계 · 실시설계(착수) · 환경영향평가 · **실시계획 승인**(`implementation_approved`) · 착공·시공(첫 공구 착공일) · 시운전 · 개통(진행도 0~14, 같은 자리는 같은 번호 — `PLAN_STAGE_PROGRESS`). 현재 단계 = 진행도가 가장 높은 도달 이력의 단계(같으면 나중 것), 철회 = 그보다 앞선 도달 단계, 이력 종류 `not_passed`(미확보 — 조사 단계만, 진행도에 넣지 않음) + `bc`·`ahp`. `plan.delivery`(public 재정 철도 · urban 도시철도 · ppp 민간투자 · mixed) — 방식별 진행 띠 `STAGE_TRACK`·이름 `stageLabel`(도시철도: 도시철도기본계획 승인·사업계획 승인). `v_plan_stage`: 이력이 없거나 구상뿐이고 현재 반영 항목에 추가검토가 아닌 것이 있으면 상위계획 반영(계산). 최초 추진 근거 `v_plan_origin`(반영 항목 가운데 상위 계획 고시가 가장 이른 것 — 계획명·고시 번호·고시일·문서의 대상 구간). 손으로 넣은 상위계획 반영 이력은 정리 대상(다음 마이그레이션에서 기록 코드에서 뺀다).
>
> ```sql
> CREATE TABLE plan_metric (id bigint IDENTITY PK, plan_id → plan ON DELETE CASCADE, kind text CHECK (kind IN ('total_cost','progress','period_start','period_end')),
>   value numeric(14,2) NOT NULL /* 억 원·%·연 */, FUZZY(as_of) NOT NULL, raw text /* 원문 표기 */, source_id → source NOT NULL, locator, note);
> ```

> LG 재설계(4-7-1절, 2026-11-30 결정) 뒤에는 계획이 지도 정보를 갖지 않는다 — 아래 `plan_station`·`plan_geometry`(와 4-19 `plan_osm_map`)는 폐지 예정, `plan_line` 에 대표·탈락 열이 붙는다.

```sql
CREATE TABLE plan (
  id text PRIMARY KEY REFERENCES entity(id),
  name_ko, name_en, name_full,
  scope           text NOT NULL DEFAULT 'line',   -- line 노선 | station 역(신설역 추가·역사 개량·이전) | facility 기타 시설 (Q79 A)
  FUZZY(opened),                  -- 실제 개통
  operator_text   text,
  description     text,
  is_national     boolean NOT NULL DEFAULT false,
  stage_override  text,           -- 현재 단계 수동 지정(예외용) (Q28 A)
  color           text CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),   -- 공식 노선색이 있을 때만(출처 field='color') (Q91 A)
  REC
);
CREATE VIEW plan_ref (             -- (0009 부터 읽기 전용 호환 뷰 — 4-10-1절) 상위 계획 반영 내역
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id text NOT NULL REFERENCES plan(id), program_id text NOT NULL REFERENCES plan_program(id),
  edition text, timing text,
  class text NOT NULL,   -- new|carried|continued|review
  category text,         -- high_speed|conventional|wide_area|urban
  section text, content text,
  length_km numeric(8,2), cost_100m_krw numeric(12,1), task_group text /* 0011: 추진방향 과제 이름(계산) */,
  source_id text NOT NULL REFERENCES source(id), locator text,
  seq integer NOT NULL,
  title text, part text, line_name text, direction_no int, direction_name text   -- 0011 끝에 추가
);
CREATE TABLE plan_stage_event (    -- 단계 이력(과거·현재 사실)
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id text NOT NULL REFERENCES plan(id),
  stage text NOT NULL,
  kind  text NOT NULL DEFAULT 'reached',   -- reached | withdrawn(철회·보류) | dormant(후속 계획 미반영) (Q29 A)
  FUZZY(date) NOT NULL,
  note text,
  source_id text NOT NULL REFERENCES source(id),
  origin text NOT NULL DEFAULT 'manual'    -- manual|gazette_auto|agent
);
CREATE TABLE plan_milestone (      -- 기대 일정(앞으로의 예정) (Q88·Q94 A)
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id   text NOT NULL REFERENCES plan(id),
  stage     text NOT NULL,          -- 예정 단계: basic_plan, construction, opened …
  FUZZY(expected) NOT NULL,         -- 예정 시기
  basis     text NOT NULL,          -- official(고시·공식 계획) | press(언론 보도) | estimate(운영자 추정 — Q94 A 로 사용하지 않음, 예약 값)
  FUZZY(as_of),                     -- 이 예정이 발표·확인된 시점(같은 단계의 예정이 여러 번 바뀌면 최신이 유효)
  source_id text REFERENCES source(id),   -- basis official·press 는 필수(CHECK)
  note      text,
  CHECK (basis <> 'estimate' AND source_id IS NOT NULL)   -- Q94 A: 추정 금지, 출처 필수
);
CREATE TABLE plan_line (           -- 계획 ↔ 노선 + 역할 (Q90 A)
  plan_id text REFERENCES plan(id), line_id text REFERENCES line(id),
  role text NOT NULL DEFAULT 'new',  -- new(신설 노선이 됨) | extends(기존 노선 연장) | upgrades(개량) | shares(선로 공용 — 고치지 않고 함께 씀, 0029) | replaces(개통 시 대체되어 사라지는 철도 노선·구간)
  from_line_station_id text REFERENCES line_station(id),   -- 구간(선택): replaces·extends 의 구간, upgrades·shares 의 기존 노선 구간(0052 — 시작·끝 함께, V-H20)
  to_line_station_id   text REFERENCES line_station(id),
  note text,
  PRIMARY KEY (plan_id, line_id, role)
);
CREATE TABLE plan_station (        -- 계획 ↔ 역 + 역할 (Q72 A: 역(그룹)을 가리킴, Q90 A)
  plan_id text REFERENCES plan(id), station_id text REFERENCES station(id),
  role text NOT NULL DEFAULT 'new',  -- new(신설) | existing(기존 역, 환승 생김) | closes(폐역 예정) | subject(scope station 사업의 대상 역)
  PRIMARY KEY (plan_id, station_id)
);
CREATE TABLE plan_region (plan_id text REFERENCES plan(id), region_code text REFERENCES ref_region(code), PRIMARY KEY (plan_id, region_code));
CREATE TABLE plan_relation (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id text NOT NULL REFERENCES plan(id), target_plan_id text NOT NULL REFERENCES plan(id),
  relation text NOT NULL,   -- same_corridor|related (0009: succeeded_by·part_of 는 반영 항목 계보 간선으로)
  note text, source_id text NOT NULL REFERENCES source(id),
  CHECK (plan_id <> target_plan_id), UNIQUE (plan_id, target_plan_id, relation)
);
CREATE TABLE plan_geometry (       -- 계획 노선 선형 (Q89 A)
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id     text NOT NULL REFERENCES plan(id),
  kind        text NOT NULL,       -- schematic(경유역) | traced(공식 도면 추출) | official(공식 좌표)
  via_station_ids text[],          -- schematic: 경유역(역 id) 순서
  geom        geometry(MultiLineString,4326),  -- traced·official 원본 / schematic 은 경유역을 잇는 곡선 보간 결과(캐시, 표시용)
  accuracy_m  integer, method_note text,
  source_id   text NOT NULL REFERENCES source(id),
  note        text,
  META,
  CHECK (kind <> 'schematic' OR via_station_ids IS NOT NULL)
);
CREATE TABLE plan_watch_keyword (plan_id text REFERENCES plan(id), keyword text, PRIMARY KEY (plan_id, keyword));
```

- 기존 `target_open` 은 `plan_milestone(stage=opened)` 로 옮긴다. 개통 목표 = 유효한(가장 최근 `as_of`) opened 예정(뷰 `v_plan_target_open`).
- 선형 우선순위(뷰 `v_plan_shape`): `plan_line(role new/extends)` 노선의 OSM 공사 선형 > traced/official > OSM 계획 선형(`osm_proposed`, 0056 — `osm.v_plan_proposed_way`, ODbL) > schematic. **운영·휴업 중 노선의 연장(`extends`) 계획은 계획이 공사 단계일 때만 그 노선의 OSM 공사 선형을 쓴다**(0057 — 운영 노선에는 다른 사업의 공사 선로가 붙어 있을 수 있다: 경부고속선의 평택~오송 2복선 공사 선로가 기본계획 단계 수색~광명 계획에 그려졌다. 미래 지도 노선 단위 그리기도 같은 규칙). 아직 개통 전인 신설(`new`) 노선은 OSM 이 완공 선로로 그린 것도 쓰고(시운전 중 등, 0048), 공사 단계인 개량(`upgrades`) 계획은 그 노선의 OSM 공사 선로를 쓴다(복선화·고속화 공사 구간, 0049). schematic 은 지도에서 "개략"(가는 점선 + 범례 "선형 미확정")으로만 그린다.
- **기존 노선 구간**(0052, 2026-11-29 사용자 지시 — 충청권 광역철도 1단계처럼 기존 선로를 그대로 쓰는 사업): `plan_line role upgrades/shares` 에 시작·끝 정거장(`from/to_line_station_id`)을 적으면 함수 `line_section_geom(line, from, to)` 이 그 노선의 OSM 선형(`mv_map_line`)을 두 정거장 사이에서 잘라 뷰 `v_plan_line_section`(계획·노선별 구간 선형·기준 정거장 수 `anchors`·직선으로 이은 틈 `gaps`·`length_km`)을 만든다. 자르기: 구간 안 정거장(양 끝 + 운영·휴업이고 근사 좌표가 아닌 정거장)을 기준점으로, 이웃한 두 기준점에서 500m 안을 지나는 OSM 선형 조각 중 가장 가까운 것을 잘라 잇는다(없으면 직선 + gaps). OSM 좌표는 저장하지 않고 뷰에서만 계산한다(C-5, ODbL). `v_plan_shape` = 기본 선형(`v_plan_shape_base` — 위 우선순위) + 구간: 기본 선형이 없거나, 신설·연장 노선이 없는 계획의 개략 선형뿐이면 구간만(품질 `osm_existing` "기존 노선 구간" — 충청권 광역철도 1단계), 그 밖이면 둘을 합치고 기본 선형 품질을 쓴다(GTX-C = 신설 노선 OSM 공사 선형 + 공용 구간, CTX = 신설 구간 개략 선형 + 경부선 조치원~서울 공용 구간 → 품질 schematic, 0054). 공사 중 노선의 계획 선형(`v_line_plan_shape`)은 기본 선형만 쓴다.
- **OSM 공사 선형 ∪ 자체 선형**(0055, 2026-11-29 사용자 결정 B — GTX-C 는 OSM 공사 선형 10km 뿐이라 자체 traced 95km 의 대심도 구간이 빠졌다): OSM 공사 선형이 있는 계획은 자체 선형(official·traced, 개략 제외) 중 OSM 공사 선형·기존 노선 구간에서 300m 밖인 부분(500m 이상 조각)을 기본 선형에 더한다(물리화 뷰 `mv_plan_own_gap` — 계산이 무거워 `refresh_derived` 가 `mv_map_line` 뒤에 갱신, 그래서 계획 선형을 고친 뒤 합친 모양은 다음 파생 뷰 갱신부터; 같은 내용 뷰 `v_plan_own_gap`). 품질은 그대로 `osm_construction`. 미래 지도에서 노선 단위로 그린 계획(GTX-C)은 그 부분을 `plan:<계획>:own`(품질 traced/official, ODbL 아님)으로 따로 그린다. 보조 뷰: `v_plan_osm_construction`(계획의 OSM 공사 선형), `v_plan_own_geometry`(계획 자체 선형 하나).
- scope `station`·`facility` 사업은 상위 계획 반영이 없어도 된다(V-H04 완화).

### 4-12. 연표 이벤트 `event` (Q27 A)

```sql
CREATE TABLE event (
  id text PRIMARY KEY REFERENCES entity(id),
  type text NOT NULL,  -- opened|closed|suspended|resumed|renamed|transfer_opened|service_started|service_ended|stage_changed|plan_listed|other
  FUZZY(date) NOT NULL, title text NOT NULL, note text,
  origin text NOT NULL,  -- manual|chronology|agent
  REC
);
CREATE TABLE event_target (event_id text REFERENCES event(id), entity_id text REFERENCES entity(id), role text NOT NULL DEFAULT 'subject', PRIMARY KEY (event_id, entity_id));
CREATE TABLE event_area (event_id text REFERENCES event(id), area_code text REFERENCES ref_area(code), PRIMARY KEY (event_id, area_code));
```

- 대상은 역(그룹)·철도 노선·운행 노선·계획(Q72 A). 개체 필드에서 나오는 이벤트(정거장의 개통 포함)는 `v_event_all` 뷰가 같은 결정적 id 로 만든다.

### 4-13. 열차번호대 `train_number_range`

```sql
CREATE TABLE train_number_range (
  id text PRIMARY KEY REFERENCES entity(id),
  operator_id text NOT NULL REFERENCES operator(id),
  code_prefix text,
  range_from integer NOT NULL, range_to integer NOT NULL CHECK (range_to >= range_from),
  "group" text NOT NULL, train_class_id text REFERENCES train_class(id),
  route_text text, parity_rule text,
  FUZZY(valid_from), FUZZY(valid_to),
  note text,
  REC
);
CREATE TABLE train_number_range_service (range_id text REFERENCES train_number_range(id), service_id text REFERENCES service(id), PRIMARY KEY (range_id, service_id));
CREATE TABLE train_number_range_line    (range_id text REFERENCES train_number_range(id), line_id text REFERENCES line(id), PRIMARY KEY (range_id, line_id));
```

- **열차 메모·관계(0075, ST-9·ST-14)**: 열차는 개체가 아니라 **운영기관 + 열차번호 키**다. 출처 있는 사실만 운영기관 하위 표에: `operator_train_note(operator_id, train_no, kind note|first_run|last_run, FUZZY(date), text, source_id NOT NULL, ord)` · `operator_train_relation(operator_id, train_no, related_train_no, kind coupled 중련|split 분할|merge 병결, FUZZY(valid_from), FUZZY(valid_to), source_id NOT NULL, note, ord)`. 계약 `operator.train_notes`·`operator.train_relations`. 같은 시각 열차 쌍은 품질 후보(`v_trip_coupling_candidate`)로만 보이고 자동으로 관계를 만들지 않는다(C-1).

### 4-14. 차량번호대 `rolling_stock_range`

```sql
CREATE TABLE rolling_stock_range (
  id text PRIMARY KEY REFERENCES entity(id),
  operator_id text NOT NULL REFERENCES operator(id),
  series text NOT NULL, number_prefix text,
  number_from integer NOT NULL, number_to integer NOT NULL, digits integer NOT NULL,
  "group" text NOT NULL, model text, train_class_id text REFERENCES train_class(id),
  number_rule text, status text NOT NULL,
  FUZZY(introduced), FUZZY(retired), owner_note text,
  formation_label text, formation_from text, formation_to text, formation_count integer,
  formation_cars integer, formation_code_prefix text, formation_note text,
  note text,
  REC
);
CREATE TABLE rolling_stock_range_service (range_id text REFERENCES rolling_stock_range(id), service_id text REFERENCES service(id), PRIMARY KEY (range_id, service_id));
CREATE TABLE rolling_stock_range_line    (range_id text REFERENCES rolling_stock_range(id), line_id text REFERENCES line(id), PRIMARY KEY (range_id, line_id));
```

- `rolling_stock_range.model_id`(0075) → 차량 형식. 옛 `model` 문자열은 원문으로 남긴다.

### 4-14-1. 차량 형식 `rolling_stock_model` (id `rsm-`, 0075 — ST-8)

시간표의 "편성"(KTX·KTX-산천·KTX-청룡·KTX-이음)처럼 열차 운행이 가리키는 차량 형식. **열차 등급과 다르다**(C-3 — KTX 등급 열차가 KTX-산천 차량으로 다닌다).

```sql
CREATE TABLE rolling_stock_model (
  id text PRIMARY KEY REFERENCES entity(id),
  name_ko, name_en, name_full,
  operator_id text REFERENCES operator(id), train_class_id text REFERENCES train_class(id),  -- 주 등급(참고)
  status text NOT NULL DEFAULT 'active',   -- trainClassStatus(active|retired)
  FUZZY(introduced), max_speed_kmh integer, description text,
  REC
);
```

### 4-15. 환승센터 `transfer_center` (id `xc-`)

```sql
CREATE TABLE transfer_center (
  id text PRIMARY KEY REFERENCES entity(id),
  name_ko, name_en, name_full,
  kind text NOT NULL, region_code text REFERENCES ref_region(code), area_code text REFERENCES ref_area(code),
  status text NOT NULL, FUZZY(status_as_of), status_source_id text NOT NULL REFERENCES source(id),
  description text,
  REC
);
CREATE TABLE transfer_center_plan_ref (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  center_id text NOT NULL REFERENCES transfer_center(id), program_id text NOT NULL REFERENCES plan_program(id),
  class text NOT NULL, name_raw text NOT NULL,
  cost_100m_krw numeric(12,1), rail_now text, rail_future text, page text, note text,
  source_id text NOT NULL REFERENCES source(id), seq integer NOT NULL
);
CREATE TABLE transfer_center_status_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  center_id text NOT NULL REFERENCES transfer_center(id),
  status text NOT NULL, FUZZY(date) NOT NULL, note text, source_id text NOT NULL REFERENCES source(id)
);
CREATE TABLE transfer_center_station (center_id text REFERENCES transfer_center(id), station_id text REFERENCES station(id), PRIMARY KEY (center_id, station_id));
CREATE TABLE transfer_center_plan    (center_id text REFERENCES transfer_center(id), plan_id text REFERENCES plan(id), PRIMARY KEY (center_id, plan_id));
```

### 4-16. 공개 노선도 `route_map`

```sql
CREATE TABLE route_map (
  id text PRIMARY KEY REFERENCES entity(id),
  title_ko text NOT NULL, title_en text, publisher text NOT NULL, region text,
  mode text NOT NULL,             -- embed|link
  document_id uuid REFERENCES document(id),
  url text NOT NULL, license text NOT NULL, attribution text NOT NULL, as_of text,
  width integer, height integer,
  REC,
  CHECK (mode <> 'embed' OR document_id IS NOT NULL)
);
```

노선도에 붙는 근거 텍스트·링크·이미지는 `entity_attachment`.

### 4-17. 계획 시간표 (Q30 A) — 제거됨(0084, 2026-12-03)

역별 시간표 표 `timetable_set`·`timetable_entry` 와 요약 뷰 `v_timetable_summary` 는 **없앴다**. 열차 단위 시간표(4-17-1)가 역별 시각표를 계산해 내므로(ST-3) 2026-12-02 에 데이터를 비웠고, 0084 에서 표·뷰와 그것을 쓰던 수집기(`tago-timetable` · `kric-train-ops`), 품질 규칙 V-S14, 관리 앱의 "옛 세트 대조"를 함께 지웠다. 옛 정의는 `packages/db/sql/0010_timetable.sql` 에 남아 있다(마이그레이션 이력).

**기계적 데이터 쓰기 경로(Q98 A)** — "모든 쓰기는 도메인 적용기"의 명시적 예외. 열차 단위 시간표(4-17-1 — `timetable_edition`·`train_trip`·`train_trip_stop`)와 이관 때의 id 리다이렉트(`id_redirect`, 상위 계획 `pp-`·환승센터 `xc-` — 관리 앱의 ID 변경·역 병합 리다이렉트는 적용기가 쓴다), `osm` 스키마, 외부 기준 자료 `ext` 스키마(4-19-2, 2026-12-03 EXT-2)는 개체가 아닌 기계적 데이터라 적용기·변경 묶음을 거치지 않고 수집기 writer 가 SQL 한 트랜잭션으로 쓰며, 수집 실행 `ingest.run` 으로 감사한다(08 문서 3-1-1절).

### 4-17-1. 열차 단위 시간표 (0075, 2026-12-01 ST-3·ST-6·ST-17~ST-27)

열차 하나하나의 정차 시각을 **판** 단위로 저장하고 역 시간표·운행구간은 뷰로 계산한다. 옛 역별 시간표(`timetable_set/entry`)는 대조 기준으로 쓴 뒤 0084 에서 지웠다(ST-21). 모두 기계적 데이터 쓰기 경로(Q98 A — 수집기 writer, `ingest.run` 으로 감사). **2026-12-01 기준 데이터 없음**(운행정보 반영 보류).

```sql
CREATE TABLE timetable_edition (           -- 시간표 판: 자료 하나 = 판(ST-6·ST-19·ST-27)
  id text PRIMARY KEY,                     -- tte-<기관>-<범위>-<시작일>
  operator_id text NOT NULL REFERENCES operator(id),
  scope text NOT NULL,                     -- korail_ktx|korail_intercity|korail_metro|korail_itx_cheongchun|korail_tourist|seoul_metro …
  valid_from date NOT NULL, valid_basis text NOT NULL,   -- revision 개정일 | data_as_of 데이터 기준일("기준일 기준")
  valid_to date,                           -- 다음 판 시작 전날(수집기), NULL = 열린 판
  data_as_of date, title text NOT NULL, source_id text NOT NULL REFERENCES source(id),
  import_run_id bigint REFERENCES ingest.run(id), note text,
  UNIQUE (operator_id, scope, valid_from)
);
CREATE TABLE train_trip (                  -- 열차 운행 = 한 판 안의 열차 하나(같은 번호가 요일마다 다르면 운행 둘)
  id bigint PRIMARY KEY, edition_id text NOT NULL REFERENCES timetable_edition(id) ON DELETE CASCADE,
  operator_id text NOT NULL,               -- 열차번호의 주인(운영하는 기관)
  train_no text NOT NULL,                  -- 열차번호(101·K7501) — 차량·편성번호 아님(C-3)
  service_id text REFERENCES service(id),  -- 주 운행 노선(대응표로 배정, ST-15·ST-23)
  via_service_ids text[] NOT NULL DEFAULT '{}',   -- 경유 운행 노선(여러 노선축 시트에 실린 열차)
  train_class_id text, rolling_stock_model_id text,   -- 등급 · 차량 형식(원문 "편성")
  run_type text NOT NULL,                  -- runType local|express|rapid|limited|through
  direction text,                          -- 자료 방향(운행 노선 기준 방향은 v_train_trip)
  days smallint NOT NULL,                  -- 운행일 비트 월=1 … 일=64, 공휴일=128(0077)
  special_days text[] NOT NULL DEFAULT '{}',        -- festival(명절)
  days_raw text NOT NULL, origin_raw text, dest_raw text, note text, source_ref text,
  UNIQUE (edition_id, operator_id, train_no, days_raw)
);
CREATE TABLE train_trip_stop (             -- 서는 정거장만(시간표 표의 00:00:00 = 정차하지 않음, ST-18)
  trip_id bigint REFERENCES train_trip(id) ON DELETE CASCADE, seq integer,
  line_station_id text REFERENCES line_station(id),   -- 해석 못 하면 NULL + raw_name(품질)
  raw_name text NOT NULL, arr_sec integer, dep_sec integer,   -- 0시 기준 초(자정 넘으면 86400+), 화면은 분(ST-17)
  stops boolean NOT NULL DEFAULT true,     -- false = 자료가 통과를 밝힐 때만
  PRIMARY KEY (trip_id, seq)
);
```

- **운행일**(0077 — ST-35 고침): 요일 비트 + **공휴일 비트(128)**. 공휴일 *날짜*는 알 필요가 없어 달력을 두지 않는다(0075 의 `holiday` 표는 0076 에서 없앰, `holiday_rule` 열은 0077 에서 없앰). 시간표 구분은 `codes.dayType`: 평일(weekday) = `days & 31` · 토요일(saturday) = `days & 32` · 휴일(holiday, 일요일/공휴일) = `days & 192`. 예: 평일 31 · 토요일 32 · 일요일/공휴일 192 · 휴일 224 · 토요일+공휴일 160 · 매일 255. 함수 `trips_for_day_type(weekday|saturday|holiday)` = 현재 판의 그 구분 열차, `trips_on(date)` = 그 날짜 요일 비트만(공휴일 판정 없음). `special_days`(명절)는 원문 표시 속성.
- **원천 우선순위**(ST-24·ST-46, 0080): 같은 열차를 두 자료가 주면(서울교통공사 시각표·코레일 운행정보의 직통 열차) **자료 기준일이 늦은 판만 공개**한다 — 구체화 뷰 `mv_trip_superseded(trip_id)`(같은 운영기관·열차번호, 운행일 겹침, 유효 기간이 겹치는 다른 판의 기준일 `coalesce(data_as_of, valid_from)` 이 더 늦음 — `refresh_trip_path()` 가 함께 갱신) — 0082 부터는 **같은 운행 노선**을 다루는 더 늦은 판이 있으면 앞선 판의 그 운행 노선 운행도 모두 밀려난다(열차번호 표기·개정 차이로 남던 중복 제거)와 뷰 `v_trip_current(trip_id, edition_id)`(오늘 유효한 판의 밀려나지 않은 운행). 공개 읽기·`v_service_route`·`trips_for_day_type` 은 `v_trip_current` 를 쓴다. 역 단위만 있는 기관(대구·광주)은 열차 단위 자료가 생길 때까지 담지 않는다(ST-25). 표준데이터 운행정보는 완전한 기관 판만(ST-43 — 옛 역별 시간표 대조 90%, 대조할 옛 시간표가 없으면 자체 기준 ST-45).
- **원천 우선순위 재보완**(0083, 2026-12-02): ① 같은 발행 기관(판 `operator_id`)의 판끼리는 기준일이 늦은 판에 같은 운행 노선이 있으면 앞선 판의 그 운행 노선 운행을 모두 밀어낸다(코레일 운행정보 2026-05-31 ← 코레일 노선별 시간표 2026-09-01; 늦은 판에 없는 경강선·일산선은 남는다). ② 같은 열차(운영기관·열차번호·운행일 겹침)가 여러 판에 있으면 발행 기관이 같으면 늦은 쪽, **다르면 정차 기록이 더 많은 쪽**(같으면 늦은 쪽). 0082 의 "기관과 관계없이 운행 노선 단위로 밀어내기"는 없앴다. 물리화 뷰 정의는 (운영기관, 열차번호) 등호 조인으로 쓴다(EXISTS 로 쓰면 몇 분이 걸려 운영 DB 를 잠근다).
- **운행 경로**(ST-31, 0078 — 구체화 뷰 `mv_trip_path(trip_id, path_key, line_ids, change_from_station_ids, change_to_station_ids)`, 시간표 writer 가 `refresh_trip_path()`): **정차역이 속한 노선의 순서**. 노선이 바뀌는 자리는 (앞 노선의 마지막 정차 역 그룹 ~ 뒤 노선의 첫 정차 역 그룹) — 분기점 위치는 계산하지 않는다(노선이 이어지는 곳은 분기점이고 역이 있어야 하는 것이 아니다, 2026-12-01 사용자 지적으로 0076 의 "두 노선 정거장이 함께 있는 역 그룹" 규칙을 버림). 경로 키 = `노선>노선…`(0081 — 노선 순서만. 바뀌는 자리의 정차역은 키에 넣지 않는다: 넣으면 같은 경로가 정차역 차이만으로 쪼개진다). 서지 않고 통과만 하는 노선(연결선 등)은 나타나지 않는다.
- **열차별 정차 요약**(0088, 품질 검토 F-2): 구체화 뷰 `mv_trip_ends(trip_id, first_ls, last_ls, first_sec, last_sec, stop_count, stop_ls_ids)` — `v_train_trip` 이 조회 때마다 `train_trip_stop` 전체를 집계하던 것을 뺐다. `refresh_trip_path()` 가 정차 요약 → 경로 → 밀려난 열차 순으로 갱신하고 `ANALYZE` 한다. 열차 시간표를 writer 밖에서 고치면 `refresh_trip_path()` 를 불러야 `v_train_trip` 에 반영된다.
- **운행구간**(`v_service_route`, 0076): 현재 판 열차를 (운행 노선, 운행 노선 방향, 기점·종점 역 그룹, 운행유형, 경로 키)로 묶는다. 같은 운행 노선·방향·기점·종점·유형에서 열차가 가장 많은 경로가 **기본 경로**(`is_major_path`). 이름 재료: `dest_name`·`origin_name`·`origin_qualify`(경로와 무관하게 같은 운행 노선·방향·종점·유형에 기점이 둘 이상 → "(기점발)", 0081) · `via_name`/`via_kind`(기본 경로가 아니면 기본 경로에 없는 첫 정차역 `station`, 없으면 첫 노선 `line` — "수원 경유"·"충북선 경유", ST-32). 이름 문자열은 화면이 "종점행 + 운행유형 라벨"로 만든다(라벨은 contracts). 수기 이름 `service_route_label` 은 경로 키가 같은 것, 없으면 경로 키가 빈 이름을 기본 경로에.
- **운행 노선 병합 `merge_service`**(적용기 op, 0076 — ST-28·ST-30): A 의 노선(B 에 없는 것만 끝에)·출처·번호대 연결·대응표·운행구간 이름·열차 운행(주·경유)·역별 시간표 세트·연표 대상·후속 운행 노선·외부 코드·첨부를 B 로, A 의 정차 패턴은 버리고 이름은 옮기지 않는다. **리다이렉트 없음**(옛 주소 404, id 는 등록부에 예약). 되돌릴 수 없음.

### 4-18. 용어 `glossary_term` (Q34 B → Q86 A: 처음부터 DB 가 원천)

```sql
CREATE TABLE glossary_term (
  id text PRIMARY KEY REFERENCES entity(id),
  term_ko text NOT NULL, term_en text,
  section text NOT NULL,
  definition text NOT NULL, basis text, example text, caution text,   -- 마크다운
  ord integer NOT NULL,
  REC
);
```

`docs/TERMINOLOGY.md` 는 이관 때 한 번 읽어 적재하고, 이후에는 DB 에서 생성한 **읽기 전용 사본**이다.

### 4-19. 시설 `facility` (0035, 2026-11-27 사용자 지시)

역 그룹과 별개인 철도 시설(id `fac-`). `kind` = depot 차량기지 · test_track 시험 선로(0037). 신호장·신호소·조차장은 2026-11-27 역 그룹에서 시설로 옮겼다가(0038) 2026-11-28 정거장으로 되돌렸다(0044·0045 — 4-19-1절. 옛 값은 소프트 삭제된 시설에만).

```sql
CREATE TABLE facility (
  id text PRIMARY KEY REFERENCES entity(id), NAMES,
  kind text NOT NULL DEFAULT 'depot',                 -- facilityKind
  functions text[] NOT NULL DEFAULT '{}',             -- facilityFunction: 주박·검수·경정비·중정비·시설 보수
  operator_id text REFERENCES operator(id),
  status text NOT NULL DEFAULT 'operating', FUZZY(opened), FUZZY(closed),
  region_code, address_road, address_jibun, geom geography(Point,4326), coord_source, coord_basis, coord_query, coord_note,  -- 역 그룹과 같은 좌표 규칙
  description text, REC
);
CREATE TABLE facility_line (facility_id text REFERENCES facility(id), line_id text REFERENCES line(id),
  role text NOT NULL DEFAULT 'serves',   -- serves 담당 노선(차량을 맡는 노선) / connects 붙은 선로(기지선 등)
  note text, ord int, PRIMARY KEY (facility_id, line_id, role));
```

#### 4-19-1. 정거장 순서 (0042·0044·0045, 2026-11-28 사용자 지시)

"노선역"을 **정거장**이라 부른다(식별자 `line_station`·`ls-` 는 그대로). 정거장 = 역(여객역)·화물역·신호장·신호소·조차장 — 신호장·신호소·조차장도 시설이 아니라 정거장이다(0044 에서 시설 39곳을 정거장으로 통합: 0038 에서 지운 옛 역 그룹은 같은 id 로 되살리고, 없으면 새로 만듦).

- 구분: 정거장의 코레일 정거장 등급 `korail_class` 조차장(yard)·신호장(signal_station)·신호소(signal_post) — 이 세 등급은 운영기관과 관계없이 쓴다(V-H18 완화). 그 밖은 역 그룹 종류(여객역·화물역·운전 취급 `operational`). 운전 취급 역 그룹 = 여객·화물 취급 없이 교행·대피·조성만 하는 곳.
- 노선 안 지선: `line_station.branch_from_id` = 지선(`branch`)이 갈라져 나오는 정거장(같은 노선, 지선 행 하나에만 — 관리 앱 [정거장 순서] 편집 표의 지선 칸 아래 "갈라지는 곳"). V-H19.
- `v_line_stop`(line_id, branch, line_station_id, station_id, name_ko, stop_class, km, status, pos): 같은 철도 노선·지선 안 순번.
- `v_line_stop_link`(from → to, 노선 순서 방향): basis sequence = 같은 철도 노선·지선에서 이웃, branch = 갈라지는 정거장 → 지선 첫 정거장. `distance_km` = 두 정거장 km 가 모두 있을 때 차이, 하나라도 없으면 NULL(미확인).
- `v_stop_neighbor`(역 그룹별 direction prev·next): 분기·여러 노선에 걸친 역 그룹은 여러 행.
- 관리 앱 노선 [정거장 순서] 탭 = 편집 표만(2026-11-29 보기 표 없앰). 역 그룹 [앞뒤 정거장] 탭. API `GET /v1/admin/lines/:id/stops`, `GET /v1/admin/stations/:id/stop-neighbors`.
- 0042 의 시설 쪽 장치(시설 종류 신호장·신호소·조차장, `facility_line` role located·앞 정거장·km)는 0045 에서 없앴다.

### 4-19. OSM 스키마 `osm` (Q31 A)

```sql
CREATE SCHEMA osm;
CREATE TABLE osm.extract (id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, kind text, bbox numeric[4], fetched_at timestamptz, overpass_query text, sha256 text, note text);
CREATE TABLE osm.way (id bigint PRIMARY KEY, extract_id bigint REFERENCES osm.extract(id), tags jsonb NOT NULL, is_construction boolean NOT NULL, geom geometry(LineString,4326) NOT NULL);
CREATE TABLE osm.relation (id bigint PRIMARY KEY, extract_id bigint, tags jsonb NOT NULL);
CREATE TABLE osm.relation_member (relation_id bigint REFERENCES osm.relation(id) ON DELETE CASCADE, way_id bigint, role text, seq int, PRIMARY KEY (relation_id, seq));
CREATE INDEX ON osm.way USING gist (geom);
-- 0058 역·시설 객체: 노드 n·way w·relation r. geom = 대표점(way·relation 은 중심점), area = 닫힌 way 의 영역
CREATE TABLE osm.feature (osm_type char(1), osm_id bigint, extract_id bigint REFERENCES osm.extract(id), kind text, tags jsonb,
  geom geometry(Point,4326) NOT NULL, area geometry(MultiPolygon,4326), PRIMARY KEY (osm_type, osm_id));
```

- 노선 선형 = `line_osm_map` 배정 결과(`osm.v_line_geometry`, 공사 중 way 는 `is_construction`). 응답에 ODbL 표기.
- 배정 규칙(`osm.v_line_way`, 기존 build-map 과 같음): 후보 = `relation_ids` 의 member way ∪ 이름(`name` 또는 `name:ko`)이 `way_names` 에 있는 way ∪ `way_ids`. `bbox` 가 있으면 두 후보 모두 way 의 가운데 꼭짓점이 bbox 안인 것만. 같은 way 를 여러 노선이 원하면 `priority` 가 작은 노선(같으면 line_id 순)이 차지하되, 원한 노선의 `share_with` 에 차지한 노선이 있으면 그 way 를 함께 배정한다(공용 구간 — 예: 수서평택고속선 `share_with = {line-gtx-a}`, 수서~동탄). 기존 `claim_first` 는 `priority` 를 앞당겨(−1000) 표현한다. `include_construction = false` 면 공사 중 way 제외. **옛 선로(0041)**: `osm.is_old_way(tags)`(railway 가 운영·공사 중 값이 아님 — 수집기 `ways_old_kr`)인 way 는 상태가 폐지(`closed`·`abandoned`)·운행 중지(`suspended`, 0048)인 노선에만 배정하고, 폐지 노선에는 옛 선로만 배정한다(같은 이름의 운영 선로와 섞이지 않게). 운행 중지 노선은 옛 선로와 운영 선로를 모두 받는다(쓰지 않는 선로가 disused 로 남는다 — 대전남연결선·문경선 등). 옛 선로는 `old_name` 으로도 이름 배정한다. 시설 선로(`osm.v_facility_way`)의 이름·반경 후보에서는 옛 선로를 뺀다.
- **계획 선로(0056, 2026-11-29)**: `osm.is_proposed_way(tags)`(`railway=proposed`, 또는 `proposed:railway` — 수집기 `ways_proposed_kr`)인 way 는 노선(`v_line_way`)·시설(`v_facility_way` 이름·반경 후보)에 배정하지 않는다. 계획 사업에만 뷰 `osm.v_plan_proposed_way(plan_id, way_id, source, geom)` 로 붙인다: `plan_osm_map`(아래) 이름(`map_name`, 계획 선로만)·개별 way(`map_way`, 태그 무관) ∪ 자동(`auto_name` — 개통·폐기 단계가 아닌 계획의 `name_ko` 와 OSM 이름이 `osm.norm_name`(괄호 꼬리 "(예정)"·공백·`~∼-·` 제거) 기준으로 같을 때).

```sql
CREATE TABLE plan_osm_map (plan_id text PRIMARY KEY REFERENCES plan(id) ON DELETE CASCADE ON UPDATE CASCADE,
  way_names text[] NOT NULL DEFAULT '{}', way_ids bigint[] NOT NULL DEFAULT '{}', note text);  -- 계약 plan.osm_map
```

- **계획 OSM 대응 확장(0058)**: `plan_osm_map` 에 `relation_ids`(relation 구성 way) · `bbox`(relation·이름·자동 후보를 가운데 꼭짓점으로 좁힘) · `include_construction`(지정 relation·이름의 공사 중 선로도 받음 — 노선 레코드가 없는 계획이 착공했을 때, 그 선로는 계획 OSM 공사 선형 `v_plan_osm_construction` 에 더해 품질 osm_construction) · `exclude_way_ids` · `auto`(false 면 이름 자동 대응 끔). `osm.v_plan_proposed_way` 에 `is_construction` 열.
- **노선으로 이관(2026-11-30 사용자 지시)**: 계획 상태 노선의 OSM 선로는 계획(`plan_osm_map`)에 두고, 노선이 착공·개통해 상태가 계획이 아니거나 OSM 이 그 이름·id 의 선로를 공사 중·완공으로 고치면 그 계획의 신설·연장 노선 `line_osm_map` 으로 옮긴다(way 이름·id 를 더하고 `include_construction = true`, 계획 쪽은 비움 — 한 변경 묶음, 도메인 `planOsmTransferPreview`·`planOsmTransferOps`). 노선 OSM 대응은 계획 선로를 배정하지 않으므로(위) 옮긴 뒤에도 노선 지도에 계획 선로가 섞이지 않는다. 검수 목록 `X-plan-osm-transfer`.
- 적재는 수집기 `osm-rail`(docs/08 3-1-1): `osm` 스키마 전체를 한 트랜잭션으로 교체, 추출 파일마다 `osm.extract` 1행. `is_construction` = `railway=construction`.
- **역·시설 객체(0058, 2026-11-30 사용자 지시)**: `osm.feature.kind` = station·halt·tram_stop·station_construction·station_proposed·station_disused(역 — 생애 주기 접두 태그·`railway=construction/proposed` + `construction/proposed=station`) · rail_area(`landuse=railway` 부지 — 차량기지 등) · yard · signal_box · other. 태그는 일부만(철도·대중교통 키, 이름·옛 이름·공식 이름, 번호, 운영기관·망, 층, 생애 주기, 개업일, wikidata). 자체 좌표에 쓰지 않는다(C-5) — 표시·검증만.
  - 대응 규칙 `station_osm_map`(역 그룹, 계약 `station.osm_map`): `feature_refs`(지정 'n123'·'w45'·'r6') · `names`(자동 대응에 더 쓸 이름) · `exclude_refs` · `radius_m`(없으면 정확 좌표 500m·근사 3000m) · `auto` · `note`. `facility_osm_map`(0036)에 `feature_refs`·`exclude_refs`·`feature_auto` 를 더했다.
  - 결과 뷰 `osm.v_station_feature(station_id, osm_type, osm_id, ref, source, kind, name, distance_m, geom)`: 지정(`map_ref`) ∪ 자동(`auto_name` — 역 종류 객체의 `name`·`name:ko`·`old_name` 과 역 그룹 이름·한국어 별칭·`names` 가 `osm.norm_station_name`(괄호 꼬리·공백·구분 기호·끝의 "역" 제거) 기준으로 같고 반경 안, 좌표 있는 역 그룹만) − 제외. `osm.v_facility_feature(… area)`: 지정 ∪ 자동(`auto_area` — 시설 좌표를 품은 철도 부지·조차장 영역, `auto_name` — 이름이 같고 반경 max(radius_m, 800) 안) − 제외.
  - **수집 바뀐 점(0061)** `osm.run_change(run_id → ingest.run, kind, entity_type, entity_id, detail, geom_before, geom_after)`: osm-rail 이 교체 트랜잭션 안에서 전·후 상태(노선 OSM 선형, 지정 way·relation·객체 id, 계획 표시 선형, 역 그룹·시설 OSM 대응, X-plan-osm-transfer 대상)를 임시 표로 찍어 비교한다. kind = line_lost·line_gained·line_changed(길이 차 ≥ max(0.5km, 5%) 또는 공사 중 여부) · ref_missing(detail.new = 이번에 없어짐) · plan_shape(품질·길이) · station_osm__·facility_osm__(lost·gained·changed) · plan_transfer. 모양은 osm 스키마 안(C-5). 최근 20회 실행만 남긴다.
  - 역 그룹 대응은 전체 계산이 무거워(약 4초) 계산 뷰 `osm.v_station_feature_calc` 의 결과를 `osm.mv_station_feature` 에 물리화하고 `osm.v_station_feature` 는 그 얇은 뷰다(0059). `refresh_derived()` 가 갱신하므로 규칙을 고친 결과는 몇 초 뒤 반영된다.
  - **목록 선형 요약 물리화(0062, 성능)**: 관리 앱 계획·철도 노선 목록의 선형 열·필터와 품질 규칙(V-S12·X-plan-no-line·X-construction-no-geometry)·고르기 목록이 행마다 `v_plan_shape`·`v_line_plan_shape`·`osm.v_line_geometry` 를 다시 계산해 수 초씩 걸렸다(계획 목록 4.7초). 선형 없이 요약만 물리화한다 — `mv_plan_shape_quality(plan_id, quality, odbl)`, `mv_line_plan_shape_quality(line_id, plan_id, quality)`, `osm.mv_line_geometry_kind(line_id, has_osm, has_construction)`(좌표 없음). `refresh_derived()` 끝에 갱신하므로 목록·품질의 선형 열은 몇 초 뒤 반영된다. 지도·계획 선형 편집기·공개 사이트는 계속 계산 뷰를 읽는다.
  - 관리 앱 목록 OSM 열(있음 = 가장 가까운 대응 객체 300m 안·멀리·없음)·필터 `osm`, 상세 [OSM] 탭, 검수 `X-station-osm-far`(정확 좌표와 대응 OSM 역이 300m 넘게 떨어짐).
- **정거장 시설 객체(0072, 2026-12-01 사용자 지시)**: 수집기가 더 받는다 — 승강장(`railway=platform`·`public_transport=platform` → kind `platform`), 정차 위치(`public_transport=stop_position` 의 철도 정차 점 → `stop_position`), 역사 건물(`building=train_station` → `station_building`), 역 묶음 relation(`public_transport=stop_area` → `stop_area`, 구성원은 `osm.feature_member(parent_type, parent_id, member_type, member_id, role, seq)`). 노선 relation(`route=subway|light_rail|train|tram`)의 정차 구성원(role `stop*`·`platform*` 노드·way)은 `osm.route_stop(relation_id, seq, osm_type, osm_id, role)`. 모두 `osm` 스키마에만(C-5) — 정거장 자동 대응·관리 앱 OSM 객체 화면에 쓴다.
- 근사 좌표 역의 선형 스냅(parcel 1km·district 3km·township 10km)은 지도 API 가 질의 시 계산.

### 4-19-1. 외부 API 카탈로그·호출 기록 (`ingest` 스키마, 2026-11-20 추가)

```sql
CREATE TABLE ingest.api_endpoint (
  id            text PRIMARY KEY,          -- 예: tago-subway-station-list
  provider      text NOT NULL,             -- data_go_kr | kric | tago | vworld | seoul_open | law_go_kr | other
  name_ko       text NOT NULL,
  method        text NOT NULL DEFAULT 'GET',
  base_url      text NOT NULL,             -- 호출 허용 호스트는 이 URL 의 호스트뿐
  params        jsonb NOT NULL,            -- [{name, label, required, default, example, kind(text|int|date|station_ref), ref_system}]
  key_param     text,                      -- 키를 넣을 매개변수 이름(serviceKey 등)
  key_env       text,                      -- 키 환경 변수 이름(서비스별 → 공통 순서로 조회)
  response_format text NOT NULL,           -- xml | json
  rows_path     text,                      -- 반복 항목 경로(자동 감지 실패 시)
  paging        jsonb,                     -- {page_param, size_param, total_path}
  daily_limit   integer,
  external_system text REFERENCES ref_external_system(code),  -- DB 비교용
  source_id     text REFERENCES source(id),
  doc_url       text, note text,
  META
);
CREATE TABLE ingest.api_call (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  endpoint_id   text NOT NULL REFERENCES ingest.api_endpoint(id),
  params        jsonb NOT NULL,            -- 키 제외
  called_at     timestamptz NOT NULL DEFAULT now(),
  origin        text NOT NULL,             -- admin | importer | agent
  status        integer, elapsed_ms integer, result_code text, result_message text,
  response_body bytea,                     -- 7일 보관 후 NULL
  response_sha256 text,
  snapshot_document_id uuid REFERENCES document(id)
);
CREATE INDEX ON ingest.api_call (endpoint_id, called_at);
CREATE TABLE ingest.api_preset (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, endpoint_id text REFERENCES ingest.api_endpoint(id), name text NOT NULL, params jsonb NOT NULL);
```

- 수집기(08 문서)도 같은 카탈로그·호출 기록·한도 계산을 쓴다(한도는 엔드포인트별 오늘 호출 수 합).
- 구현(2026-11-21): `params` 항목은 `{name, label, description, required, default, example, kind(text|int|date|enum|station_ref), ref_system, options, fixed}`. DB 비교 설정 `{code_field, name_field, lat_field, lng_field}` 는 열을 따로 두지 않고 `paging` jsonb 의 `compare` 키에 둔다. `api_call.params` 는 `{query(키 뺀 매개변수), url(키 가림), content_type, size_bytes}`, `response_body` 는 키를 가린 원문(압축 없음), `response_sha256` 은 그 원문의 sha256. "오늘" 은 한국 시간 자정 기준.
- 구현(2026-11-21): `params` 항목은 `{name, label, description, required, default, example, kind(text|int|date|enum|station_ref), ref_system, options, fixed}`. DB 비교 설정 `{code_field, name_field, lat_field, lng_field}` 는 열을 따로 두지 않고 `paging` jsonb 의 `compare` 키에 둔다. `api_call.params` 는 `{query(키 뺀 매개변수), url(키 가림), content_type, size_bytes}`, `response_body` 는 키를 가린 원문(압축 없음), `response_sha256` 은 그 원문의 sha256. "오늘" 은 한국 시간 자정 기준.

### 4-20. 시스템 테이블 (Q42 A·Q43 → Q80 A: 관리자 1인)

```sql
CREATE TABLE app_user (            -- 관리자 1명 + 서비스 계정
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,              -- admin | system | agent | web
  email text UNIQUE,               -- admin: Cloudflare Access 가 확인한 이메일
  display_name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz
);
CREATE TABLE api_token (           -- 서비스 계정(web 읽기, agent 제안, CLI)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user(id),
  name text NOT NULL, token_hash text NOT NULL UNIQUE,
  scopes text[] NOT NULL,          -- public:read | admin:read | proposal:write | system:write
  expires_at timestamptz, last_used_at timestamptz, revoked_at timestamptz
);

CREATE TABLE changeset (            -- (Q36 A)
  id            text PRIMARY KEY,
  title         text NOT NULL, rationale text,
  origin        text NOT NULL,      -- admin_edit|bulk_import|importer|agent|legacy_migration|revert
  status        text NOT NULL,      -- draft|applying|applied|failed|rejected|superseded
  author_id     uuid NOT NULL REFERENCES app_user(id),
  submitted_at  timestamptz NOT NULL DEFAULT now(),
  reviewed_at   timestamptz, applied_at timestamptz, review_comment text,
  error         text,
  base_data_version bigint,
  reverts_changeset_id text REFERENCES changeset(id),
  body          json,
  meta          jsonb NOT NULL DEFAULT '{}'   -- 에이전트 실행 id·모델·비용
);
CREATE TABLE change_op (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  changeset_id text NOT NULL REFERENCES changeset(id) ON DELETE CASCADE,
  seq integer NOT NULL,
  op text NOT NULL,              -- create|update|delete(소프트)|restore|merge_station|rename_id|replace_children
  entity_type text NOT NULL, entity_id text NOT NULL,
  payload jsonb NOT NULL, before jsonb, after jsonb,
  UNIQUE (changeset_id, seq)
);
CREATE INDEX ON change_op (entity_id);
CREATE TABLE change_evidence (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  changeset_id text NOT NULL REFERENCES changeset(id) ON DELETE CASCADE,
  op_seq integer, document_id uuid REFERENCES document(id), url text,
  quote text NOT NULL, locator text, confidence numeric(3,2), note text
);
CREATE TABLE data_version (
  version bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  changeset_id text REFERENCES changeset(id),
  committed_at timestamptz NOT NULL DEFAULT now(),
  entity_ids text[] NOT NULL
);
CREATE TABLE app_setting (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
  -- 에이전트 월 예산·누적 비용 등 소수의 운영 값(Q84). 공지·기능 토글은 두지 않음(Q78 A)
```

- 관리자 편집은 검증 통과 시 즉시 반영(changeset status applied). draft 는 수집기·에이전트·대량 가져오기만(Q42 A).
- 작업 큐는 pg-boss(스키마 `pgboss`, Q14 A). 수집 실행 기록은 `ingest` 스키마(08 문서).

### 4-19-2. 외부 기준 자료 (`ext` 스키마, 0002 — 2026-12-03 EXT-1~7)

공공데이터포털·TAGO·레일포털(KRIC)·서울 열린데이터의 **기준 자료**(역 정보·주소·위치·역간거리·노선 구성·코드·환승 — 시간표는 아직)를 담는 자리. 설계·결정·변환 규칙·대응 규칙은 `docs/design/external-reference-data.md`. 도감 사실이 아니라 **외부 자료의 사본**이고, 공개 API·공개 덤프에 나가지 않는다.

| 표                                                        | 내용                                                                                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ext.dataset`                                             | 데이터셋(카탈로그 API 하나) — 제공처·종류(station·distance·transfer·code·raw)·출처·우선순위(EXT-6, 작을수록 먼저)·변환 규칙 판                               |
| `ext.load`                                                | 적재 한 번(분기마다) — 실행(`ingest.run`)·받은 때·행·새로·바뀜·빠짐                                                                                          |
| `ext.raw_record`                                          | 원본 층: 응답 행 그대로(jsonb)·해시, 처음·마지막으로 본·마지막으로 바뀐 적재(EXT-3 — 최신 한 벌, 옛 값은 남기지 않음), 자료 안 순서 `ord`(0004)              |
| `ext.station_record`                                      | 정규화 층(역): 레일포털 운영기관·선·역 코드(`kric_key`), 역번호, 노선 순서, 이름 6개 언어·부역명, 도로명·지번, 좌표, 비교용 `name_key`                       |
| `ext.distance_record` · `transfer_record` · `code_record` | 정규화 층(역간·운행거리 — 앞 역부터·기준역부터, 환승, 코드표)                                                                                                |
| `ext.line_alias`                                          | 파일 자료의 (운영기관, 선명) → 레일포털 (운영기관, 선) 코드(한 선명이 선 여럿일 수 있음 — 0004). 기본값 45행(0002)·서울 열린데이터 33행(0004), 사람이 고친다 |
| `ext.operator_alias` · `ext.region_alias`                 | 이름 대응을 좁히는 표(0004): 자료의 운영기관 이름 → 우리 운영기관, 자료의 지역 표기 → 시·도 코드(한 표기가 여럿일 수 있음)                                   |
| `ext.match` · `ext.match_issue`                           | 외부 기록 ↔ 우리 정거장·역 그룹(코드 · 레일포털 경유 · 이름 · 수동), 대응하지 못한 기록과 사유                                                               |

- 비교용 함수: `ext.name_key(text)`(괄호·공백·가운뎃점·끝 "역" 제거), `ext.addr_key(text)`(시·도 이름을 지금 이름으로, 괄호 참고항목·공백·"번지" 제거).
- 대조 뷰: `ext.v_station_compare`(대응한 기록마다 칸 — 이름·영·일·중 이름·역번호·도로명·지번·좌표 — 을 우리 값과 견줘 `same`·`differs`·`ours_blank`·`theirs_blank`, 좌표는 100m 안이면 같음), `ext.v_unmatched`, 역간거리 대조 `ext.v_distance_points`·`v_distance_groups`·`v_distance_compare`(0005 — 묶음마다 누적한 거리와 정거장 km, 기준이 같은 묶음의 빈 km `fill_km`).
- **자료 대조(0007, 2026-12-04 — `docs/design/data-compare-review.md`)**: `ext.station_event`(국가철도공단 철도역 정보의 역연혁 사건 — 날짜(일 단위만)·원문·종류 open·line_open·close·revive·rename·grade·other, ext-load 가 씀), `ext.compare_decision`("도감 값 유지" 판정 — 키 = 값 종류·개체·칸, 판정 때 후보 지문 `candidates_sha` 가 바뀌면 다시 오른다), `ext.v_compare_candidate`(후보 한 줄 — 주소·좌표·역번호·이름은 `v_station_compare` 에서, 거리는 같은 기준 묶음에서 혼자 벗어난 점, 개통일은 역연혁 사건), `ext.v_compare_item`(고를 것 — 자료 값이 도감과 다르거나 도감이 빈 칸에 자료끼리 엇갈리거나 개통일 판정이 애매한 것). 고르기는 변경 묶음(적용기), 판정은 ext 스키마(대조 상태 — EXT-2). 0008: 개통일 자동 채움(ours_blank)은 역명 변경·폐지 기록이 없고 영업 시작 사건이 하나뿐인 역만("울산역" 연혁에 옛 울산역 — 지금 태화강역 — 과 KTX 울산역이 함께 실려 있던 것).
- 쓰기: 기계적 데이터 쓰기 경로(Q98 A) — 적재 도구 `ext-load`(08 문서)가 SQL 한 트랜잭션으로 쓴다. 우리 값을 고치는 것은 대조 결과를 사람이 확인한 뒤 변경 묶음으로(EXT-7).

## 5. 코드값 목록

| 도메인                                             | 값 (라벨)                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `entity_type`                                      | source, operator, station, line_station, line, train_class, service, plan_program, plan, event, train_number_range, rolling_stock_range, transfer_center, route_map, glossary_term                                                                                                                                       |
| `status`(역 단독·정거장·철도 노선·운행 노선)       | operating 운영 중 / suspended 휴업 / under_construction 공사 중 / planned 계획 / abandoned 계획 폐기 / closed 폐선·폐역·운행 종료                                                                                                                                                                                        |
| `station.kind`                                     | station 여객역 / freight 화물역 / operational 운전 취급(신호장·신호소·조차장 — 0044). 0039(2026-11-28)부터 station·freight, 0044 에서 operational 추가 — 옛 값(signal_box·junction·yard·depot)은 소프트 삭제된 행에만 남는다(CHECK 는 살아 있는 행만 검사)                                                               |
| `facility.functions`                               | stabling 주박 / inspection 검수 / light_maintenance 경정비 / heavy_maintenance 중정비 / track_maintenance 시설·선로 보수 (0034)                                                                                                                                                                                          |
| `station.korail_class`                             | management 관리역 / ordinary 보통역 / operating_halt 운전간이역 / staffed_halt 배치간이역 / consigned_ticket 갑종 위탁발매소 / unstaffed_halt 무배치간이역(을종 위탁 포함) / temporary_platform 임시승강장 / yard 조차장 / signal_station 신호장 / signal_post 신호소 (한국철도공사 직제규정 시행세칙, 0031)             |
| `coord_source` / `coord_basis`                     | official, manual, derived / parcel, district, township, existing_station                                                                                                                                                                                                                                                 |
| `line.category`                                    | high_speed, conventional, metro, light_rail, tram, monorail, maglev                                                                                                                                                                                                                                                      |
| `rail_class`                                       | high_speed 고속철도 / conventional 일반철도 / urban 도시철도                                                                                                                                                                                                                                                             |
| `line_role`                                        | depot_line 기지선 / connecting_line 연결선 / wye 삼각선                                                                                                                                                                                                                                                                  |
| `track`                                            | single, double, quadruple, sextuple, single_parallel, partial_double                                                                                                                                                                                                                                                     |
| `service.kind`                                     | high_speed 고속열차 / intercity 일반열차 / wide_area 광역전철 / metro 도시철도 / tourist 관광열차                                                                                                                                                                                                                        |
| `stop_pattern.type`                                | local 완행 / express 급행 / rapid 쾌속 / limited 특정 정차 / through 직통(0075) · `train_trip.run_type`(runType) 같은 값 · `holiday.kind` public / substitute / temporary / festival · `timetable_edition.valid_basis` revision / data_as_of · 열차 메모 note / first_run / last_run · 열차 관계 coupled / split / merge |
| `train_class.tier`                                 | high_speed, semi_high_speed, express, local, commuter                                                                                                                                                                                                                                                                    |
| `plan_program.kind` / `status`                     | territorial, national_rail, metro_network, wide_area_transport, wide_area_improvement, transfer_center, other / current, superseded, draft                                                                                                                                                                               |
| `notice.kind`                                      | approval, amendment, correction, submission, other                                                                                                                                                                                                                                                                       |
| `plan.scope`                                       | line 노선 / station 역 / facility 기타 시설                                                                                                                                                                                                                                                                              |
| `plan_ref.class` / `category`                      | new, review, continued / high_speed, conventional, wide_area, urban                                                                                                                                                                                                                                                      |
| `plan_stage`                                       | concept 구상 → plan_listed 상위계획 반영 → prefeasibility 사전타당성 → feasibility 예비타당성 → strategic_eia 전략환경영향평가 → basic_plan 기본계획 → basic_design 기본설계 → eia 환경영향평가 → detail_design 실시설계 → construction 착공·시공 → trial_run 시운전 → opened 개통 ; abandoned 폐기 ; dormant 휴면       |
| `plan_stage_event.kind`                            | reached 도달 / withdrawn 철회·보류 / dormant 휴면                                                                                                                                                                                                                                                                        |
| `plan_milestone.basis`                             | official 공식 / press 보도 / (estimate 는 Q94 A 로 사용하지 않음)                                                                                                                                                                                                                                                        |
| `plan_line.role`                                   | new 신설 / extends 연장 / upgrades 개량 / shares 선로 공용 / replaces 대체(개통 시 사라짐)                                                                                                                                                                                                                               |
| `plan_station.role`                                | new 신설 / existing 기존(환승) / closes 폐역 예정 / subject 사업 대상 역                                                                                                                                                                                                                                                 |
| `plan_relation.relation`                           | succeeded_by, part_of, same_corridor, related                                                                                                                                                                                                                                                                            |
| `plan_geometry.kind`                               | schematic 개략 / traced 도면 추출 / official 공식 좌표                                                                                                                                                                                                                                                                   |
| `event.type`                                       | opened, closed, suspended, resumed, renamed, transfer_opened, service_started, service_ended, stage_changed, plan_listed, other                                                                                                                                                                                          |
| `tnr.group` / `parity_rule`                        | high_speed, intercity, wide_area, metro, freight, non_revenue, other / odd_down_even_up, odd_up_even_down, none                                                                                                                                                                                                          |
| `rsr.group` / `rsr.status`                         | high_speed, intercity, wide_area, metro, locomotive, coach, freight, other / operating, planned, closed                                                                                                                                                                                                                  |
| `transfer_center.kind/status`                      | complex, transfer / planned, design, construction, completed, withdrawn, unknown                                                                                                                                                                                                                                         |
| `tc_plan_ref.class`                                | pilot, candidate, new, continued, review                                                                                                                                                                                                                                                                                 |
| `source.type`                                      | dataset_file, dataset_api, notice, law, press_release, official_page, news, map_image, manual, wiki                                                                                                                                                                                                                      |
| `license_class`                                    | public_work 저작권법 제7조 / kogl_1~kogl_4 공공누리 / open 공개 라이선스 / restricted 권리 제한 / unknown 미상                                                                                                                                                                                                           |
| `document.kind`                                    | original, text_extract, snapshot, page_image, figure_crop, upload                                                                                                                                                                                                                                                        |
| `attachment.kind`                                  | quote 원문 발췌 / link 링크 / image 이미지 / document 문서                                                                                                                                                                                                                                                               |
| `route_map.mode`                                   | embed, link                                                                                                                                                                                                                                                                                                              |
| `day_type` / `direction`                           | weekday, saturday, holiday / up, down, inner, outer, unknown                                                                                                                                                                                                                                                             |
| `runDay`(표시 전용 — DB 는 `train_trip.days` 비트) | mon 월 / tue 화 / wed 수 / thu 목 / fri 금 / sat 토 / sun 일 / holiday 공휴일 (비트 1·2·4·…·64·128 순, 0077)                                                                                                                                                                                                             |
| `review_status`                                    | verified 검수 완료 / unverified 검수 전 / flagged 이의 있음                                                                                                                                                                                                                                                              |
| `entity_name.kind`                                 | alias, former, sub, internal, abbr, legal, source_raw, translation(외국어 표기 — 0073) · `entity_name.lang` ko, en, hanja, ja, zh-Hans, zh-Hant · `ref_external_system.code_role` line_no 노선번호 / line_code 노선코드 / stn_code 역코드(0073)                                                                          |
| `app_user.kind`                                    | admin, system, agent, web                                                                                                                                                                                                                                                                                                |
| `area`                                             | capital 수도권, southeast 동남권, daegyeong 대경권, chungcheong 충청권, honam 호남권, gangwon 강원권, jeju 제주권, national 전국                                                                                                                                                                                         |

## 6. 파생 뷰 (저장하지 않는 값)

모든 뷰는 소프트 삭제된 행(`deleted_at IS NOT NULL`)과 삭제된 부모의 하위 행을 제외한다.

| 뷰                                                                                                                                                 | 정의                                                                                                                                                                                                                                                                                                                           | 기존 대응                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| `v_station_status`                                                                                                                                 | 역 상태·개통·폐지 = 정거장에서 계산(4-5절), 없으면 `own_*`                                                                                                                                                                                                                                                                     | `Station.status/opened_at`          |
| `v_station_line`                                                                                                                                   | 역 그룹 ↔ 노선(정거장의 seq·km·역번호·상태·이름·운영기관 = v_line_station_operator)                                                                                                                                                                                                                                            | `Station.line_ids`                  |
| `v_line_station_operator`                                                                                                                          | 정거장의 현재 운영기관(정거장 값 > 노선 운영기관이 하나면 그것, 통합 기관은 승계 기관) · basis line_station/line/ambiguous/none (0032)                                                                                                                                                                                         | 관리 앱·V-H18                       |
| `v_station_display`·`v_line_station_display`                                                                                                       | 역 그룹·정거장의 표시 이름(저장 이름 + 정거장 접미사 역·조차장·신호장·신호소, 2-4절) · suffix·display_name·display_name_full(역 그룹) (0069)                                                                                                                                                                                   | 공개 API·관리 앱 검색·OSM 이름 대응 |
| `v_line_branch`                                                                                                                                    | 지선 → 본선(국토교통부 고시 노선번호: 지선 다섯 자리의 앞 세 자리 = 본선 번호, 0033. 그 본선 번호가 없으면 `line.branch_of_id`, basis line_no·manual, 0037. 노선번호가 없는 연결선·기지선도 `branch_of_id` 가 있으면 포함, 0040). 저장하지 않음 — `line.parent_line_id`(Q22 공사 구간 통합)와 별개                             | 노선 목록·상세 지선                 |
| `v_timetable_edition_current` · `v_train_trip` · `v_service_route` · `trips_on(date)` · `v_trip_number_range` · `v_trip_coupling_candidate` (0075) | 오늘 유효한 판(범위별 하나) · 열차 운행 요약(첫·끝 정거장·역 그룹, 운행 노선 기준 방향 = 상행 방면 정거장이 종점이면 up·기점이면 down, 아니면 자료 방향) · 운행구간(현재 판 열차를 운행 노선·방향·기점·종점 역 그룹·운행유형으로 묶음, 이름 보정 `service_route_label`) · 날짜별 운행 열차 · 열차번호 → 열차번호대 · 중련 후보 | 운행 노선·열차 페이지(구현 예정)    |
| `v_station_line_class`                                                                                                                             | 소속 노선 rail_class 합집합(없으면 conventional)                                                                                                                                                                                                                                                                               | `line_classes`                      |
| `v_station_service`                                                                                                                                | 정차 운행 노선: 정차 패턴의 정거장 → 역, 패턴 없으면 소속 노선 모든 역(`assumed`)                                                                                                                                                                                                                                              | `service_kinds`                     |
| `v_station_area` · `v_line_area` · `v_service_area` · `v_plan_area`                                                                                | 권역(기존 build.ts 규칙 이식)                                                                                                                                                                                                                                                                                                  | `areas`                             |
| `v_station_review`                                                                                                                                 | 소속 노선 중 하나라도 verified 면 verified                                                                                                                                                                                                                                                                                     | 상속 review                         |
| `v_plan_stage`                                                                                                                                     | stage_override ?? 단계 이력 규칙(아래). 0012: 수동 지정이 없고 단계가 없거나 구상·상위계획 반영이며 "현재" 반영 항목(회차 있는 종류마다 마지막 회차, 회차 없는 것은 모두)이 모두 추가검토면 계산 단계 `review_listed`(추가검토 — 저장 안 함, 진행도 -1, 단계 이력·수동 지정·기대 일정에는 못 씀 = 코드 `planStageRecorded`)    | `Plan.stage`                        |
| `v_plan_target_open`                                                                                                                               | 유효한 `plan_milestone(stage=opened)`(as_of 최신)                                                                                                                                                                                                                                                                              | `Plan.target_open`                  |
| `v_unopened_target`                                                                                                                                | 미개통 역·노선의 개통 목표 = 연결 계획 개통 예정 중 가장 이른 것 ?? 개체 opened                                                                                                                                                                                                                                                | `unopenedTargetDate()`              |
| `v_plan_shape`                                                                                                                                     | 계획별 표시 선형과 품질 등급(osm_construction > traced/official > osm_proposed(OSM 계획 선로, 0056) > osm_existing(기존 노선 구간, 0052) > schematic)                                                                                                                                                                          | plans.geojson                       |
| `v_plan_line_section`                                                                                                                              | 개량·선로 공용 계획 노선의 기존 노선 구간 선형(`line_section_geom`, OSM 선형을 시작·끝 정거장 사이에서 자름 — ODbL, 0052)                                                                                                                                                                                                      | 관리 앱 계획 선형 편집·지도         |
| `v_map_at(year)`                                                                                                                                   | **시점별 지도**(미래 지도, 6-1절)                                                                                                                                                                                                                                                                                              | (신설)                              |
| `v_event_all`                                                                                                                                      | event ∪ 파생 이벤트                                                                                                                                                                                                                                                                                                            | events.json                         |
| `mv_search` (물리화)                                                                                                                               | 이름·별칭·정식 명칭·역번호·초성·용어                                                                                                                                                                                                                                                                                           | search-index.json                   |
| `mv_map_station`, `mv_map_line` (물리화)                                                                                                           | 현재 지도 재료(시설 제외, 근사 좌표 스냅)                                                                                                                                                                                                                                                                                      | map/*.geojson                       |
| `v_map_stop_point` (0046)                                                                                                                          | 관리 앱 지도의 여객역 아닌 역 그룹 점(운전 취급·화물역, 폐지 포함). 스냅 규칙은 `mv_map_station` 과 같고 `stop_class` = 정거장의 코레일 정거장 등급(조차장·신호장·신호소) 또는 역 그룹 종류. 공개 지도는 쓰지 않음                                                                                                             | `/v1/admin/map/current-stations`    |
| `v_line_station_transfer` (0047)                                                                                                                   | 환승 = 같은 역 그룹의 다른 노선 정거장 중 여객 취급끼리만(역 그룹 kind station, 두 정거장 모두 조차장·신호장·신호소 등급 아님, 두 노선 모두 passenger_service). 신호장 접속은 환승이 아니다                                                                                                                                    | 공개 노선 상세 `transfer_line_ids`  |

**현재 단계 규칙**: 단계 이력을 날짜순으로 훑어 `reached` 는 진행도 최댓값 갱신, `withdrawn` 은 그 단계 직전으로 되돌림, `dormant` 는 휴면 표시(이후 reached 가 오면 해제), `abandoned`·`opened` 는 종결. 같은 날짜의 항목은 진행 단계(reached) 먼저, 폐기·휴면(reached abandoned·dormant, kind dormant)을 나중에 둔다 — 같은 날 고시가 반영과 폐기를 함께 담는 경우 폐기(0018, 기존 build-plans 의 단계 순서와 같음).

### 6-1. 시점별 지도 `v_map_at(year)` (Q87 A·Q88·Q90 A·Q92 A)

연도 Y 의 "그 시점 노선도"를 규칙으로 계산한다.

1. **현재 운영 중**인 철도 노선·정거장 전부에서 출발.
2. 미개통 계획 P 의 개통 예정 시점 T = `v_plan_target_open`. T 의 시작 연도 ≤ Y 이면 P 를 적용한다(미정은 "목표 미정" 칸에서만, 목표가 지난 미개통은 현재 연도에 "지연" 표시).
   - `plan_line role=new/extends`: 그 노선(공사 중·계획 상태)·정거장을 더한다. extends 는 연장 대상 노선의 색·이름으로 이어 그린다. new 도 노선 레코드가 있으면 노선 이름으로(계획 이름은 plan_id 로 정보 패널에, 0022). 계획 하나가 노선 여럿을 신설·연장하면(인덕원동탄선 사업 = 인덕원동탄선 + 서동탄~동탄 1호선 연장) 노선마다 따로 그리고 이름·색은 그 노선(새 노선의 `line.color` 도 쓴다), 첫 노선은 `plan:<계획>`, 나머지는 `plan:<계획>:<노선>`(0023).
   - `role=replaces`: 해당 노선(또는 from~to 구간)을 숨긴다. `plan_station role=closes`: 그 역을 숨긴다.
   - `role=upgrades`·`shares`: 기존 노선은 그대로 두고, 기존 노선 구간(시작·끝 정거장, 0052)이 있으면 그 구간을 계획 선으로 **덧그린다**(결정 (가), 2026-11-29 — 품질 `osm_existing`, 지도는 기존 노선 옆으로 비켜 그린다 `line-offset`). 노선 단위로 그린 계획(신설·연장 노선 OSM 공사 선형이 있는 GTX-B·C)의 구간은 `plan:<계획>:<공용 노선>` 으로 따로(이름·색은 그 계획 첫 노선). 구간이 없으면 지도 변화 없음(정보 패널에만).
   - 노선 레코드가 아직 없는 계획(구상·계획 단계)은 `v_plan_shape` 선형과 `plan_station role=new` 역으로 그린다.
3. **지금 공사 중인 철도 노선·역은 어느 시점에도 보인다**(사용자 지시 2026-11-25): 연결 계획(new·extends)의 개통 목표 연도 전에는 현재 지도처럼 공사 중(굵은 점선, `line:<노선>:construction`)으로, 목표 연도부터 계획 선(개통 예정)으로 그린다. 계획과 묶이지 않은 공사 중 구간(병점기지선 연장부였던 것 등)은 모든 시점에 공사 중. 공사 중 노선의 역(계획 상태 역 포함)도 모든 시점에 보인다(0022·0024). OSM 공사 선형이 없는 공사 중 노선(수서광주선)은 그 노선을 신설·연장하는 공사 단계 계획(신설·연장 노선이 하나뿐)의 계획 선형으로 현재 지도·목표 전 시점에 공사 중으로 그린다(뷰 `v_line_plan_shape`, 0027 — 계획 선형의 `quality`·`odbl` 을 그대로). 폐역은 시점 지도에서 뺀다.
4. 표시 속성: 단계별 선 모양(시공 실선 / 설계 굵은 점선 / 그 전 가는 점선), 색 = 연장이면 기존 노선색, 공식색(`plan.color`, 출처 필수) 있으면 그 색, 아니면 단계 대표색(Q91 A). 선형 품질 schematic 은 "개략" 표시.
5. 역 위치는 현재 지도와 같은 점: 근사 좌표 역(`coord_basis` 있음)은 `mv_map_station` 의 노선 선형 스냅 점(저장 안 함, OSM 표기, 0022).
6. 여객 미취급(화물 전용) 운영 노선도 넣는다(`map_at_lines.passenger = false`, 화면은 회색 가는 선 — 현재 → 미래 전환 때 "폐선" 오해 방지, Q115 A, 0021).
7. 포함 범위 필터(Q88): 기본은 **개통 예정(기대 일정)이 있는 계획** + 공사 중 노선. 단계 필터(기본계획 이상 / 예비타당성 이상 / 전체)로 좁히거나 넓힌다. 휴면·폐기 제외.

### 6-2. 운행 노선 선형 `mv_service_geometry` (FR-WEB-029, 0026)

운행 노선은 선형을 갖지 않는다(철도 노선 ≠ 운행 노선). 지도 강조용으로 노선 선형에서 잘라 파생한다(물리화 뷰, `refresh_derived`).

1. 운행 노선의 철도 노선(`service_line`)마다 정차 패턴(모든 패턴 합)에 들어간 정거장을 **노선 순서**(`seq`, 같은 `branch` 끼리)로 정렬해 이웃한 두 역을 잇는다(패턴 순서가 아닌 노선 순서 — 분기 운행 노선도 맞게).
2. 두 역(점 = `mv_map_station`)이 같은 선형 조각 위(300 m 안)면 그 사이를 자르고(`mv_service_segment`), 다른 조각이면 두 조각을 가까운 끝까지 이어 붙인다. 조각이 없으면 두 역 근처 통로(역 사이 거리 25%, 최소 1 km) 안의 노선 선형, 그것도 없으면 직선(`approximate`, 흐리게).
3. 정차역이 하나도 없는 운행 노선의 철도 노선은 노선 선형 전체를 노선 상태(공사 중 등)로 — 단, 정차 패턴이 있는 운행 노선에서는 **운영 중이 아닌 노선(운행 예정 연장 — 1호선 연장 등)과 30km 이하의 짧은 노선(서지 않고 지나는 연결선)**만(0089, 2026-12-03 품질 검토 P-4: 소속 노선에 남아 있던 동해선 311km 가 KTX 경부선 강조에 통째로 들어갔다). 운영 중인 긴 노선은 정차역이 있어야 그 구간이 들어간다.
4. 공개 API `GET /v1/public/map/services/{id}.geojson` — 운행 노선·상태·approximate 별 MultiLineString. OSM 유래라 ODbL 표기.
5. 표시 색(Q127 A, 뷰 `v_service_color`, 0028): 운행 노선 `color`, 없으면 운행 노선의 철도 노선(`seq` 순) 중 색이 있는 첫 노선의 색(`color_basis = line`), 둘 다 없으면 null(지도 강조 기본색). 저장하지 않는다.

## 7. 검색

- `mv_search(entity_id, type, name, name_kind, chosung, code, area_codes, url_path, rank_boost)` + GIN trigram.
- 정확 일치 → 앞부분 → 포함 → trigram 유사도. 초성 질의는 `chosung`. 역번호는 정거장 `station_code`. 정거장 이름·별칭은 역(그룹) 결과로 모은다.
- 역 그룹은 종류를 가리지 않고 넣는다(0053 — 신호장·신호소·조차장 `operational`, 화물역 `freight` 도. 여객역 `station` 보다 가중치 2 낮게). 0044 에서 신호장 등이 정거장으로 통합된 뒤 공개 역 그룹 화면이 있는데 검색에서만 빠져 "문단신호장"이 누락으로 보였다(2026-11-29).

## 8. 검증 규칙 (Q46 A: 일단 구현, 운영하며 조정)

### 8-1. DB 제약

FK 전부, CHECK(코드값·좌표 범위·퍼지 날짜·범위·자기 참조 금지·첨부 형식), UNIQUE(노선 안 seq, 운행 노선 안 노선 seq, 패턴 코드).

### 8-2. Hard (위반 = 적용 거부)

| ID    | 규칙                                                                                                                                                                                        |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V-H01 | ~~큐레이션 개체는 `record_source`(field NULL) ≥ 1~~ — **폐지(0092, 2026-12-03)**: 출처 0개 허용. 공식 출처가 없는 개체는 품질 규칙 `X-no-official-source` 와 공개 사이트 "공식 출처 미확인" |
| V-H25 | 위키·지도 데이터(OSM) 종류의 출처는 레코드 출처·이름의 출처로 붙일 수 없다(참고 자료 — 위키는 외부 코드 문서 링크, OSM 은 OSM 대응)                                                         |
| V-H02 | `merge_into_id` 대상은 자신이 `merge_into_id` 를 갖지 않음, 대상 역은 미개통 정거장만 가진 역이 아님(운영 중 역이어야)                                                                      |
| V-H03 | 환승센터 반영 내역의 상위 계획은 kind transfer_center                                                                                                                                       |
| V-H04 | scope `line` 계획은 `plan_ref` ≥ 1 (station·facility 는 0 허용)                                                                                                                             |
| V-H05 | 정차 패턴 역 ≥ 2, 정차역(정거장)의 노선은 그 운행 노선의 철도 노선이어야 함(예외 플래그 허용)                                                                                               |
| V-H06 | `line.start/end_station_id` 는 그 노선의 정거장에 있어야 함                                                                                                                                 |
| V-H07 | `plan_geometry.via_station_ids` 역 존재·좌표 보유                                                                                                                                           |
| V-H08 | (0072 에서 정거장 V-H23 으로 — 역 그룹 좌표 칸이 없어짐)                                                                                                                                    |
| V-H09 | `successor_id` 순환 금지                                                                                                                                                                    |
| V-H10 | 퍼지 날짜 `closed ≥ opened`                                                                                                                                                                 |
| V-H11 | operating 이면 `closed` 없음                                                                                                                                                                |
| V-H12 | 삭제(소프트) 시 활성 행이 참조하면 거부하고 참조 목록 반환                                                                                                                                  |
| V-H13 | 정거장이 있는 역은 `own_status/own_opened/own_closed` 가 NULL                                                                                                                               |
| V-H14 | `merge_into_id` 가 있는 역은 정거장이 모두 미개통(under_construction·planned)                                                                                                               |
| V-H15 | 공개 첨부(`is_public`)의 문서는 `publishable`                                                                                                                                               |
| V-H16 | `plan_milestone` basis official·press 는 출처 필수                                                                                                                                          |
| V-H18 | `managed_by_id` 가 가리키는 역은 `korail_class = management`, 관리역 자신은 `managed_by_id` 없음(0031)                                                                                      |
| V-H19 | `line_station.branch_from_id`(갈라지는 정거장)는 같은 노선의 다른 지선(또는 본선) 정거장(0042)                                                                                              |
| V-H20 | `plan_line` 구간(시작·끝 정거장)은 그 노선의 서로 다른 정거장, 개량·선로 공용 구간은 시작·끝을 함께(0052)                                                                                   |
| V-H21 | 착공 전 노선(`status` 비움)은 신설·연장 계획 연결이 하나 이상(LG-2, 상태를 계획에서 계산)                                                                                                   |
| V-H22 | 대표가 아닌 안이 있는 계획은 대표 연결에 근거(출처 또는 메모)(LG-1)                                                                                                                         |
| V-H23 | 정거장 좌표 빌리기(`coord_same_as_id`)는 같은 역 그룹의 다른 정거장, 그 정거장은 자기 좌표가 있고 빌리지 않음(0072)                                                                         |
| V-H24 | 역 그룹 대표 정거장(`rep_line_station_id`)은 그 역 그룹의 정거장(0072)                                                                                                                      |

### 8-3. Soft (경고, 품질 대시보드)

| ID    | 규칙                                                                                                                                                                                                                                                                                      |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V-S01 | (없앰, 2026-11-29 — 위키는 보조 출처로 값만 쓰고 검수 목록으로 관리하지 않음. id 재사용 금지)                                                                                                                                                                                             |
| V-S02 | 운영 중 여객역인데 좌표 없음 / 시·도 미상                                                                                                                                                                                                                                                 |
| V-S03 | 좌표가 시·도 경계 밖(경계 데이터 확보 시)                                                                                                                                                                                                                                                 |
| V-S04 | 같은 노선 인접 역 거리 초과 또는 km 역행 — 상한: 양 끝이 고속열차(high_speed 운행 노선 정차 패턴) 정차역이면 80km, 고속·일반열차(intercity) 정차역이면 50km, 그 밖 30km. 거리 초과는 검수자가 맞다고 확인하면(`gap_confirmed_prev_id` = 그때의 앞 정거장) 빠진다. km 역행은 빠지지 않는다 |
| V-S05 | `order_confirmed=false`                                                                                                                                                                                                                                                                   |
| V-S06 | 동명 역 1km 이내 별개 역(병합 후보)                                                                                                                                                                                                                                                       |
| V-S07 | `checked_at` 1년 이상                                                                                                                                                                                                                                                                     |
| V-S08 | 단계 이력이 plan_listed 뿐인데 verified                                                                                                                                                                                                                                                   |
| V-S09 | 열차번호대 범위 겹침 — 번호 공간 공유를 확인하면 한쪽 내부 메모에 상대 id(2026-11-30)                                                                                                                                                                                                     |
| V-S10 | 철도 노선·계획 `color` 에 field 출처 없음                                                                                                                                                                                                                                                 |
| V-S11 | 미개통 계획(scope line)인데 기대 일정(개통 예정) 없음 — 미래 지도에 안 나옴                                                                                                                                                                                                               |
| V-S12 | 미래 지도 대상인데 선형이 schematic 뿐                                                                                                                                                                                                                                                    |
| V-S13 | 개통 예정이 지났는데 미개통(지연)                                                                                                                                                                                                                                                         |
| V-S15 | 역 그룹·시설의 도로명주소·지번주소 중 비어 있음(0050, 2026-11-29). 관리 앱 [주소 변환]으로 채운다                                                                                                                                                                                         |
| V-S16 | 출처가 출처 계열(상위 계층)을 가리키지 않음(0051)                                                                                                                                                                                                                                         |
| V-S17 | 지방자치단체 계열 출처인데 `region_code`(시·도) 없음(0051)                                                                                                                                                                                                                                |

이관 검수 목록(같은 틀, 07 문서): `X-milestone-auto`(기대 일정 출처 자동 선택, Q100 A) · `X-stage-override`(현재 단계 수동 지정) · `X-plan-abandoned-evidence`(stage_override = abandoned 인데 단계 이력에 폐기 항목 없음 — "폐기 근거 필요", Q101 A) · `X-service-dropped-stops`(운행 노선 `extra.dropped_stops` 의 정차역 중 아직 그 패턴에 그 역의 정차역이 없는 것, Q105 A) · `X-source-license-unknown`.

열차 단위 시간표 검수 목록(같은 틀, ST-37 — 2026-12-02. 오늘 유효하거나 앞으로 시작할 판만, entity = 운영기관, `action_ref` = 열차번호 → 관리 앱 열차 상세. 관리 앱 열차 목록의 "문제" 필터와 같은 조건): `X-trip-unresolved-stop`(정차의 자료 역명을 정거장으로 풀지 못함 — 판·원문 역명별 한 행, 정거장 별칭 source_raw 제안으로 해소, ST-33·ST-39) · `X-trip-no-service`(주 운행 노선 미배정 — 판·열차번호별, 운행 노선 대응표 보강) · `X-trip-no-number-range`(열차번호가 `v_trip_number_range` 에 없음) · `X-trip-coupling-candidate`(`v_trip_coupling_candidate` 쌍 중 `operator_train_relation` 으로 아직 기록하지 않은 것 — 관계를 적으면 빠짐, ST-9).

## 9. 삭제·복구·병합 (Q37 B → Q74 A)

1. 삭제 = **소프트 삭제**(`deleted_at`). 개체 행과 `entity` 행에 시각을 기록한다. id 는 영구 예약(다시 쓰지 않음).
2. 활성 행이 참조 중이면 삭제를 거부한다(V-H12).
3. 하위 관계 행(정거장·정차 패턴·반영 내역·단계 이력·첨부 등)은 지우지 않고 **부모와 함께 숨긴다**(뷰·API 가 부모의 `deleted_at` 으로 걸러냄). 복구하면 함께 돌아온다. 정거장은 독립 개체라 노선 삭제 시 함께 소프트 삭제 표시한다.
4. 공개 사이트·검색·파생 뷰·데이터 덤프에서 제외. 관리 앱 **휴지통**에서 보기·복구(`restore` op).
5. 영구 삭제(purge)는 관리자가 휴지통에서 명시적으로 할 때만(참조·감사 스냅샷은 남김).
6. 실재했던 개체는 삭제가 아니라 상태(`closed`·`abandoned`)로 둔다. 삭제는 잘못 만든 레코드·중복에만.
7. **역 병합**(merge_station): A → B. A 의 정거장을 B 아래로 옮기고(같은 노선이 이미 있으면 하나로 합침), A 를 가리키는 행(plan_station, transfer_center_station, event_target, external_ref, entity_name, record_source, entity_attachment)을 B 로, A 의 이름을 B 의 `entity_name(former)` 로, `id_redirect(A→B)`, A 는 소프트 삭제. 한 변경 묶음.

## 10. 기존 스키마 → 새 스키마 대응 요약

상세는 07 문서.

| 기존                                                             | 새                                                                                                                                                                      |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provenance.*`                                                   | `record_source` · `checked_at` · `provenance_note`                                                                                                                      |
| `*_source`                                                       | `record_source.field`                                                                                                                                                   |
| `aliases[]`                                                      | `entity_name`                                                                                                                                                           |
| `codes{}` · 보정 키                                              | `external_ref`(역 또는 정거장)                                                                                                                                          |
| `Station`(병합된 역 하나)                                        | `station`(대표 정보) + 정거장마다 `line_station`(상태·개통일·역번호·코드)                                                                                               |
| `Station.status/opened_at/closed_at`                             | 정거장으로(노선 없는 역은 `own_*`) — 다중 노선 역의 노선별 개통일은 Q95 A                                                                                               |
| `Station.transfer_group`                                         | 폐지(역 = 그룹)                                                                                                                                                         |
| `Line.region[]` · `operator_name`                                | `line_region` · `line_operator`                                                                                                                                         |
| `LineStation`                                                    | `line_station`(id `ls-…`)                                                                                                                                               |
| `Service.stop_patterns[].station_ids`                            | `stop_pattern_stop.line_station_id`                                                                                                                                     |
| `Plan.plan_refs` · `stage_history` · `related_plans` · `regions` | `plan_ref` · `plan_stage_event` · `plan_relation` · `plan_region`                                                                                                       |
| `Plan.line_ids` · `station_ids`                                  | `plan_line(role)` · `plan_station(role)` — 이관 기본 role: 노선 status operating → upgrades/extends 판단 목록, 그 밖 new / 역 operating → existing, 그 밖 new (07 문서) |
| `Plan.target_open`                                               | `plan_milestone(stage=opened)`                                                                                                                                          |
| `Plan.stage` · `areas`                                           | 뷰                                                                                                                                                                      |
| `PlanProgram`(id `national_rail_4`)                              | `plan_program`(id `pp-national-rail-4`)                                                                                                                                 |
| `TransferCenter`(id `tc-…`)                                      | `transfer_center`(id `xc-…`)                                                                                                                                            |
| `Event.*_ids` · `areas`                                          | `event_target` · `event_area`                                                                                                                                           |
| `TrainNumberRange.operator` · `RollingStock.operator`            | `operator_id`                                                                                                                                                           |
| `RouteMap.file`                                                  | `document`                                                                                                                                                              |
| `TimetableSummary` + 상세 JSON                                   | `timetable_set`(+ line_station_id) + `timetable_entry`                                                                                                                  |
| `geometry/plan-routes.yaml`                                      | `plan_geometry`                                                                                                                                                         |
| `overrides/osm-line-map.yaml`                                    | `line_osm_map`                                                                                                                                                          |
| `overrides/*`                                                    | 개체 열에 실체화                                                                                                                                                        |
| 수집기용 보정 파일                                               | `ingest` 설정                                                                                                                                                           |
| `docs/TERMINOLOGY.md`                                            | `glossary_term`                                                                                                                                                         |
| `own_record`·`own_file`·`build_artifact`·`load_meta`             | 폐지                                                                                                                                                                    |
