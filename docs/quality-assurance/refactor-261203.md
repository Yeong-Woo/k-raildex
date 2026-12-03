# 리팩터링 후보 — 2026-12-03

불필요한 스키마, 중복된 코드, 성능 병목을 찾은 결과다. 이 문서는 **발견 사항 목록**이고 코드는 고치지 않았다. 다른 세션이 항목별로 검토한 뒤 리팩터링한다.

- 조사일: 2026-12-03 · 브랜치 `feat/todo-261202`(커밋 `9a7a23d`) · 마이그레이션 0085 까지
- 대상: `apps/*`·`packages/*`·`tools/*` 의 TS/TSX/SQL 약 9만 9천 줄, 운영 DB(`raildex`, 127.0.0.1:5440)
- 운영 DB 에는 **읽기 전용 질의만** 했다(`default_transaction_read_only=on`). 쓴 것은 없다.

## 1. 요약

| 구분               | 높음 | 중간 | 낮음 | 합계 |
| ------------------ | ---- | ---- | ---- | ---- |
| 성능 병목(F)       | 2    | 3    | 3    | 8    |
| 불필요한 스키마(S) | 0    | 3    | 5    | 8    |
| 중복·죽은 코드(C)  | 0    | 5    | 5    | 10   |

먼저 볼 것 세 가지:

1. **F-1** — 데이터를 한 번 고칠 때마다 도는 `refresh_derived()` 가 약 40초 걸린다. 그중 34초가 구체화 뷰 `osm.mv_line_station_feature` 하나다. "공개 사이트 쓰기 반영 30초 이내"(Q52 A)를 넘는다.
2. **F-2** — 뷰 `v_train_trip` 이 조회할 때마다 `train_trip_stop` 103만 행을 전부 집계한다(약 0.4초). 운행 노선 상세·역 그룹 시간표·관리 앱 열차 목록이 모두 이 비용을 낸다.
3. **S-1** — Drizzle 스키마 정의(`packages/db/src/schema`, 1,768줄)를 실행 코드가 하나도 쓰지 않는다. 일치 시험만 쓴다. 지우려면 Q9(ORM = Drizzle) 결정을 바꿔야 하므로 **사용자 결정이 필요**하다.

심각도 기준 — **높음**: 확정 설계의 목표를 어기거나 사용자가 체감하는 지연 / **중간**: 유지 비용이 크거나 지울 양이 많음 / **낮음**: 정리.

## 2. 조사 방법과 한계

| 항목             | 방법                                                                                                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 갱신 시간        | `pgboss.job_common` 의 `refresh-derived` 876건(2026-11-25 ~ 12-02) 소요 시간, worker 로그, 구체화 뷰 14개의 정의 질의를 하나씩 `count(*)` 로 실행한 시간 |
| 질의 계획        | `EXPLAIN (ANALYZE)` — 열차 뷰 4가지 조회                                                                                                                 |
| 공개 API 시간    | `curl` 로 127.0.0.1:5101 의 27개 경로(프로세스 메모가 비어 있을 때의 첫 응답)                                                                            |
| 색인·통계        | `pg_stat_user_indexes`·`pg_stat_user_tables`·`pg_stats`·`pg_index`                                                                                       |
| 안 쓰는 개체     | DB 개체 이름(표·뷰·함수·열)을 소스 전체와 DB 정의(뷰·함수·트리거·제약·색인)에서 찾아 참조 수를 셈                                                        |
| 안 쓰는 내보내기 | `export` 한 이름이 저장소 전체(시험 포함)에 한 번만 나오는 것                                                                                            |
| 복붙 코드        | 정규화한 5줄·10줄 창의 해시 비교(자체 스크립트)                                                                                                          |

한계:

- `pg_stat_statements` 가 꺼져 있어(F-5) 질의별 누적 시간은 보지 못했다. 색인 사용 횟수는 통계를 초기화한 기록이 없어 DB 를 만든 뒤 누적값으로 봤다.
- 복붙 탐지 도구(jscpd)는 실행이 막혀 쓰지 못했다. 자체 스크립트는 **글자가 같은** 복붙만 잡는다. 구조가 같은 중복(C-1~C-4)은 파일을 읽어서 찾았으므로 빠진 것이 있을 수 있다.
- 관리 API 는 인증이 필요해 응답 시간을 재지 않았다. 관리 앱·공개 사이트의 렌더링 성능(묶음 크기·다시 그리기)도 보지 않았다.
- 여기 적은 줄 번호는 커밋 `9a7a23d` 기준이다.

## 3. 성능 병목(F)

### 높음

**F-1. `refresh_derived()` 가 40초 — 한 뷰가 34초**

- 근거: `refresh-derived` 작업 876건 평균 23.0초, 최대 108.8초. 최근 두 번은 42.1초·40.4초(worker 로그). 구체화 뷰 정의를 하나씩 실행한 시간은 아래와 같다.

  | 구체화 뷰                     | 행     | 시간(ms)   |
  | ----------------------------- | ------ | ---------- |
  | `osm.mv_line_station_feature` | 8,698  | **34,481** |
  | `mv_service_segment`          | 1,356  | 2,613      |
  | `mv_plan_shape_quality`       | 154    | 1,256      |
  | `mv_trip_path`                | 34,857 | 1,169      |
  | `mv_line_own_gap`             | 1      | 742        |
  | 나머지 9개                    | —      | 각 110~470 |

- 원인: `osm.v_line_station_feature_calc`(`packages/db/sql/0072_stop_geometry.sql:377`)가 정거장 2,332개와 `osm.feature` 9,564개를 `ST_DWithin(f.geom::geography, st.geom, radius_m)` 로 잇는다. `f.geom` 을 geography 로 바꿔 비교하므로 `osm_feature_geom_idx`(geometry GiST)를 쓰지 못하고 모든 쌍의 거리를 계산한다. 같은 조건이 `route_stop`·`line_stop`·`auto_name` 세 갈래에 되풀이되고, `line_stop` 갈래는 후보마다 `osm.v_line_way` 를 다시 훑는다.
- 영향: 변경 묶음을 반영한 뒤 검색·지도·관리 앱 목록(모두 구체화 뷰를 읽는다)에 40초 뒤에야 보인다. `REFRESH … CONCURRENTLY` 12개가 한 함수 안에서 차례로 돌아 그동안 연결 하나를 잡고 있다.
- 제안(순서대로, 앞의 것만으로도 대부분 해결된다):
  1. 거리 조건 앞에 geometry 경계 상자 조건을 둔다 — 예: `f.geom && ST_Expand(st.geom::geometry, radius_m / 88000.0)`(위도 38° 에서 경도 1° ≈ 88km 이므로 넉넉한 쪽). 정확한 판정은 지금의 `ST_DWithin(geography)` 를 그대로 둔다. 또는 `osm.feature ((geom::geography))` GiST 색인을 만든다.
  2. `refresh_derived()` 를 원인별로 나눈다. OSM 에서 나온 뷰(`osm.mv_line_station_feature`·`osm.mv_station_feature`·`osm.mv_line_geometry_kind`)는 OSM 수집, 정거장 좌표, `*_osm_map` 이 바뀔 때만 갱신하면 된다. `data_changed` NOTIFY 에 바뀐 개체 종류를 실어 worker 가 고르게 한다.
  3. 0066·0072 의 `refresh_derived()` 정의 순서(의존 관계)는 유지한다.
- 확인: 고친 뒤 정의 질의 시간과 `refresh-derived` 작업 시간을 다시 재고, 고치기 전후 `osm.mv_line_station_feature` 의 행이 같은지 비교한다(`EXCEPT` 양방향 0행).

**F-2. `v_train_trip` 이 조회마다 정차 103만 행을 집계**

- 근거(`EXPLAIN ANALYZE`): `ends` CTE 의 `GroupAggregate` 가 `train_trip_stop` 1,035,710행을 읽어 34,857행을 만든 뒤에야 조건을 건다.

  | 조회                                                        | 실행 시간 |
  | ----------------------------------------------------------- | --------- |
  | 운행 노선으로(`WHERE v.service_id = …`) — 없는 id 여도 같다 | 445ms     |
  | 역 그룹 발차(`train_trip_stop` → `v_train_trip`)            | 407ms     |
  | 관리 앱 목록(`ORDER BY train_no LIMIT 50`)                  | 425ms     |
  | `ends` 열을 쓰지 않는 조회(집계가 생략됨)                   | 8~16ms    |

- 공개 API 첫 응답: `services/:id` 1.01초, `stations/:id` 0.51초, `timetable/:station_id` 0.45초. 한 요청이 이 뷰를 두세 번 읽는다(`packages/domain/src/public/timetable.ts:155`·`176`·`470`, `packages/domain/src/admin-trains.ts:116`·`244`·`585`).
- 제안: 열차마다 한 번만 계산하면 되는 값(`first_ls`·`last_ls`·`first_sec`·`last_sec`·`stop_count`·`stop_ls_ids`)을 이미 열차 단위인 `mv_trip_path` 에 합치거나 같은 때(`refresh_trip_path()`)에 갱신하는 구체화 뷰로 뺀다. `v_train_trip` 은 그것을 `trip_id` 로 잇기만 한다. 시간표는 수집기만 쓰므로(Q98 A) 갱신 시점이 분명하다.
- 확인: `packages/domain/test/train-trip.test.ts`, 위 네 조회의 실행 시간, 뷰 결과 전후 비교.

### 중간

**F-3. 구체화 뷰와 표 27개에 계획 통계가 없다**

- 근거: 구체화 뷰 14개 가운데 `ANALYZE` 된 것은 `mv_search` 하나뿐이다. 표 27개(`operator`·`train_class`·`timetable_edition`·`source_document`·`source_group`·`plan_program*`·`entity_attachment` 등)는 `pg_stats` 에 행이 없다. 코드에서 `ANALYZE` 하는 곳은 `packages/importers/src/train/writer.ts:131` 한 곳이다.
- 영향: 계획기가 행 수를 어림해서 잡는다. 지금은 표가 작아 드러나지 않지만 F-1·F-2 처럼 뷰를 여러 겹 잇는 질의에서 나쁜 계획이 나올 수 있다.
- 제안: `refresh_derived()`·`refresh_trip_path()` 끝에 갱신한 구체화 뷰를 `ANALYZE` 하고, 마이그레이션 러너(`packages/db/src/migrate.ts`)와 이관·시드 끝에 `ANALYZE` 를 한 번 돌린다.

**F-4. 공개 지도·상세의 첫 응답이 느린 경로**

- 근거(메모가 비었을 때): `map/plans.geojson` 1.12초(19KB), `map/lines.geojson` 0.45초(2.4MB), `map/stops.geojson` 0.25초. 나머지 20개 경로는 0.2초 미만이다.
- `map/plans.geojson` 은 응답이 19KB 인데 1초가 넘으므로 `map_at_plans`·`v_plan_shape` 쪽 계산이 원인으로 보인다 — **계획은 확인하지 못했다.** `EXPLAIN` 부터 한다.
- `map/lines.geojson` 2.4MB 는 좌표 6자리(`ST_AsGeoJSON(…, 6)`)다. 5자리(약 1m)로 줄이거나 축척별 단순화를 검토한다. 화면에 차이가 없는지 확인이 필요하다.
- 응답은 판 단위로 메모되므로(`apps/api/src/public/public-cache.ts`) 데이터를 고친 직후의 첫 요청만 느리다. 우선순위는 F-1·F-2 뒤다.

**F-5. DB 설정이 기본값이고 질의 통계가 없다**

- 근거: `shared_buffers` 128MB, `work_mem` 4MB, `random_page_cost` 4, `shared_preload_libraries` 비어 있음(`pg_stat_statements` 는 설치만 가능한 상태).
- 제안: `docker/compose.dev.yml` 의 db 에 `pg_stat_statements` 를 켜고(재시작 필요 — 공개 사이트가 잠깐 끊기므로 **사용자와 시점을 정한다**), `shared_buffers`·`work_mem`·`random_page_cost`(SSD 면 1.1)를 서버 메모리에 맞춘다. 이후 병목 조사는 이 통계로 한다.

### 낮음

**F-6. 한 번도 쓰이지 않은 색인과 겹치는 색인**

- 겹침(지워도 되는 쪽):

  | 표             | 지울 색인                | 이유                                                                 |
  | -------------- | ------------------------ | -------------------------------------------------------------------- |
  | `line_station` | `line_station_line_idx`  | `line_station_seq_uniq` 와 열·조건이 같다                            |
  | `entity_name`  | `entity_name_entity_idx` | 유일 색인 `entity_name_entity_id_name_kind_lang_key` 의 앞 열과 같다 |
  | `external_ref` | `external_ref_code_idx`  | 유일 색인 `external_ref_system_code_entity_id_key` 의 앞 열과 같다   |

- 사용 0회(유일 제약용은 뺐다): `source_title_trgm_idx`(1,080kB), `osm.feature_member_member_idx`(624kB), `line_station_geom_idx`, `plan_name_trgm_idx`, `line_name_trgm_idx`, `line_station_code_idx`, `mv_map_stop_geom_idx`, `mv_map_station_geom_idx`, `event_date_idx`, `document_tsv_idx`, `document_sha_idx`, `document_parent_idx`, `train_number_range_range_idx`, `line_geometry_geom_idx`, `service_source_route_key`.
- 주의: trgm·tsv 색인은 표가 작아 계획기가 순차 읽기를 고른 것일 수 있다. 검색 기능이 그 색인을 전제로 하는지 본 뒤 지운다. 크기가 작아 얻는 것은 쓰기 비용과 정의 줄 수 정도다.

**F-7. 작은 참조 표를 뷰가 행마다 다시 읽는다**

- 근거: 순차 읽기 누적 — `ref_region`(16행) 105만 회, `ref_area`(8행) 14만 회, `mv_map_stop` 5만 8천 회, `line_station` 4만 2천 회, `line_operator` 3만 1천 회.
- 원인: `v_station_area`·`v_line_area` 등이 행마다 스칼라 하위 질의로 권역을 계산한다. 표가 작아 한 번은 싸지만 목록 한 번에 수천 번 돈다.
- 제안: F-1·F-2 뒤 `pg_stat_statements` 로 실제 비용을 보고 판단한다. 지금 고칠 근거는 약하다.

**F-8. `change_op` 이 51MB(17,434행)**

- `before`·`after` 에 개체 전체를 싣는다(합 29MB, 역 그룹·정거장 수정이 절반). 이력은 지우지 않는 자료이므로 **줄이지 않는다.** 표가 커지는 속도만 알아 둔다.

## 4. 불필요한 스키마(S)

### 중간

**S-1. Drizzle 스키마 정의를 실행 코드가 쓰지 않는다 — 사용자 결정 필요**

- 근거: `packages/db/src/schema/*.ts`(14개 파일 1,768줄)와 `createDb`(`packages/db/src/client.ts`)를 가져다 쓰는 곳이 `packages/db/test/drizzle-sync.test.ts` 뿐이다. `packages/domain`·`apps/api`·`apps/worker`·`packages/importers` 는 모두 `pg` 로 SQL 을 직접 쓴다. `@k-raildex/db` 에서 실제로 쓰는 것은 `migrate`·`seedReference`·`REGIONS`·`testing` 이다.
- 비용: 스키마를 바꿀 때마다 SQL·Drizzle·contracts·03 문서 네 곳을 고친다(CLAUDE.md 4절). Drizzle 쪽은 일치 시험을 통과시키는 것 말고 쓰임이 없다.
- 선택지: (A) Drizzle 정의·`drizzle-orm` 의존·일치 시험을 지우고 SQL + zod 계약만 둔다. (B) 그대로 두고 domain 의 질의를 차츰 Drizzle 로 옮긴다. (C) 그대로 둔다.
- Q9(ORM = Drizzle)와 2026-11-20 결정(Drizzle 은 타입 있는 쿼리용 정의)에 걸리므로 **지우기 전에 `docs/review` 질문으로 올린다.** 권고는 A 다 — 이관 뒤 8일 동안 쓴 곳이 생기지 않았다.

**S-2. 수집 스키마의 빈 표와 옛 시간표 수집의 찌꺼기**

| 개체                               | 상태                                                                                                        | 제안                                                    |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `ingest.match_rule`·`ingest.watch` | 0행. 읽고 쓰는 코드 없음(`packages/domain/src/references.ts:42` 의 무시 목록에만 나온다)                    | M9(08 문서) 예정 표다. 그대로 두되 문서에 "미구현" 표시 |
| `ingest.snapshot`                  | 826행 모두 옛 과제 `tago-timetable`(788)·`kric-train-ops`(38). 쓰는 함수(`upsertSnapshot`)를 부르는 곳 없음 | 행 삭제. 표는 M9 에서 쓸지 판단                         |
| `ingest.config`                    | 3행 모두 위 두 과제. 읽는 함수(`getConfig`·`requireConfig`)를 부르는 곳 없음                                | 행 삭제. 표는 위와 같이                                 |

- 0084 에서 옛 역별 시간표 표를 없앴는데 그 수집 과제의 설정·스냅샷 행이 남았다. 관련 죽은 코드는 C-5.

**S-3. `osm.feature_member` — 쓰기만 하고 읽지 않는다**

- 근거: 14,184행. 수집기(`packages/importers/src/osm/rail.ts:882`·`953`)가 매번 지우고 다시 넣는다. `SELECT` 하는 코드·뷰·함수가 없고 표와 색인의 조회 수가 0이다.
- 제안: 역 묶음(stop_area) 구성원을 쓰는 기능이 계획에 있는지 03 문서 0072 절에서 확인한다. 없으면 표·색인·수집 코드를 지운다. 있으면 문서에 "수집만 하고 아직 쓰지 않음"을 적는다.

### 낮음

**S-4. 쓰이지 않는 SQL 함수** — `trips_for_day_type`, `trips_on`. 뷰·함수·트리거·제약·색인·소스 어디에도 참조가 없다. 0075~0083 의 열차 시간표 작업에서 남은 것으로 보인다. `DROP FUNCTION`.

**S-5. 쓰는 곳이 없는 열**

- 소스에 이름이 한 번 이하로 나오는 열: `ingest.run.prompt_version`, `ingest.watch.next_check_at`·`keywords`, `ingest.snapshot.first_seen_run`, `confidence`, `feature_auto`, `changed_at`, `last_seen_at`, `multi_per_entity`.
- 날짜 네 칸(`*_from`·`*_to`·`*_precision`·`*_value`)은 적용기가 묶어서 다루므로 이름이 안 나오는 것이 정상이다 — 대상이 아니다.
- 열마다 어느 표의 것인지, M9 예정인지 확인한 뒤 판단한다. 대부분 `ingest` 스키마라 S-2 와 함께 본다.

**S-6. 쓰는 곳이 한 곳뿐인 뷰** — `v_map_stop_point`(`packages/domain/src/map.ts:117`), `v_stop_neighbor`(`stops.ts:146`), `osm.v_facility_way`(`map.ts:622`), `v_entity_code`(`public/network.ts:98`·`271`). 지울 것은 아니다. 뷰를 줄이려면 호출부에 합칠 수 있는 후보라는 뜻이다. `packages/domain/src/schema-graph.ts` 가 뷰 이름을 따로 적어 두므로 뷰를 지우면 거기도 고친다.

**S-7. 마이그레이션 85개에 같은 개체가 여러 번 다시 정의된다**

- 근거: `map_at_lines` 12번, `osm.v_line_way` 9번, `v_service_route`·`refresh_derived` 8번, `v_plan_shape` 7번, `map_at_stations` 6번. 전체 8,285줄.
- 영향: 지금 정의를 보려면 마지막 파일을 찾아야 하고(F-1 의 뷰는 0072, `refresh_derived` 도 0072), 시험용 템플릿 DB 를 만들 때 85개를 모두 적용한다.
- 제안: 운영 DB 가 하나뿐이므로 0001~0085 를 지금 스키마 한 벌(기준선)로 합칠 수 있다. `schema_migration` 을 다루는 방법과 "빈 DB 에 기준선 = 지금 운영 스키마"임을 `pg_dump --schema-only` 비교로 보장해야 한다. **위험이 있고 급하지 않다.** 하기 전에 사용자에게 묻는다.

**S-8. 초기 카탈로그가 코드에 있다** — `packages/domain/src/external-catalog.ts` 1,021줄 가운데 약 900줄이 외부 API 호출 주소·매개변수 자료(`API_CATALOG_SEED`)다. DB(`ingest.api_endpoint` 63행·`api_preset` 64행)에 이미 들어 있고 관리 앱에서 고친다. 시드 자료이므로 `packages/db` 의 시드(JSON)로 옮기면 domain 이 가벼워진다. "삭제한 항목은 되살리지 않는다"는 규칙은 유지한다.

## 5. 중복·죽은 코드(C)

글자가 같은 복붙은 적다(10줄 이상 4곳, 5줄 이상 31곳). 중복은 주로 "같은 일을 하는 두 벌"이다.

### 중간

**C-1. 열차 시간표 조회가 관리용·공개용 두 벌**

- `packages/domain/src/admin-trains.ts` 와 `packages/domain/src/public/timetable.ts`:
  - 역 그룹 발차 질의 — `admin-trains.ts:581-592` 와 `public/timetable.ts:465-478`. 조인·`EXISTS`(마지막 정차 제외)·정렬이 같고 다른 것은 판 조건(`edition_id = ANY` / `v_trip_current`)과 출력 모양(`REF()` JSON / 낱개 열)뿐이다.
  - 열차 상세의 정차 목록·경로 — `admin-trains.ts:320-345` 와 `public/timetable.ts:315-335`(11줄이 글자까지 같다).
  - `REF(…)`, 요일 구분(`dayTypesOf`), 방향(`dirOf`) 도우미.
- 위험: "발차 = 마지막 정차가 아닌 곳" 같은 규칙을 한쪽만 고치면 관리 앱과 공개 사이트가 달라진다. 주석도 "공개 역 시간표와 같은 규칙"이라고 적어 둘이 같아야 함을 전제한다.
- 제안: 질의를 만드는 함수 하나(판 조건을 인자로)와 행을 묶는 함수 하나로 합치고 두 쪽이 출력만 바꾼다. F-2 를 고칠 때 같이 한다.

**C-2. 지도 GeoJSON 조립이 관리용·공개용 두 벌**

- `packages/domain/src/map.ts`(734줄)와 `packages/domain/src/public/map.ts`(247줄): `currentMapStations`/`publicMapStations`, `currentMapLines`/`publicMapLines` 가 같은 구체화 뷰를 읽어 속성 목록만 조금 다르게 만든다. `v_line_plan_summary` 조인이 양쪽에 있다(`map.ts:69`, `public/map.ts:137`). `publicMapStations` 안에서도 현재·시점 두 갈래의 꼬리 코드가 같다(`public/map.ts:92`·`111`).
- `ST_AsGeoJSON(…)` + `json_build_object(properties)` 꼴이 domain 에 34곳, `FeatureCollection` 조립이 56곳이다.
- 제안: "행 → Feature" 와 "속성 SQL 조각"을 공용으로 두고 공개용은 관리용에서 열을 고르는 식으로 정리한다. `public/map.ts` 의 `header()`·저작권 표시는 그대로 둔다.

**C-3. 관리 앱 지도 화면마다 같은 바탕 자료를 따로 부른다**

- `/v1/admin/map/current-stations`·`current-lines` 를 부르는 `useQuery` 가 6개 파일에 되풀이된다: `EditMap.tsx:71`, `LineMapEditor.tsx:104`, `PlanGeometryEditor.tsx:268`, `EntityFocusMap.tsx:198`, `EditWorkspace.tsx:131`, `SatelliteCompare.tsx:91`. 질의 키가 같아 요청은 한 번이지만 옵션·레이어 붙이는 코드가 화면마다 있다.
- 제안: `useBaseMapData()` 훅과 바탕 레이어 붙이기 하나로 모은다. `docs/quality-assurance/qa-261203.md` 6절(같은 기능이 여러 화면에 나뉨)의 화면 통합을 할 때 함께 한다. 그 전에 따로 하면 두 번 고친다.

**C-4. 관리 앱·공개 사이트의 지도 기반 코드와 색이 나뉘어 있다**

- `packages/map` 이 있는데도 `apps/admin/src/map/useMap.ts`(195줄)와 `apps/web/src/components/map/map-canvas.tsx`(713줄)가 지도 만들기·소스/레이어 붙였다 떼기·경계 계산(`boundsOf`, `useMap.ts:120` ↔ `map-canvas.tsx:351`)을 각자 한다. 미래 지도도 `apps/admin/src/map/FutureMap.tsx`(406줄)와 `apps/web/src/components/map/future-map.tsx`(1,179줄) 두 벌이고 레이어 정의만 `packages/map` 을 같이 쓴다.
- 단계 색이 두 곳에 있다: `packages/ui/src/tokens.ts`(OKLCH, "값을 두 벌로 적지 않는다"고 적혀 있음)와 `packages/map/src/index.ts:21-35`(`STAGE_COLORS` 의 hex). `tokens.ts` 의 `STAGE_GROUP_LINE` 은 내보내기만 하고 쓰는 곳이 없다.
- 제안: (1) `boundsOf` 와 소스·레이어 붙이기를 `packages/map` 으로 옮긴다. (2) `STAGE_COLORS` 를 `tokens.ts` 의 `oklchToHex` 값에서 만들고 일치 시험을 둔다 — 색이 실제로 달라지는지 먼저 비교한다. (3) 미래 지도 두 벌을 합치는 것은 화면 요구가 달라(관리 = 누락 점검, 공개 = 열람) 이득이 작다. 하지 않는다.

**C-5. 옛 수집 뼈대가 통째로 죽은 코드**

- `packages/importers/src/core/http.ts`(204줄) — `ApiClient`·`ensureEndpoint`·`callsToday`·`backoffMs`·오류 클래스 등을 부르는 곳이 없다. 밖에서 쓰는 것은 `FetchLike` 타입뿐이다. 외부 API 호출은 `packages/domain/src/external-api.ts:1027`·`ops-refetch.ts:68`·`address.ts:99` 가 각자 `fetch` 로 한다.
- `packages/importers/src/core/snapshot.ts`(59줄)·`core/issues.ts`(29줄) — 부르는 곳 없음. `core/config.ts` 는 `setConfig` 만 이관 도구가 쓴다.
- `packages/importers/src/timetable/kric-xlsx.ts`(267줄) — `toDate` 하나만 `train/parse-ops.ts` 가 쓴다. 나머지(`normalizeKricXlsx`·`downloadKricXlsx` 등)는 시험(`test/kric-xlsx.test.ts`)만 쓴다. 0084 에서 없앤 옛 시간표용이다.
- 제안: `toDate`·`FetchLike`·`baseKey` 를 쓰는 쪽으로 옮기고 나머지와 그 시험을 지운다. M9 수집기를 만들 때 `ApiClient` 를 되살릴 계획이면 지우지 말고 08 문서에 적는다 — **어느 쪽인지 문서로 확인한다.** S-2 와 한 묶음이다.

### 낮음

**C-6. 빈 패키지** — `packages/api-client`(M4 WP 4.10)·`packages/mcp`(M9)는 `export {}` 두 줄이고 쓰는 곳이 없다. 예정 작업이므로 두되, 4.10 이 비어 있어서 관리 앱이 응답 타입을 손으로 적는다(`apps/admin/src/lib/api.ts` 와 각 화면의 `interface`). 4.10 을 하거나 로드맵에서 내린다.

**C-7. 이관 도구** — `packages/migrate-legacy`(`src` 약 3,900줄)와 `apps/api/src/public/compare-legacy.ts`(359줄, `pnpm public:compare`)는 2026-11-25 교체 뒤 쓸 일이 없다. `REGIONS`·`setConfig`·`cleanName` 으로 다른 패키지와 얽혀 있어 스키마를 바꿀 때마다 타입 검사에 걸린다. 보관할지(작업 공간에서 빼고 `docs/legacy` 로) 지울지 **사용자에게 묻는다.** `id_redirect` 표와 그 조회는 운영 기능이므로 대상이 아니다.

**C-8. 쓰지 않는 내보내기 135개** — `packages/contracts` 57개, `packages/db` 55개(S-1 의 Drizzle 표), `apps/web/src/lib/data.ts` 의 타입 12개(`Areas`·`Home`·`SearchResult`·`Timetable`·`PlanDetail` 등), `packages/ui/src/tokens.ts` 3개(`breakpoints`·`FacilityStatus`·`STAGE_GROUP_LINE`), `apps/admin/src/map/EditWorkspace.tsx` 의 `LINE_MAP_MODES`, `packages/migrate-legacy/src/transform/timetable.ts` 의 `tagoStationMap`. contracts 는 계약의 공개 면이라 남겨도 된다. `knip` 을 개발 의존성으로 넣어 `pnpm lint` 에 붙이면 다시 쌓이지 않는다(의존성 추가는 사용자 확인).

**C-9. 작은 복붙**

| 위치                                                                                                | 내용                                 |
| --------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `apps/web/src/app/api/map/[kind]/route.ts:41` ↔ `apps/web/src/app/api/map/service/[id]/route.ts:21` | 상류 응답 머리글 전달 8줄            |
| `packages/domain/src/applier.ts:1260` ↔ `packages/domain/src/revert.ts:59`                          | 비교용 `normalize`(키 정렬) 함수 8줄 |
| `packages/domain/src/external-catalog.ts:169`·`188`·`251`, `653`·`709`·`730`                        | 카탈로그 항목(S-8 로 함께 해결)      |
| `packages/domain/src/osm-objects.ts:530` ↔ `555`, `768-778` ↔ `796-802`                             | 후보 거리 질의가 표만 바꿔 두 번     |
| `packages/importers/src/cli.ts:94` ↔ `packages/migrate-legacy/src/cli.ts:23`                        | `DATABASE_URL` 로 연결 열기          |
| `packages/contracts/src/entities/rolling-stock-range.ts:42` ↔ `train-number-range.ts:28`            | `service_ids`·`line_ids` 칸 정의     |

**C-10. 파일이 너무 큰 것** — `packages/domain/src/external-api.ts`(1,588줄, 내보내기 75개), `apps/admin/src/map/PlanGeometryEditor.tsx`(1,362줄), `packages/domain/src/applier.ts`(1,269줄), `apps/admin/src/pages/External.tsx`(1,199줄), `apps/web/src/components/map/future-map.tsx`(1,179줄), `packages/importers/src/osm/rail.ts`(1,122줄). 동작을 바꾸지 않고 주제별로 나누는 일이다. 다른 항목을 고치며 그 파일을 건드릴 때만 한다.

## 6. 권장 순서

| 순서 | 항목                       | 이유                                                               | 크기 |
| ---- | -------------------------- | ------------------------------------------------------------------ | ---- |
| 1    | F-1 의 1번(경계 상자 조건) | 마이그레이션 하나로 갱신 40초 → 수 초. 결과가 같은지 비교하기 쉽다 | 작음 |
| 2    | F-3                        | 함수 두 개에 `ANALYZE` 추가. 1번과 같은 마이그레이션에 넣는다      | 작음 |
| 3    | F-2 + C-1                  | 열차 뷰와 그것을 읽는 두 벌의 코드를 함께 고친다                   | 중간 |
| 4    | S-2 + S-4 + C-5            | 옛 시간표 수집의 찌꺼기(행·함수·코드)를 한 번에 지운다             | 작음 |
| 5    | F-6, S-3                   | 색인·표 정리. 4번과 같은 마이그레이션에 넣을 수 있다               | 작음 |
| 6    | F-1 의 2번(갱신 나누기)    | 1번 뒤에도 느리면 한다                                             | 중간 |
| 7    | C-2, C-4 의 1·2번          | domain 지도 조립과 `packages/map` 정리                             | 중간 |
| —    | S-1, S-7, C-7, F-5         | **사용자 결정 뒤** 진행                                            | —    |
| —    | C-3                        | QA 6절의 화면 통합과 함께                                          | —    |

## 7. 사용자 결정이 필요한 것

진행하는 세션이 `docs/review/notes.md` 에 적고 라운드 질문으로 올린다.

1. **S-1** Drizzle 정의를 지울 것인가(Q9 변경). 권고: 지운다.
2. **S-7** 마이그레이션 0001~0085 를 기준선 하나로 합칠 것인가. 권고: 지금은 하지 않는다.
3. **C-7** `packages/migrate-legacy`·`compare-legacy.ts` 를 지울 것인가 보관할 것인가. 권고: 작업 공간에서 빼고 git 이력에 맡긴다.
4. **C-5·S-2·S-3** M9 수집기에서 `ApiClient`·`ingest.snapshot`·`ingest.config`·`osm.feature_member` 를 쓸 계획인가. 08 문서에 답이 있으면 묻지 않는다.
5. **F-5** DB 설정을 바꾸려면 db 컨테이너를 다시 띄워야 한다(공개 사이트가 잠깐 끊긴다). 시점.
6. **C-8** `knip` 의존성 추가.

## 8. 진행하는 세션에게

- 이 문서의 수치와 원인은 2절의 방법으로 확인한 것이다. "~로 보인다"·"확인하지 못했다"고 적은 곳(F-4 의 원인, F-6 의 trgm 색인, S-5 의 열별 소속)은 고치기 전에 직접 확인한다.
- 스키마를 바꾸는 항목은 **새 마이그레이션 파일(0086~)**로 한다. 이미 적용된 파일은 고치지 않는다. contracts·Drizzle 정의(S-1 결정 전까지)·`docs/03-data-model.md` 를 함께 고친다.
- 뷰를 고칠 때는 결과가 그대로인지 먼저 보장한다 — 고치기 전 결과를 임시 표에 떠 두고 `EXCEPT` 양방향으로 비교하거나 `packages/db/test/views.test.ts`·`packages/domain/test/lg-views.test.ts`·`train-trip.test.ts` 에 사례를 더한다.
- 운영 DB(`raildex`)에서 시간을 잴 때는 읽기 전용으로 한다. 마이그레이션 적용과 `pnpm stack:up` 은 사용자가 요청할 때만 한다.
- 브랜치는 `main` 이 아닌 곳에서, 항목(또는 6절의 묶음)마다 커밋을 나눈다. 완료 기준은 `pnpm check`·`pnpm lint`·`pnpm test` 통과다.
- 동작을 바꾸지 않는 것이 원칙이다. 리팩터링하다 버그를 찾으면 따로 커밋하고 `docs/quality-assurance/qa-261203.md` 의 관련 항목과 겹치는지 본다(P-2 역 그룹 시간표의 정거장 귀속은 C-1 과 같은 코드다).
