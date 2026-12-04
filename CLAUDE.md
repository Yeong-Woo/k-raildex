# 한국철도도감 (K-Raildex) — 에이전트 규칙

대한민국 철도의 현재 정보(철도 노선·역·운행 노선·열차·시간표)와 계획 정보(상위 계획·계획 사업·단계·근거 고시)를 **출처와 함께** 제공하는 비상업 공개 사이트의 재구축 저장소. 기존 시스템 `/home/kimyw/Git/future-rail-db`(YAML + 빌드)를 **DB 원천** 시스템(TypeScript · NestJS · PostgreSQL/PostGIS · React)으로 대체한다.

## 1. 문서가 기준이다

| 문서                                  | 역할                                                                                 |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| `docs/spec/01~10-*.md`                | 확정 설계(개요·구조·**데이터 모델**·API·관리 앱·공개 사이트·이관·수집·비기능·로드맵) |
| `docs/spec/11-implementation-plan.md` | 작업 패키지(WP) 단위 구현 계획과 완료 기준                                           |
| `docs/decisions.md`                   | 확정 결정 표(Q1~). 결정과 어긋나는 구현을 하지 않는다                                |
| `docs/spec/03-data-model.md`          | DB 스키마의 기준. zod 계약·SQL 은 이 문서와 일치해야 한다                            |
| `docs/review/`                        | 결정 질문 라운드(README.md 규칙)                                                     |
| `docs/legacy/`                        | 기존 시스템 문서 사본(읽기 전용 참고)                                                |

- 설계와 다르게 구현해야 하면 **문서를 먼저 고친다**. 사용자 판단이 필요한 선택이면 멈추지 말고 `docs/review/notes.md` 에 적고 임시 가정으로 진행한 뒤 질문을 모아 `docs/review/review-YYMMDD.md`(올린 날, 2026-12-03 부터 — 옛 `round-NN.md`)로 올린다(형식은 docs/review/README.md). 결정이 아닌 것(버그·정리·검수)은 질문하지 않고 처리한다.
- 이미 결정된 사항을 다시 묻지 않는다.

## 2. 서브 에이전트 규칙

- 한 작업(턴)에서 호출하는 서브 에이전트는 **최대 2개**. 동시 실행도 2개까지. 3개 이상 금지.
- **서브 에이전트는 다른 서브 에이전트를 호출할 수 없다.** 서브 에이전트 프롬프트에 반드시 "다른 서브 에이전트(Agent 도구)를 호출하지 말 것"을 명시한다.
- 2개로 부족하면 작업을 쪼개 순차 진행하거나 직접 한다. 파일 1~2개 읽기, 단순 검색·수정은 서브 에이전트 없이 직접 한다.
- 서브 에이전트에게 맡길 때는 대상 파일·설계 문서 절·완료 기준을 프롬프트에 적고, 결과는 직접 검토(타입 검사·시험 실행)한 뒤 받아들인다. 같은 파일을 두 서브 에이전트가 동시에 고치지 않게 나눈다.

## 3. 불변 원칙 (docs/spec/01-overview.md 4절 C-1~C-13 요약)

1. **모든 사실에 출처와 확인일.** 확인 못 한 값은 비우고 "미확인". 추측·기억으로 값을 채우지 않는다(기대 일정도 공식·보도 근거만, Q94).
2. 출처 우선순위: 법령·고시 > 국토교통부·국가철도공단·운영기관 > 언론. **위키·OSM 은 출처가 아니라 참고 자료**(2026-12-03) — 출처로 붙이지 않는다(위키는 문서 링크 `kowiki`·`librewiki`·`namuwiki`, OSM 은 개체의 OSM 대응). 공식 출처를 못 찾은 개체는 출처를 비우고, 공개 사이트에 "공식 출처 미확인"으로 보인다.
3. **철도 노선(line)과 운행 노선(service)을 구분.** "광역철도"(노선 지정) ≠ "광역전철"(운행 노선). 열차번호 ≠ 차량번호·편성번호. 열차 등급 ≠ 차량 형식.
4. 계획 사업은 항상 사업 단계와 함께. 단계 이력은 날짜·출처가 있는 것만.
5. **OSM(ODbL) 데이터는 `osm` 스키마에만.** OSM 좌표를 자체 데이터에 저장하지 않는다. 구글 지도 좌표도 저장하지 않는다(Q68).
6. 비상업(광고·유료 기능·추적 없음). 외부 사이트(미래철도DB 등) 데이터 복제 금지. 예외(2026-12-03 사용자 결정): Cloudflare Web Analytics(쿠키·지문 없는 집계형 접속 통계)는 둔다 — 그 밖의 분석·추적 도구는 넣지 않는다.
7. 식별자는 바꾸지 않는다(삭제된 id 도 재사용 금지). 예외는 decisions.md 에 기록된 것만(상위 계획 `pp-`, 환승센터 `xc-`).
8. 사실 변경의 자동 반영 금지 — 수집기·에이전트는 draft 제안만. 자동 반영은 기계적 갱신(시간표 재수집·파생 재계산)뿐.
9. 관리 앱·API·DB 는 인터넷에 노출하지 않는다(관리 앱은 Cloudflare Access 뒤).

## 4. 구현 규칙

- **DB 가 유일한 원천.** 데이터 값을 코드에 하드코딩하지 않는다(코드값 목록·라벨은 `packages/contracts` 에만).
- **모든 쓰기는 도메인 적용기**(`packages/domain` 의 변경 묶음 적용기)를 거친다 — API·worker·이관 도구 모두. 검증을 우회하는 쓰기 경로를 만들지 않는다.
  - 예외(Q98 A): 열차 단위 시간표(`timetable_edition`·`train_trip`·`train_trip_stop`)·이관 `id_redirect`·`osm` 스키마·외부 기준 자료 `ext` 스키마(2026-12-03)는 "기계적 데이터 쓰기 경로" — 수집기 writer 가 SQL 한 트랜잭션으로 쓰고 수집 실행 `ingest.run` 으로 기록한다(03 문서 4-17절).
- 파생 값(권역·역 상태·현재 단계·개통 목표·자동 연표·시점별 지도)은 DB 뷰로 계산하고 저장하지 않는다. 같은 규칙을 TS 로도 구현하면 교차 시험으로 일치를 보장한다.
- 개체 규격의 단일 정의는 `packages/contracts`(zod). 스키마를 바꾸면 contracts·SQL·03 문서를 함께 바꾼다(Drizzle 정의는 2026-12-03 에 없앰 — DB 접근은 `pg` 로 SQL 직접).
- 소프트 삭제(`deleted_at`) — 모든 조회·뷰는 삭제된 행과 삭제된 부모의 하위 행을 제외한다.
- TypeScript strict, ESM. 코드 식별자는 영어, 문서·주석·UI 문구는 한국어.
- 새 철도 용어를 쓰면 용어 사전(이관 전에는 `docs/legacy/TERMINOLOGY.md`)의 표기를 따른다.
- 노선 용어(2026-12-02 사용자 결정): `line` = **철도 노선**(물리적 선로 단위 — 옛 표기 "노선"), `service` = **운행 노선**(열차가 실제 다니는 단위 — 옛 표기 "운행 계통"). 개념 이름 자리(메뉴·제목·개체 종류·칸 라벨·용어 정의·개념 나열)에는 이 이름을 쓰고 "운행 계통"·"계통"은 쓰지 않는다. 합성어(노선번호·노선코드·노선도·노선색·노선축)와 문맥이 분명한 문장 속 "노선"은 그대로. 식별자(`line`·`service`·`svc-`)와 주소(`/lines`·`/services`)는 그대로.
- 역 용어: `station` = **역 그룹**, `line_station` = **정거장**(2026-11-28 "노선역"에서 이름을 바꿈 — 식별자 `line_station`·`ls-` 는 그대로. 신호장·신호소·조차장도 정거장이고 구분은 코레일 정거장 등급). 문서·관리 앱·주석에서 "역"을 단독 용어로 쓰지 않는다(이름 안에서만 — "소사역"). 사용자가 특정 역을 말하면 문맥으로 역 그룹인지 정거장인지 판단하고, 애매하면 확인한다.

## 5. 작업 절차

- 브랜치: `main` 에 직접 커밋하지 않는다. WP 단위 `feat/<m>-<wp>-<slug>` 또는 단계 단위 `feat/m1-foundation`. 원격 푸시·병합은 사용자가 요청할 때만.
- 완료 정의(DoD): `pnpm check`(타입) · `pnpm lint` · `pnpm test` 통과, 관련 문서 갱신, 시험 추가.
- 커밋 메시지: 영어 Conventional Commits(`feat(db): …`). 끝에 `Co-Authored-By` 줄.
- 시험: 단위 = Vitest, DB 통합 = Testcontainers(PostGIS) — Docker 가 필요하다. 픽스처는 `packages/db/fixtures`.

## 6. 비밀값

- API 키(VWorld·공공데이터포털·레일포털·서울 열린데이터·법제처·Google Maps·Anthropic)·DB 비밀번호·토큰·Cloudflare 값은 **절대 커밋하지 않는다.** `.env`(gitignore)와 GitHub Secrets 만. 변수 이름은 `.env.example` 에 추가한다.

## 7. 명령

```bash
pnpm install
pnpm dev:infra          # 로컬 PostgreSQL(PostGIS, 127.0.0.1:5440) + SeaweedFS S3(127.0.0.1:8333)
pnpm dev:infra:down
pnpm stack:up           # 전체를 컨테이너로(db·s3·migrate·api·worker·admin·web) → 관리 앱 http://127.0.0.1:5202, API 127.0.0.1:5101, 공개 사이트 http://127.0.0.1:5203
                        #   APP_DB=raildex_admin_dev pnpm stack:up 처럼 DB 이름을 바꿀 수 있다(기본 raildex = 전체 이관 데이터)
                        #   .env 에 CF_ACCESS_AUD 가 있으면 admin-ext·api-admin(Access 검증)도 띄운다 — 관리 앱 외부 공개(docs/deploy-admin.md)
                        #   .env 에 CLOUDFLARE_TUNNEL_TOKEN 이 있으면 cloudflared 도 띄워 https://k-raildex.com 을 공개 사이트로 연결(2026-11-25 기존 시스템 교체)
pnpm stack:up:noweb    # stack:up 과 같지만 공개 사이트(web)는 띄우지 않음 — web 이미지는 빌드만, 떠 있으면 멈춤(공개 사이트를 내려 둔 채 개발할 때)
pnpm stack:logs / pnpm stack:down
pnpm dev:web            # 공개 사이트 개발 서버(next dev) http://127.0.0.1:5303 — 공개 API(127.0.0.1:5101)가 떠 있어야 함
pnpm check              # 전체 타입 검사
pnpm lint               # ESLint
pnpm test               # Vitest(단위 + 통합)
pnpm format             # Prettier
pnpm knip               # 안 쓰는 내보내기·의존성 점검(2026-12-03 — 완료 기준에는 넣지 않는다, 가끔 돌려 본다)
```

## 8. 저장소 구조

```
apps/       web(공개 사이트, Next.js) · admin(관리 앱, Vite React) · api(NestJS) · worker(pg-boss)
packages/   contracts(zod·코드값) · db(SQL 마이그레이션·시드·픽스처) · domain(적용기·검증·계산)
            api-client · ui · map · importers · mcp · storage(S3 문서 저장소·쪽 이미지 자르기, api·worker 공용)
docker/     compose 파일
docs/       설계·계획·결정·리뷰·legacy
```
