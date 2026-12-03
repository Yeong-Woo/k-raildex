# 자료 대조 화면 — 설계안 (2026-12-04)

외부 기준 자료(`ext`, `docs/design/external-reference-data.md`)와 도감 값이 엇갈릴 때 **사람이 고르는** 관리 앱 화면. 결정 근거는 `docs/todo-list/todo-261204.md`(2026-12-04 사용자 결정).

## 1. 왜

- 자료끼리 값이 엇갈리면 자동으로 고르지 않는다(EXT-6·EXT-7, D-8 주소, 역간거리, 개통일).
- 지금은 차이를 보고서(`docs/review/*.md`)로만 보고, 고치는 것은 스크립트로 했다. 사람이 화면에서 보고 고르게 한다.
- "도감 값이 맞다"는 판정도 남겨 다음 분기 대조에서 같은 차이를 다시 보지 않게 한다.

## 2. 결정(2026-12-04)

| 번호 | 항목      | 결정                                                                                                                                                           |
| ---- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DC-1 | 자리      | 관리 앱 검수 메뉴의 **새 화면 "자료 대조"**(`/compare`). 품질 화면·제안 대기열과 따로                                                                          |
| DC-2 | 대상      | 처음부터 모두: 주소(도로명·지번) · 거리(km) · 개통일 · 좌표 · 이름(외국어 이름 포함 — Q167 영어 이름 166칸도 여기서)                                           |
| DC-3 | 한 줄     | 개체 하나의 값 하나. 도감 값과 자료별 후보 값·출처를 나란히 보인다                                                                                             |
| DC-4 | 고르기    | 후보를 고르면 그 값 + 그 데이터셋 출처로 **변경 묶음**(도메인 적용기). 직접 입력도 할 수 있다(출처 고르기)                                                     |
| DC-5 | 도감 유지 | "도감 값 유지" 판정을 기록해 목록에서 뺀다. 다음 적재에서 **자료 값이 바뀌면** 다시 올린다                                                                     |
| DC-6 | 거리 기준 | 거리는 자료끼리 동등(고시·역키로정내역·역간거리·철도운행거리 어느 쪽도 우선하지 않음). 원인으로 설명되는 차이(순환선 시점·지선 분기·방향)는 목록에 올리지 않음 |

## 3. 데이터

### 3-1. 목록(뷰)

`ext.v_compare_item` — 한 행 = (값 종류, 개체 종류, 개체 id, 칸, 도감 값, 후보 목록 JSON). 값 종류별 뷰를 합친다.

| 값 종류 | 바탕                                                | 후보                                                        |
| ------- | --------------------------------------------------- | ----------------------------------------------------------- |
| address | `ext.v_station_compare`(address_road·address_jibun) | 대응한 기록의 값 — 자료끼리 값이 다르거나 도감 값과 다를 때 |
| coord   | `ext.v_station_compare`(geom, 300m 넘는 차이)       | 기록 좌표(표시만 — 좌표 출처는 그 자료)                     |
| name    | `ext.v_station_compare`(name_en·name_ja·name_zh_*)  | 기록 이름                                                   |
| km      | `ext.v_distance_compare`(원인 미상 차이)            | 자료의 누적 거리                                            |
| opened  | 철도역 정보 역연혁 사건(`ext.station_event`, 아래)  | 판정 규칙으로 고른 날짜와 사건 원문                         |

- 상태가 `ours_blank`(도감 칸이 비었고 후보 하나)인 것은 기계적으로 채우는 스크립트 몫이라 목록에 넣지 않는다 — 후보가 엇갈리거나 도감 값과 다른 것만.
- "도감 유지" 판정이 있고 후보 값의 지문이 판정 때와 같으면 뺀다(DC-5).

### 3-2. 판정 기록

```sql
CREATE TABLE ext.compare_decision (
  kind        text NOT NULL,          -- address · coord · name · km · opened
  entity_type text NOT NULL,
  entity_id   text NOT NULL,
  field       text NOT NULL,
  candidates_sha text NOT NULL,       -- 판정 때 후보 값(자료·값)의 지문 — 바뀌면 다시 올림
  decision    text NOT NULL CHECK (decision IN ('keep_ours')),
  note        text,
  decided_by  uuid,
  decided_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, entity_type, entity_id, field)
);
```

- 값을 고르는 쪽(DC-4)은 도감 사실을 바꾸므로 변경 묶음으로만 쓴다. 판정 기록은 도감 사실이 아니라 대조 상태라 `ext` 스키마에 둔다 — `ext.match` 의 사람 대응(method `manual`)과 같은 자리(EXT-2).
- 값을 고르면 같은 키의 판정 기록은 지운다(다음 대조에서 새 값 기준으로 다시 본다).

### 3-3. 역연혁 사건(D-20)

국가철도공단 철도역 정보(`src-kric-station-info`, 공공데이터 15067652)의 `역연혁` 칸을 (날짜·내용) 사건으로 풀어 둔다.

```sql
CREATE TABLE ext.station_event (
  dataset_id text NOT NULL,
  record_key text NOT NULL,
  seq        integer NOT NULL,
  event_date date,                    -- 일 단위가 아닌 날짜(1999.12)는 event_raw 만
  event_raw  text NOT NULL,
  kind       text,                    -- open · line_open · close · revive · rename · grade · other (변환 규칙)
  PRIMARY KEY (dataset_id, record_key, seq),
  FOREIGN KEY (dataset_id, record_key) REFERENCES ext.raw_record ON DELETE CASCADE
);
```

판정 규칙(2026-12-04 결정): 원 노선 정거장 = 첫 영업 시작 사건(영업개시·개업·정류장 설정), 다른 철도 노선 정거장 = "○○선 개통" 사건이 있을 때만. 폐지 뒤 부활·노선을 가를 수 없는 것은 채우지 않고 자료 대조로.

## 4. API

- `GET /v1/admin/compare?kind=&q=&page=` — 목록(값 종류별 건수 포함)
- `POST /v1/admin/compare/pick` — { kind, entity_type, entity_id, field, value, source_id, locator } → 변경 묶음 하나(적용기)
- `POST /v1/admin/compare/keep` — 판정 기록(`ext.compare_decision`)
- 목록 읽기는 뷰만. 쓰기 두 개 모두 관리 API(Cloudflare Access 뒤)

## 5. 화면

- 위: 값 종류 탭(건수) · 검색(개체 이름·id) · 시·도 · 자료
- 줄: 개체(링크) · 칸 · 도감 값(출처) · 후보들(자료 이름·값·출처, 지도 보기 — 좌표) · [이 값으로] · [도감 유지] · [직접 입력]
- 여러 줄 고르기 → 한 변경 묶음

## 6. 순서

1. 0006 마이그레이션(`ext.compare_decision`·`ext.station_event`·`ext.v_compare_item`) + 03 문서 4-17절
2. 철도역 정보 적재(`ext-load` 데이터셋 추가, 역연혁 풀기) → 개통일 채우기 스크립트(빈 칸 + 판정 규칙이 하나로 정한 것만)
3. API 두 개 + 시험
4. 관리 앱 화면 + E2E
