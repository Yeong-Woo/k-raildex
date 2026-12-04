# 확보 자료 목록 (파일·API) — 출처 등록부 초안

> 2026-12-04 정리. 지금까지 **파일로 내려받거나 API 로 받은** 공식 자료의 목록. 한 줄 = 자료 하나(제공기관·자료·판).
> **파일과 API 가 같은 결과면 한 줄로 센다**(받은 방식 = "파일·API"). 같은 API 서비스의 서로 다른 오퍼레이션은 내용이 다르면 따로 센다.
> 이 목록은 그 자체로 출처 등록부다 — 각 줄은 DB `source`(출처) 레코드 하나에 대응하고, "출처 id" 가 비어 있는 줄은 아직 출처 레코드가 없는 것(등록 후보).
> 뉴스·보도자료·기관 누리집 개별 페이지(출처 레코드 약 630건)는 파일·API 로 확보한 자료가 아니라 여기서 뺐다. 위키·OSM 은 출처가 아니라 참고 자료다(C-2) — OSM 은 지도 자료라 마지막 절에 따로 적었다.

## 0. 요약

| 묶음                        | 자료 수 | 받은 방식                     |
| --------------------------- | ------: | ----------------------------- |
| A. 역·노선·거리·코드 데이터 |      58 | 파일 29 · API 8 · 파일·API 21 |
| B. 시간표·운행              |      22 | 파일 12 · API 6 · 파일·API 4  |
| C. 계획·고시 원문           |      23 | 파일                          |
| D. 국가철도공단 사업 자료   |       2 | 파일(누리집 수집)             |
| E. 법령                     |       8 | API·관보                      |
| F. 지도·공간                |       4 | API·파일                      |
| **합계**                    | **117** |                               |

위치 약어: `ROD` = `docs/raw-open-data/` · `ROA` = `docs/raw-open-api/`(`results/2026-12-03·04/` = 호출 결과 JSON) · `RKT` = `docs/raw-korail-timetable/` · `RG` = `docs/raw-gosi/` · `RKF` = `docs/raw-kr-file/` · `ext:` = DB `ext.dataset`(외부 기준 자료, 원본 행 보관) · `tte:` = DB 시간표 판(`timetable_edition`) · "이관" = 기존 시스템(future-rail-db)에서 출처 레코드만 옮겨 왔고 원본 파일은 여기 없음. 모든 로컬 폴더는 git 제외(`.git/info/exclude`).

## A. 역·노선·거리·코드 데이터

### A-1. 국가철도공단 (공공데이터포털 파일 데이터 — 파일 = odcloud API 같은 내용)

|   # | 자료                      | 받은 방식 | 기준일·받은 날                   | 위치                                                                    | 출처 id                                                                       |
| --: | ------------------------- | --------- | -------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
|   1 | 철도역 정보               | 파일·API  | 파일 2025-07-11 · API 2026-12-04 | 이관 · `ROA/results/2026-12-04` · `ext:odcloud-kr-railway-station-info` | `src-kric-station-info`                                                       |
|   2 | 수도권1호선 역위치        | 파일·API  | 2026-10-22                       | `ROD` · `ext:odcloud-kr-seoul1-location`                                | `src-kr-seoul1-location`                                                      |
|   3 | 수도권5호선 역위치        | 파일·API  | 2026-10-13                       | `ROD` · `ext:odcloud-kr-seoul5-location`                                | `src-kr-seoul5-location`                                                      |
|   4 | 수도권9호선 역위치        | 파일·API  | 2026-10-27                       | `ROD` · `ext:odcloud-kr-seoul9-location`                                | `src-kr-seoul9-location`                                                      |
|   5 | 부산1호선 역위치          | 파일·API  | 2026-11-11                       | `ROD` · `ext:odcloud-kr-busan1-location`                                | `src-kr-busan1-location`                                                      |
|   6 | 신분당선 역위치           | 파일·API  | 2026-12-03                       | `ROD` · `ext:odcloud-kr-sinbundang-location`                            | `src-kr-sinbundang-location`                                                  |
|   7 | 신분당선 역간거리         | 파일·API  | 2026-12-03                       | `ROD` · `ext:odcloud-kr-sinbundang-distance`                            | `src-kr-sinbundang-distance`                                                  |
|   8 | 서울교통공사 역간거리     | 파일·API  | 2026-12-03                       | `ROD` · `ext:odcloud-kr-seoul-metro-station-distance`                   | `src-kr-seoul-metro-station-distance`                                         |
|   9 | 코레일 역간거리           | 파일·API  | 2025-12-31                       | `ROD` · `ext:odcloud-kr-korail-station-distance`                        | `src-kr-korail-station-distance`                                              |
|  10 | 코레일 지하철 주소데이터  | 파일·API  | 2026-06-30 판 · 2026-11-03 판    | `ROD` · `ext:odcloud-kr-korail-metro-address`                           | `src-kr-korail-station-address` · `src-kr-korail-metro-address-2026-11-03`    |
|  11 | 부산교통공사 주소데이터   | 파일·API  | 2026-06-30 판 · 2026-11-05 판    | `ROD` · `ext:odcloud-kr-busan-address`                                  | `src-kr-station-address-15041101` · `src-kr-busan-transit-address-2026-11-05` |
|  12 | 대구교통공사 주소데이터   | 파일·API  | 2026-09-07                       | `ROD` · `ext:odcloud-kr-daegu-address`                                  | `src-kr-daegu-transit-address`                                                |
|  13 | 철도 용어 사전            | 파일·API  | 2025-06-30                       | `ROD` · `ext:odcloud-kr-rail-dictionary`                                | `src-kr-rail-dictionary`                                                      |
|  14 | 철도 유휴부지             | 파일·API  | 2026-09-28                       | `ROD` · `ext:odcloud-kr-idle-land`                                      | (없음)                                                                        |
|  15 | 자기부상 주소데이터       | 파일      | 2026-06-30                       | 이관                                                                    | `src-kr-station-address-15041095`                                             |
|  16 | 부산김해경전철 주소데이터 | 파일      | 2026-06-30                       | 이관                                                                    | `src-kr-station-address-15041096`                                             |
|  17 | 대전1호선 주소데이터      | 파일      | 2026-06-30                       | 이관                                                                    | `src-kr-station-address-15041106`                                             |
|  18 | 인천교통공사 주소데이터   | 파일      | 2026-06-30                       | 이관                                                                    | `src-kr-station-address-15041109`                                             |
|  19 | 수도권9호선 주소데이터    | 파일      | 2026-06-30                       | 이관                                                                    | `src-kr-station-address-15041129`                                             |
|  20 | 우이신설 주소데이터       | 파일      | 2026-06-30                       | 이관                                                                    | `src-kr-station-address-15041130`                                             |
|  21 | 수도권1호선 역간거리      | 파일      | —                                | 이관                                                                    | `src-kr-metro1-station-distance`                                              |
|  22 | 인천1호선 역간거리        | 파일      | —                                | 이관                                                                    | `src-kr-incheon1-station-distance`                                            |
|  23 | 인천2호선 역간거리        | 파일      | —                                | 이관                                                                    | `src-kr-incheon2-station-distance`                                            |
|  24 | 에버라인 역간거리         | 파일      | —                                | 이관                                                                    | `src-kr-everline-station-distance`                                            |
|  25 | 의정부경전철 역간거리     | 파일      | —                                | 이관                                                                    | `src-kr-uijeongbu-station-distance`                                           |

### A-2. 국가철도공단 철도산업정보센터(레일포털 KRIC)

|   # | 자료                                                | 받은 방식 | 기준일·받은 날 | 위치                                              | 출처 id                          |
| --: | --------------------------------------------------- | --------- | -------------- | ------------------------------------------------- | -------------------------------- |
|  26 | 역사별 정보(convenientInfo/stationInfo)             | API       | 2026-12-03     | `ROA/results` · `ext:kric-station-info`           | `src-kric-api-station-info`      |
|  27 | 역사별 환승정보(stationTransferInfo)                | API       | 2026-12-03     | `ROA/results` · `ext:kric-station-transfer-info`  | (없음)                           |
|  28 | 도시철도 전체노선정보(trainUseInfo/subwayRouteInfo) | API       | 2026-12-03     | `ROA/results` · `ext:kric-subway-route-info`      | `src-kric-route-info`            |
|  29 | 운영기관·역사 코드정보                              | 파일      | 2026-11-01     | `ROA/KRIC_운영기관_역사_코드정보_2026.11.01.xlsx` | (없음)                           |
|  30 | 전국 도시광역철도 역사정보(파일데이터 id=1294)      | 파일      | 2026-07-01     | 이관                                              | `src-kric-file-station-all`      |
|  31 | 수도권 호선별 역명(파일데이터 id=1, 25종)           | 파일      | 2026-01-14     | 이관                                              | `src-kric-file-seoul-line-names` |
|  32 | 도시광역철도 노선정보(표준데이터)                   | 파일      | 2026-06-30     | 이관                                              | `src-kric-metro-line-info`       |
|  33 | 전국도시철도역사정보 표준데이터                     | 파일      | 2026-06-30     | `ROD/전체_도시철도역사정보_20260630.xlsx`         | `src-kric-station-std`           |
|  34 | RAFIS 역 정보                                       | 파일      | 2025-11-05     | 이관                                              | `src-kric-rafis-station`         |

### A-3. 한국철도공사

|   # | 자료                                                  | 받은 방식 | 기준일·받은 날    | 위치                                          | 출처 id                                    |
| --: | ----------------------------------------------------- | --------- | ----------------- | --------------------------------------------- | ------------------------------------------ |
|  35 | 역 위치 정보                                          | 파일·API  | 2024-04-01        | `ROD` · `ext:odcloud-korail-station-location` | `src-korail-station-location`              |
|  36 | 화물역 현황                                           | 파일·API  | —                 | `ROD` · `ext:odcloud-korail-freight-stations` | `src-data-go-korail-freight-stations`      |
|  37 | KTX 노선별 역정보                                     | 파일·API  | 2025-11-21        | 이관 · `ext:odcloud-korail-ktx-stations`      | `src-korail-ktx-stations`                  |
|  38 | 철도물류기지 현황                                     | 파일·API  | —                 | `ROD` · `ext:odcloud-korail-logistics-bases`  | (없음)                                     |
|  39 | 역 운영현황 및 영업거리                               | 파일·API  | —                 | `ROD` · `ext:odcloud-korail-station-status`   | (없음)                                     |
|  40 | 철도 용어해설                                         | 파일·API  | 2016-11-13        | `ROD` · `ext:odcloud-korail-rail-terms`       | `src-korail-rail-terms`                    |
|  41 | 철도운행거리(강릉선·경부고속선·호남고속선·전라선 4종) | 파일·API  | 전라선 2024-01-30 | `ROD` · `ext:odcloud-korail-distance-*`       | (없음)                                     |
|  42 | 철도운영정보 — 노선정보                               | 파일      | 2024-09-01        | 이관                                          | `src-korail-line-info`                     |
|  43 | 철도운영정보 — 역키로정내역                           | 파일      | 2024-12-31        | 이관                                          | `src-korail-station-kilo`                  |
|  44 | 역무열차종 정보                                       | 파일      | 2025-10-28        | 이관                                          | `src-korail-train-class`                   |
|  45 | 도시광역철도 노선정보                                 | 파일      | 2026-02-28        | 이관                                          | `src-korail-metro-line-info-2026-02-28`    |
|  46 | 도시·광역철도 역사정보                                | 파일      | 2024-12-31        | 이관                                          | `src-korail-metro-station-info-2024-12-31` |
|  47 | 광역철도 역명 다국어 표기 목록                        | 파일      | —                 | 이관                                          | `src-korail-metro-station-names`           |
|  48 | 화물정보 — 화차 데이터(화차계중측정)                  | 파일      | 2025-11-07        | 이관                                          | `src-korail-freight-wagon-weighing`        |
|  49 | 화물적하작업                                          | 파일      | 2025-11-07        | 이관                                          | `src-korail-freight-worklines`             |

### A-4. 국토교통부 · TAGO

|   # | 자료                                                             | 받은 방식 | 기준일·받은 날 | 위치                                                                           | 출처 id                   |
| --: | ---------------------------------------------------------------- | --------- | -------------- | ------------------------------------------------------------------------------ | ------------------------- |
|  50 | 도시철도 노선(getUrbanRailwayLine)                               | API       | 2026-12-03     | `ROA/공공데이터포털 국토교통부 도시철도 노선` · `ext:molit-urban-railway-line` | (없음)                    |
|  51 | 도시철도 전체노선                                                | 파일      | 2026-04-02     | `RG/future-rail-db/src-molit-metro-lines`                                      | `src-molit-metro-lines`   |
|  52 | 수도권 도시철도 급행노선                                         | 파일      | 2026-06-17     | `RG/future-rail-db/src-molit-metro-express`                                    | `src-molit-metro-express` |
|  53 | 철도역 빠른 환승 정보                                            | 파일      | 2025-09-23     | 이관                                                                           | `src-molit-transfer`      |
|  54 | TAGO 지하철정보 — 키워드 역 목록                                 | API       | 2026-12-03     | `ROA` · `ext:tago-subway-station-list`                                         | `src-tago-subway`         |
|  55 | TAGO 열차정보 — 도시 코드·시·도별 기차역·차량 종류(3 오퍼레이션) | API       | 2026-12-03     | `ROA` · `ext:tago-train-*`                                                     | (없음)                    |

> 50·51 은 이름이 비슷하지만 같은 자료인지 확인하지 않았다(행 수·열 비교 필요) — 따로 셌다.

### A-5. 지방 운영기관 · 서울 열린데이터광장

|   # | 자료                                        | 받은 방식 | 기준일·받은 날 | 위치                                    | 출처 id                  |
| --: | ------------------------------------------- | --------- | -------------- | --------------------------------------- | ------------------------ |
|  56 | 서울교통공사 노선별 지하철역 정보(OA-15442) | API       | 2026-12-01     | `ROA` · `ext:seoul-open-subway-station` | `src-seoul-open-oa15442` |
|  57 | 서울시 역사마스터 정보(OA-21232)            | API       | —              | 이관                                    | `src-seoul-open-oa21232` |
|  58 | 서울교통공사 역간거리 및 소요시간(OA-12034) | 파일      | —              | 이관                                    | `src-seoul-open-oa12034` |

추가로 출처 레코드만 있는 지방 운영기관 파일 자료(이관, 원본 없음): 서울교통공사 역주소 및 전화번호(OA-12035, `src-seoul-open-oa12035`) · 지하철개통정보(OA-13317, `src-seoul-open-oa13317`) · 건물정보(`src-fac-d369f9bf04`) · 부산교통공사 노선운영정보(`src-busan-line-ops`)·역간 거리 및 소요시간(`src-busan-transit-station-distance`) · 대구교통공사 역간거리(`src-daegu-transit-station-distance`) · 대전교통공사 역간 소요시간 거리 요금(`src-daejeon-transit-station-distance`) · 한국교통안전공단 철도운영기관 현황(`ROD`, 2022-06-20, 출처 없음). 이 8건은 A 묶음 수(58)에 넣지 않았다 — 넣으면 66.

## B. 시간표·운행

|   # | 자료                                                                                                                | 받은 방식 | 기준일                | 위치                                                                                     | 출처 id                                          |
| --: | ------------------------------------------------------------------------------------------------------------------- | --------- | --------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------ |
|   1 | 한국철도공사 KTX 시간표(2026.11.1 개정)                                                                             | 파일      | 2026-11-01            | `RKT` · `tte:korail-korail-ktx-20261101`                                                 | `src-korail-timetable-ktx-2026-11-01`            |
|   2 | 한국철도공사 일반열차 시간표(2026.11.1 개정)                                                                        | 파일      | 2026-11-01            | `RKT` · `tte:…intercity-20261101`                                                        | `src-korail-timetable-general-2026-11-01`        |
|   3 | 한국철도공사 일반열차 시간표(2026.9.1)                                                                              | 파일      | 2026-09-01            | 이관                                                                                     | `src-korail-timetable-general-2026-09-01`        |
|   4 | 한국철도공사 관광열차 시각표                                                                                        | 파일      | 2026-09-01            | `RKT` · `tte:…tourist-20260901`                                                          | `src-korail-timetable-tourist-2026-09-01`        |
|   5 | 한국철도공사 ITX-청춘 열차시각표                                                                                    | 파일      | 2026-02-28            | 이관                                                                                     | `src-korail-timetable-itx-cheongchun-2026-02-28` |
|   6 | 한국철도공사 광역전철 시간표(노선별 파일 — 1호선·경의중앙선·경춘선·수인분당선·안산과천선·대경선·동해선·경인선 급행) | 파일      | 2026-05-26~09-01      | `RKT`(10개) · `tte:…metro-diagram-20260901`                                              | `src-korail-metro-diagram-2026-09-01`            |
|   7 | 한국철도공사 도시광역철도 운행정보                                                                                  | 파일      | 2026-05-31            | 이관 · `tte:korail-korail-metro-20260531`                                                | `src-korail-metro-train-ops-2026-05-31`          |
|   8 | 한국철도공사 동해남부선 운행시간표(평일상행)                                                                        | 파일      | —                     | `ROD`                                                                                    | (없음)                                           |
|   9 | 한국철도공사 열차운행정보 API(B551457/run/v2 — 코드·운행정보·운행계획)                                              | API       | 2026-12-03            | `ROA/results` · `ext:korail-run-codes`                                                   | `src-korail-run-api`                             |
|  10 | 레일포털 역사별 운행시각표(stationTimetable)                                                                        | API       | 2026-12-03            | `ROA/results`(역 3,324회 호출)                                                           | `src-kric-api-station-timetable`                 |
|  11 | 레일포털 열차별 운행시각표(subwayTimetable)                                                                         | API       | 2026-12-03            | `ROA/results`                                                                            | (없음)                                           |
|  12 | 레일포털 열차별 운행시각표 급행(subwayTimetableExp)                                                                 | API       | 2026-12-03            | `ROA/results`                                                                            | (없음)                                           |
|  13 | 레일포털 표준데이터 운행정보(파일데이터 id=900·6·14)                                                                | 파일      | 2022-04-27~2026-06-25 | 이관 · `tte:` 5개 판(부산김해·우이신설·남서울·김포골드·대전)                             | `src-kric-file-train-ops`                        |
|  14 | 서울교통공사 서울 도시철도 열차운행시각표                                                                           | 파일·API  | 2026-09-14            | `ROD` · `ROA/results` · `tte:seoul-metro-…-20260914`                                     | `src-seoul-metro-timetable-2026-09-14`           |
|  15 | 신분당선 도시철도운행정보(네오트랜스)                                                                               | 파일      | 2026-09-30            | `ROD` · `tte:neotrans-…-20260930`                                                        | `src-neotrans-train-ops-2026-09-30`              |
|  16 | 인천교통공사 1호선 열차운행시각표(평일·휴일×상·하선)                                                                | 파일·API  | 2025-04-12            | `ROD`(4) · `ROA/results`(4) · `tte:incheon-…-20250412`                                   | `src-incheon-transit-line1-timetable-2025-04-12` |
|  17 | 인천교통공사 2호선 열차운행시각표(평일·휴일×상·하선)                                                                | 파일·API  | 2025-04-12            | `ROD`(4) · `ROA/results`(4)                                                              | (없음)                                           |
|  18 | 대구교통공사 1·2·3호선 열차시각표(상·하선)                                                                          | 파일·API  | 2026-10-22            | `ROD`(6) · `ROA/results`(5) · `tte:daegu-…-20261022`                                     | `src-daegu-transit-timetable-2026-10-22`         |
|  19 | 광주교통공사 열차 시간표                                                                                            | 파일      | 2026-11-02            | `ROD`                                                                                    | (없음)                                           |
|  20 | 광주교통공사 열차 시간표(odcloud API)                                                                               | API       | 2026-12-03            | `ROA/results`                                                                            | (없음)                                           |
|  21 | 대전교통공사 열차시각표                                                                                             | 파일      | 2025-08-31            | `ROD`(zip)                                                                               | (없음)                                           |
|  22 | 부산교통공사 부산도시철도 열차시각표(getTrainTime)                                                                  | API       | 2026-12-02            | `ROD/부산교통공사_열차시각표_API_20261202`(107) · `ROA/results` · `tte:busan-…-20261202` | `src-busan-transit-train-time-api`               |

> 19·20: 파일(2026-11-02)과 API(2026-12-03) 는 같은 공공데이터 자료지만 받은 시점이 달라 판이 다를 수 있어 따로 셌다(내용 비교 전).

## C. 계획·고시 원문 (`docs/raw-gosi/`)

|   # | 자료                                                                                    | 위치                                      | 출처 id                                      |
| --: | --------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------- |
|   1 | 관보 국토교통부 고시 — 철도거리표·사업용 철도노선 24건(2019-223 ~ 2025-230, PDF·텍스트) | `RG/gwanbo-railway-distance`              | 16건 `src-gosi-molit-*`, 8건 없음(README 표) |
|   2 | 철도 관련 관보 고시·공고 목록 + 본문 텍스트 105건(철도산업정보센터)                     | `RG/future-rail-db/src-kric-gazette`      | `src-kric-gazette`                           |
|   3 | 제1차 국가철도망 구축계획(2006) 본문                                                    | `RG/future-rail-db/src-molit-nrp1-notice` | `src-molit-nrp1-notice`                      |
|   4 | 제2차 국가철도망 구축계획(2011) 본문                                                    | `…/src-molit-nrp2-plan`                   | `src-molit-nrp2-plan`                        |
|   5 | 제3차 국가철도망 구축계획(2016) 본문                                                    | `…/src-molit-nrp3-plan`                   | `src-molit-nrp3-plan`                        |
|   6 | 제4차 국가철도망 구축계획(2021) 본문                                                    | `…/src-molit-nrp4-plan`                   | `src-molit-nrp4-plan`                        |
|   7 | 제4차 국가철도망 (참고1) 신규사업 현황                                                  | `…/src-kr-nrp4-new`                       | `src-kr-nrp4-new`                            |
|   8 | 제4차 국가철도망 (참고2) 추가검토 사업 현황                                             | `…/src-kr-nrp4-review`                    | `src-kr-nrp4-review`                         |
|   9 | 제4차 국토종합계획 수정계획(2011-2020)                                                  | `…/src-molit-ctp4-rev2011`                | `src-molit-ctp4-rev2011`                     |
|  10 | 제5차 국토종합계획(2020~2040)                                                           | `…/src-molit-ctp5`                        | `src-molit-ctp5`                             |
|  11 | 제1차 복합환승센터 개발 기본계획                                                        | `…/src-molit-tc-plan1`                    | `src-molit-tc-plan1`                         |
|  12 | 제2차 복합환승센터 개발 기본계획                                                        | `…/src-molit-tc-plan2` · `_large`         | `src-molit-tc-plan2`                         |
|  13 | 제3차 환승센터 및 복합환승센터 구축 기본계획                                            | `…/src-molit-tc-plan3` · `_large`         | `src-molit-tc-plan3`                         |
|  14 | 제4차 환승센터 및 복합환승센터 구축 기본계획                                            | `…/src-molit-tc-plan4`                    | `src-molit-tc-plan4`                         |
|  15 | 제2차 서울특별시 도시철도망 구축계획(고시문·본보고서·요약)                              | `…/src-seoul-metro-plan-2` · `_large`     | `src-seoul-metro-plan-2`                     |
|  16 | 제2차 경기도 도시철도망 구축계획 보고서                                                 | `…/src-gg-metro-plan-2-report` · `_large` | `src-gg-metro-plan-2-report`                 |
|  17 | 인천광역시 도시철도망 구축계획(1차)                                                     | `…/src-incheon-plan1`                     | (없음)                                       |
|  18 | 제2차 인천광역시 도시철도망 구축계획                                                    | `…/src-incheon-plan2`                     | (없음)                                       |
|  19 | KDI 예비타당성조사 자료                                                                 | `…/src-kdi-pfs`                           | (없음)                                       |
|  20 | 서울특별시 고시                                                                         | `…/src-seoul-notice`                      | (없음)                                       |
|  21 | 대전광역시 고시 제2025-249호(도시철도 2호선 정거장 명칭)                                | `RG/daejeon`                              | `src-gosi-daejeon-2025-249`                  |
|  22 | 대전트램 정거장 위치·명칭 현황도                                                        | `RG/daejeon`                              | `src-daejeon-tram-stations`                  |
|  23 | 국토교통부 대구권 광역교통(엑스코선) 기본계획 안내                                      | `RG/daegu`                                | (없음)                                       |

> 국가법령정보센터 "철도거리표" 검색 화면 사본(`RG/law`)은 자료가 아니라 검색 기록이라 뺐다. DB 에는 고시(notice) 출처 93건·보고서 9·환경영향평가 4·예타 2건이 더 있으나 원문 파일을 확보하지 않은 것(링크만)이 많아 이 목록에 넣지 않았다 — 원문을 받으면 C 에 더한다.

## D. 국가철도공단 사업 자료 (`docs/raw-kr-file/`, 2026-12-04)

|   # | 자료                                                                      | 위치                         | 출처 id                                      |
| --: | ------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------- |
|   1 | 사업실명제 대상사업(2016~2026, 글 215건·첨부 237개 — PDF·HWP·HWPX)        | `RKF/<연도>/` · `_index.tsv` | (없음 — 연도별 또는 게시판 하나로 등록 후보) |
|   2 | 주요사업현황(고속 5·일반 19·광역 13 = 37개 사업, 원문·내용·노선도 이미지) | `RKF/주요사업현황/`          | (없음) — **이미지는 공개 사이트 사용 불가**  |

## E. 법령 (국가법령정보센터 API·관보)

|   # | 자료                                                                | 출처 id                                             |
| --: | ------------------------------------------------------------------- | --------------------------------------------------- |
|   1 | 철도산업발전기본법(법률 제21818호)                                  | `src-law-railway-industry-act`                      |
|   2 | 철도안전법(법률 제21188호)                                          | `src-law-railway-safety-act`                        |
|   3 | 철도차량운전규칙(국토교통부령 제907호)                              | `src-law-rolling-stock-ops-rules`                   |
|   4 | 경상북도와 대구광역시 관할구역 변경에 관한 법률                     | `src-law-gyeongbuk-daegu-boundary-2023`             |
|   5 | 달빛철도 건설을 위한 특별법(법률 제20293호)                         | `src-law-20293-dalbit-railway`                      |
|   6 | 전남광주통합특별시 설치를 위한 특별법                               | `src-law-jeonnam-gwangju-act`                       |
|   7 | 철도지하화 및 철도부지 통합개발에 관한 특별법(법률 제20177호, 관보) | `src-gosi-law-20177-rail-underground-act`           |
|   8 | 같은 법 일부개정법률(법률 제21968호, 관보)                          | `src-gosi-law-21968-rail-underground-act-amendment` |

## F. 지도·공간

|   # | 자료                                                         | 받은 방식 | 위치                                                      | 비고                                                                   |
| --: | ------------------------------------------------------------ | --------- | --------------------------------------------------------- | ---------------------------------------------------------------------- |
|   1 | OpenStreetMap 철도 객체(Overpass API)                        | API       | DB `osm` 스키마(추출 4회, 마지막 2026-12-01 · way 22,412) | **참고 자료(출처 아님)**, ODbL — `osm` 스키마에만                      |
|   2 | VWorld 지오코더 API 2.0                                      | API       | 호출 시점 조회(저장 원본 없음)                            | `src-vworld-geocoder` — 좌표 근거                                      |
|   3 | VWorld 검색 API(장소·주소)                                   | API       | 〃                                                        | `src-vworld-search`                                                    |
|   4 | 공식 노선도 원본 이미지 4종(코레일 전국·대전1호선·부산·서울) | 파일      | S3 문서 저장소(`document`)                                | `src-korail-route-map` 등 — 노선도 출처 레코드는 23건(나머지는 링크만) |

## 다음에 할 것

- "출처 id" 가 (없음) 인 줄 = **출처 레코드 등록 후보**(A 8 · B 7 · C 5 · D 2 = 22건, C-1 관보 고시 중 출처 없는 8건은 따로). 등록하면 이 목록과 DB 출처가 1:1 이 된다.
- 파일·API 중복 확인: A-4 50↔51(국토교통부 도시철도 노선), B 19↔20(광주) — 내용이 같으면 한 줄로 합친다.
- "이관"(원본 파일 없음) 줄의 원본을 다시 받으면 `docs/raw-open-data/` 에 두고 위치를 고친다.
