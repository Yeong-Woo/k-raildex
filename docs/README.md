# 한국철도도감(K-Raildex) 문서

대한민국 철도의 현재 정보와 계획 정보를 출처와 함께 제공하는 사이트(k-raildex.com)의 설계·결정·검토 문서. 에이전트 작업 규칙은 저장소 루트의 `CLAUDE.md`.

- 처음 쓴 날: 2026-11-20(설계 확정본) · 이 목록을 마지막으로 고친 날: 2026-12-03
- 2026-12-03 에 설계 문서 01~11 을 `docs/` 바로 아래에서 `docs/spec/` 으로 옮겼다(옛 라운드 기록·`legacy/`·`quality-assurance/` 안의 글은 옛 경로 `docs/NN-….md` 로 적혀 있다).

## 구성

| 자리                                               | 내용                                                                                                                                                                                                        |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [spec/](spec/)                                     | **확정 설계 01~11**(아래 표). 구현의 기준 — 설계와 다르게 구현해야 하면 이 문서를 먼저 고친다                                                                                                               |
| [decisions.md](decisions.md)                       | 확정 결정 표(Q1~Q162 와 날짜별 결정). 결정과 어긋나는 구현을 하지 않는다                                                                                                                                    |
| [review/](review/)                                 | 결정 질문(`round-01`~`round-09`, 2026-12-03 부터 `review-YYMMDD.md`, 규칙은 [review/README.md](review/README.md)), 진행 메모 `notes.md`, 자료 대조 보고서                                                   |
| [design/](design/)                                 | 주제별 설계 검토(역 모델, 철도 노선 통합 편집, 지도·노선 통합, 운행 노선 시간표), 디자인 토큰·시안                                                                                                          |
| [todo-list/](todo-list/)                           | 날짜별 할 일 목록과 처리 결과(가장 새 것 `todo-qa-261203.md`)                                                                                                                                               |
| [quality-assurance/](quality-assurance/)           | 품질 검증·리팩터링 검토 보고서(2026-12-03, 다른 에이전트가 쓴 것 — 고치지 않는다)                                                                                                                           |
| [research/](research/)                             | 조사 자료(계획 조사, 화면 점검, UI 동향). `line-lists/` 는 git 에서 뺀 로컬 자료                                                                                                                            |
| [legacy/](legacy/)                                 | 기존 시스템(future-rail-db) 문서 사본 — 읽기 전용 참고                                                                                                                                                      |
| [deploy-admin.md](deploy-admin.md)                 | 관리 앱 외부 공개 절차(Cloudflare Access + 터널)                                                                                                                                                            |
| [quality-review-guide.md](quality-review-guide.md) | 품질 목록 검수 안내(매뉴얼 원문은 관리 앱 → 품질)                                                                                                                                                           |
| `raw-*/`                                           | 원자료(git 에서 뺀 로컬 자료): `raw-gosi`(고시·계획 원문), `raw-open-api`(외부 API 명세와 분기별 호출 결과 `results/<날짜>/`), `raw-open-data`(공공데이터 파일), `raw-korail-timetable`(코레일 시간표 파일) |

## 설계 문서(spec/)

| #   | 문서                                                            | 내용                                                                  |
| --- | --------------------------------------------------------------- | --------------------------------------------------------------------- |
| 01  | [01-overview.md](spec/01-overview.md)                           | 목적, 범위, 승계 제약(불변 원칙 C-1~C-13), 기존 시스템과의 차이, 용어 |
| 02  | [02-architecture.md](spec/02-architecture.md)                   | 전체 구조, 기술 스택, 모노레포 구성, 데이터 흐름, 배포                |
| 03  | [03-data-model.md](spec/03-data-model.md)                       | **DB 스키마 전체**(테이블·열·제약·관계·파생 뷰), 검증 규칙, 감사·이력 |
| 04  | [04-api.md](spec/04-api.md)                                     | NestJS API 모듈, 엔드포인트, 인증·권한, 쓰기 흐름, 캐시               |
| 05  | [05-admin-app.md](spec/05-admin-app.md)                         | 관리 앱(전 개체 조회·수정·삭제, 특수 편집기, 지도 편집, 검수·품질)    |
| 06  | [06-public-web.md](spec/06-public-web.md)                       | 공개 사이트(라우트, 화면, 지도, 디자인, SEO)                          |
| 07  | [07-migration.md](spec/07-migration.md)                         | 기존 시스템 데이터 이관 절차와 대응표(이관은 끝났다 — 기록)           |
| 08  | [08-ingestion-closed-loop.md](spec/08-ingestion-closed-loop.md) | 공공데이터 수집기와 LLM 에이전트 Closed Loop                          |
| 09  | [09-non-functional.md](spec/09-non-functional.md)               | 성능, 보안, 접근성, 라이선스, 백업, 관측, 테스트, CI                  |
| 10  | [10-roadmap.md](spec/10-roadmap.md)                             | 단계별 구현 순서와 완료 기준                                          |
| 11  | [11-implementation-plan.md](spec/11-implementation-plan.md)     | 상세 구현 계획(작업 패키지·마이그레이션 순서·완료 기준·위험)          |

읽는 순서: 01 → 02 로 전체 그림을 잡고, 03(스키마)을 기준으로 04(API)·05(관리 앱)·06(공개 사이트)을 본다.
문서 제목의 "1차 구현 범위"·"후속 단계"·"후순위"는 처음 설계할 때의 구현 순서다 — 지금은 관리 앱·공개 사이트가 모두 운영 중이다.

## 표기 규칙

- 언어: 한국어. 날짜 `YYYY-MM-DD`.
- 요구사항 ID: `FR-<영역>-<번호>`(기능), `NFR-<영역>-<번호>`(비기능). 영역 약어: `DM` 데이터 모델, `API`, `ADM` 관리 앱, `WEB` 공개 사이트, `MIG` 이관, `ING` 수집
- 결정 참조: `(Q12 A)` = 확정된 결정(decisions.md). `(→ R-Qn)` = 열린 질문.
- 용어: 철도 노선(`line`) ↔ 운행 노선(`service`), 역 그룹(`station`) ↔ 정거장(`line_station`). 그 밖의 철도 용어는 용어 사전(DB `glossary_term`, 이관 전 표기는 `legacy/TERMINOLOGY.md`)을 따른다.
- "기존 시스템 경로"는 `future-rail-db/…` 로 줄여 쓴다.
