# 국가철도공단 사업 현황 반영 검토(2026-12-04)

검토만 한 문서 — DB 반영 전. 자료: `docs/raw-kr-file/`(git 제외). todo-261204 00-1.

## 1. 자료

| 자료                         | 규모                                     | 담긴 것                                                                                        | 출처 레코드                                                                                                                                                       |
| ---------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 주요사업현황(고속·일반·광역) | 37개 사업(부전-마산이 두 분류에 겹쳐 36) | 사업내용·사업기간·총사업비(재원 내역)·공정률('26.9월 기준)·추진현황·**추진실적 556줄**(날짜별) | **있음** `src-kr-major-projects-hsr`·`-conventional`·`-wide`(확인일 2026-10-13~15 — 이번 수집 2026-12-04 로 갱신 필요). 이미 단계 이력 29건·출처 연결 28건에 쓰임 |
| 사업현황(시행 중 사업 표)    | —                                        | 표                                                                                             | 있음 `src-kr-project-status-*`(단계 이력 10건·출처 연결 68건)                                                                                                     |
| 사업실명제 2016~2026         | 글 215·첨부 237(PDF·HWP)                 | 사업 개요·추진 경과·참여자(공개 대상 사업마다)                                                 | **없음** — 2단계로 본다(5절)                                                                                                                                      |

## 2. 사업 대응(주요사업현황 36 → 계획 사업)

이름·구간으로 맞춘 결과. 33개는 바로 대응, 3개는 판단이 필요하다.

| 주요사업현황           | 계획 사업                                                                                      | 비고                                                                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 호남고속철도           | `plan-honam-hsr-gomagwon-imseongri`(2단계) + `plan-honamgosokcheoldo-osong-mokpo`(1단계, 개통) | 한 사업 페이지에 1·2단계가 함께 — 추진실적을 단계별로 나눠야 함                                                                  |
| 용산-상봉 광역급행철도 | `plan-gtx-b`?                                                                                  | GTX-B 의 **재정구간**(기본계획 고시 제2022-139호 — 민자구간은 제2022-397호). L1(절차를 따로 받는 단위 = 사업)에 따르면 별도 사업 |
| 가덕도신공항 접근철도  | **없음**                                                                                       | 부산신항~신공항 16.5km 복선전철(2023~2031, 1조 2,948억) — 상위 계획 반영 항목도 없음                                             |
| 태화강~송정 광역철도   | `plan-taehwagang-bukulsan`                                                                     | 같은 사업(태화강~북울산(송정))                                                                                                   |
| 호남선 고속화 건설사업 | `plan-honamseon-gasuwon-nonsan`                                                                | 가수원~논산(4차 이월). 5차 신규 호남일반선 고속화(논산~익산)와 다름                                                              |
| 그 밖 31               | 이름이 같은 계획 사업                                                                          |                                                                                                                                  |

## 3. 단계 이력과 견준 결과(자동 분류 — 부록)

추진실적 줄을 낱말로 단계에 나눠(예타 → 예비타당성조사, 기본계획 고시 → 기본계획, 실시설계 착수 → 실시설계, 착공 → 착공·시공, 개통) 사업마다 단계별 첫 날짜를 도감 단계 이력과 견줬다.

| 결과               | 건수 | 뜻                                                                           |
| ------------------ | ---- | ---------------------------------------------------------------------------- |
| 같음               | 36   | 날짜가 같음(그중 5건은 도감 출처가 보도뿐 → 공단 자료로 출처를 올릴 수 있음) |
| 공단 자료에만 있음 | 48   | 도감에 없는 단계(주로 예타·기본계획 고시)                                    |
| 날짜 다름          | 55   | 아래 주의                                                                    |
| 도감에만 있음      | 47   | 대부분 상위계획 반영(국가철도망)·관보의 실시계획 승인                        |

**주의 — 그대로 옮기면 틀린다:**

1. **앞 사업·묶음 사업의 실적이 섞여 있다**: 경부고속철도 2단계에 1단계 개통('04.4), 호남고속철도(2단계 사업)에 1단계 기본계획·착공, 삼성-동탄에 수도권 고속철도(수서~평택) 예타·기본계획, GTX-A 에 전체 노선 타당성조사 → 줄마다 어느 사업의 일인지 가려야 한다
2. **단계 뜻이 다르다**: 도감의 "실시설계"는 관보의 실시계획 승인일인 경우가 많고, 공단 자료는 "실시설계 착수"일이다. "착공"도 공단은 첫 공구 착공, 도감은 착공식인 경우가 있다 → 단계마다 무슨 날을 적는지 규칙이 필요
3. **예타 결과**: 공단 자료에는 B/C·AHP·통과 여부가 있다(여주~원주 복선 예타 미확보 '12.12 → 단선 예타 통과 '15.8 → 복선 타당성재조사 '20.12). 지금 단계 이력에는 결과 칸이 없다(메모뿐)
4. 자동 분류의 낱말 규칙이 틀린 줄도 있다(예: "기본계획 변경 고시('14년 개통 …)" 를 개통으로) → 사람이 한 줄씩 확인

## 4. 넣을 자리

| 값                                     | 지금                                         | 제안                                                                                                                                                     |
| -------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 추진실적(예타·기본계획·설계·착공·개통) | 단계 이력 `plan_stage_event`(날짜·출처 필수) | 출처 `src-kr-major-projects-*`(locator = 사업명), 확인한 줄만                                                                                            |
| 예타 결과(B/C·AHP·통과 여부)           | 없음(메모)                                   | 단계 이력 메모에 원문 그대로 — 또는 결과 칸(설계)                                                                                                        |
| 총사업비(억 원, 재원 내역)             | **없음**                                     | 새 하위 표 "사업 수치"(시점별): 종류(총사업비·공정률·사업기간 시작·끝) · 값 · 기준 시점 · 출처 · 원문 표기. 다시 수집하면 줄이 쌓여 공정률 추이가 남는다 |
| 공정률('26.9월 기준)                   | **없음**                                     | 〃                                                                                                                                                       |
| 사업기간(2014년~2029년)                | 없음(개통 목표는 기대 일정 `plan_milestone`) | 〃(사업기간 끝은 기대 일정과 다름 — 준공 예정)                                                                                                           |
| 사업내용(구간·연장·공종)               | 계획 설명 글                                 | 반영하지 않음(상위 계획 반영 항목·노선 데이터가 따로 있음)                                                                                               |
| 이미지                                 | —                                            | **쓰지 않음**(공개 사이트 사용 불가 — 사용자 지시)                                                                                                       |

## 5. 사업실명제(2단계 제안)

215건 PDF·HWP — 사업마다 개요·추진 경과·참여 업체. 주요사업현황보다 오래된 사업(2016~)과 시설 개량 공사(교량 개량 등 — 계획 사업이 아님)가 섞여 있다. 주요사업현황 반영 뒤, 계획 사업과 대응하는 글만 골라 같은 방식으로 견주는 것을 제안한다.

## 6. 확인할 것

1. 진행 방법: 사업마다 추진실적 줄을 "넣을 단계 / 앞 사업 / 버림"으로 나눈 표를 만들어 확인받고 반영(추천) vs 공단 자료에만 있는 단계만 자동 반영
2. 단계 날짜 규칙: 실시설계 = 착수일인가 실시계획 승인일인가, 착공 = 첫 공구 착공인가 착공식인가
3. 총사업비·공정률·사업기간을 둘 새 하위 표 "사업 수치"를 만들지
4. 용산-상봉(GTX-B 재정구간)을 별도 계획 사업으로 나눌지, 가덕도신공항 접근철도 계획 사업을 새로 만들지(상위 계획은 `pp-standalone`?)
5. 예타 결과(B/C·AHP·통과 여부)를 메모로 둘지 칸을 만들지

## 부록: 자동 견주기 결과(사업별)

```

## 경부고속철도 2단계 → plan-gyeongbu-hsr-phase2
  plan_listed    DB만                KR=-          DB=2006-03    src=src-molit-nrp1-notice
  detail_design  DB만                KR=-          DB=2025-10-14 src=src-kric-gazette
  construction   날짜 다름              KR=2001-11    DB=2002       src=src-kr-project-status-hsr  2단계사업 조기착공(당초 2004년→ 2002년) 방침 결정
  opened         KR만                KR=2004-04    DB=-            경부고속철도 1단계 개통

## 호남고속철도 → plan-honam-hsr-gomagwon-imseongri
  plan_listed    DB만                KR=-          DB=2016-06-27 src=src-molit-nrp3-notice
  feasibility    KR만                KR=2010-12-20 DB=-            호남고속철도 광주송정~목포(임성리) 노선타당성조사 준공
  basic_plan     KR만                KR=2006-08-28 DB=-            호남고속철도 건설기본계획 확정 및 고시(건교부 2006-336호)
  detail_design  날짜 다름              KR=2015-11    DB=2021-05-12 src=src-kric-gazette  광주송정~고막원 구간 분야별 실시설계 착수
  construction   같음                 KR=2009-05-22 DB=           src=src-kr-project-status-hsr  오송~광주송정 노반 19개공구 착공
  opened         KR만                KR=2009-04-16 DB=-            기본계획 변경 고시('14년 개통, 차량기지 위치변경)

## 인천발 KTX 사업 → plan-incheon-ktx-eocheon
  plan_listed    DB만                KR=-          DB=2016-06-27 src=src-molit-nrp3-notice
  feasibility    KR만                KR=2016-10    DB=-            인천발 KTX 직결사업 타당성조사 및 기본계획 착수
  basic_plan     KR만                KR=2018-02-28 DB=-            기본계획 고시((국토교통부 고시 제2018-121호)
  construction   DB만                KR=-          DB=           src=src-kr-project-status-hsr

## 수원발 KTX 사업 → plan-suwon-ktx-seojeongri
  plan_listed    DB만                KR=-          DB=2016-06-27 src=src-molit-nrp3-notice
  feasibility    KR만                KR=2016-10    DB=-            수원발 KTX 직결사업 타당성조사 및 기본계획 착수
  basic_plan     KR만                KR=2018-02-28 DB=-            기본계획 고시(국토교통부 고시 제2018-120호)
  construction   DB만                KR=-          DB=2020-12    src=src-news-seoul-suwon-ktx-2024

## 평택~오송 2복선화 건설사업 → plan-pyeongtaek-osong-2nd-double-track
  plan_listed    DB만                KR=-          DB=2011-04    src=src-molit-nrp2-plan
  feasibility    KR만                KR=2017-09    DB=-            예비타당성조사 착수
  basic_plan     KR만                KR=2021-06    DB=-            기본계획 고시(국토교통부고시 제2021-911호)
  detail_design  DB만                KR=-          DB=2023-09-08 src=src-kric-gazette
  construction   같음 (DB 출처 약함)      KR=2023-06    DB=2023-06-07 src=src-news-newsseoul-pyeongtaek-osong-2023  전 공구 T/K 노반공사 착공

## 신안산선 복선전철(BTO-rs) → plan-sinansan-line
  plan_listed    DB만                KR=-          DB=2006-03    src=src-molit-nrp1-notice
  feasibility    KR만                KR=2003-04    DB=-            예비타당성조사 (BC=1.34, 기획재정부)
  basic_plan     날짜 다름              KR=2010-12-16 DB=2016-10-13 src=src-kric-gazette  기본계획 고시(국토교통부 고시 제2010-933호)
  detail_design  DB만                KR=-          DB=2019-08-27 src=src-kric-gazette
  construction   날짜 다름              KR=2019-08-30 DB=2019-09-09 src=src-manual-curation  1구간 공사 착공

## 충청권 광역철도 1단계 → plan-chungcheong-wide-area-rail-1
  plan_listed    같음                 KR=2011-04    DB=2011-04    src=src-molit-nrp2-plan  제2차 국가철도망구축계획 반영
  feasibility    같음                 KR=2015-11    DB=2015-11    src=src-kr-major-projects-wide  예비타당성조사 완료 (B/C 0.95, AHP 0.513)
  basic_plan     같음                 KR=2018-12    DB=2018-12-19 src=src-kric-gazette  기본계획 완료(설계적정성검토) 및 기본계획 고시
  detail_design  DB만                KR=-          DB=2021-12    src=src-kr-major-projects-wide
  construction   같음                 KR=2023-12    DB=2023-12-27 src=src-kric-gazette  노반공사 착공

## 수도권 광역급행철도 A노선(BTO) → plan-gtx-a-unjeong-samseong
  plan_listed    DB만                KR=-          DB=2011-04    src=src-molit-nrp2-plan
  feasibility    KR만                KR=2009-06    DB=-            타당성 조사, 전체노선 B/C 1.17
  basic_plan     KR만                KR=2017-04    DB=-            시설사업 기본계획 수립
  construction   날짜 다름              KR=2019-06-30 DB=2018-12-27 src=src-news-ytn-gtxa-2018  공사착공
  opened         KR만                KR=2024-12-28 DB=-            운정~서울 구간 개통

## 삼성-동탄 광역급행철도 → plan-gtx-samseong-dongtan
  plan_listed    DB만                KR=-          DB=2016-06-27 src=src-molit-nrp3-notice
  feasibility    KR만                KR=2008-07    DB=-            수도권 고속철도 건설사업 예비타당성 조사
  basic_plan     KR만                KR=2009-12    DB=-            수도권 고속철도 기본계획 수립
  detail_design  DB만                KR=-          DB=2017-03-09 src=src-kric-gazette
  construction   같음                 KR=2016-10-06 DB=           src=src-kr-project-status-wide  2, 4공구(T/K) 공사착공
  opened         KR만                KR=2024-03    DB=-            수서~동탄구간 개통

## 수도권 광역급행철도 B노선(BTO) → plan-gtx-b
  plan_listed    DB만                KR=-          DB=2011-04    src=src-molit-nrp2-plan
  feasibility    날짜 다름              KR=2011-12    DB=2019-08-21 src=src-manual-curation  예비타당성조사, B노선(B/C 0.33)
  basic_plan     날짜 다름              KR=2022-07    DB=2022-03-23 src=src-kric-gazette  민자구간 시설사업기본계획 고시(국토부고시 제2022-397호)
  detail_design  날짜 다름              KR=2023-06    DB=2023-12-13 src=src-kric-gazette  실시설계 착수
  construction   같음 (DB 출처 약함)      KR=2024-03    DB=2024-03-07 src=src-korea-photo-2024-03-07-gtx-b-groundbreaking  GTX-B 착공식 및 협약식

## 용산-상봉 광역급행철도 → plan-gtx-b
  plan_listed    DB만                KR=-          DB=2011-04    src=src-molit-nrp2-plan
  feasibility    날짜 다름              KR=2011-12    DB=2019-08-21 src=src-manual-curation  예비타당성조사, B노선(B/C 0.33)
  basic_plan     같음                 KR=2022-03    DB=2022-03-23 src=src-kric-gazette  재정구간 기본계획고시(국토교통부고시 제2022-139호)
  basic_design   KR만                KR=2022-09    DB=-            T/K 구간(제4공구) 기본설계 착수
  detail_design  날짜 다름              KR=2023-01    DB=2023-12-13 src=src-kric-gazette  기타공사 구간(제1~3공구) 기본 및 실시설계 착수
  construction   날짜 다름              KR=2023-12    DB=2024-03-07 src=src-korea-photo-2024-03-07-gtx-b-groundbreaking  제4공구(T/K) 우선시공분 사업실시계획 승인 및 착공

## 신분당선(광교~호매실) → plan-shinbundang-gwanggyo-homaesil
  plan_listed    DB만                KR=-          DB=2011-04    src=src-molit-nrp2-plan
  feasibility    KR만                KR=2012-06    DB=-            타당성조사 및 기본계획 재검토
  basic_plan     KR만                KR=2006-06    DB=-            타당성조사 및 기본계획 수립(B/C 1.06)
  basic_design   KR만                KR=2022-07    DB=-            기본설계 착수
  detail_design  날짜 다름              KR=2023-01    DB=2024-06-21 src=src-kric-gazette  실시설계 착수
  construction   날짜 다름              KR=2022-05    DB=2024-10-22 src=src-news-mydaily-shinbundang-homaesil-2024  T/K공사(1~3공구) 공사 발주 및 착공

## 태화강~송정 광역철도 → plan-taehwagang-bukulsan
  plan_listed    DB만                KR=-          DB=2021-07    src=src-kr-major-projects-wide
  prefeasibility DB만                KR=-          DB=2020-07    src=src-kr-major-projects-wide
  feasibility    KR만                KR=2021-11    DB=-            타당성조사 및 기본계획 착수
  basic_plan     같음                 KR=2022-09    DB=2022-09-01 src=src-kric-gazette  기본계획 고시(9.2), 운영에 관한 협약 체결(9.27)
  basic_design   DB만                KR=-          DB=2023-01    src=src-kr-major-projects-wide
  detail_design  DB만                KR=-          DB=2024-06-28 src=src-kric-gazette
  construction   DB만                KR=-          DB=2025-02    src=src-kr-major-projects-wide

## 부전-마산 복선전철(BTL) → plan-bujeon-masan-line
  plan_listed    DB만                KR=-          DB=2006-03    src=src-molit-nrp1-notice
  feasibility    KR만                KR=2011-12    DB=-            예비타당성조사, C노선(B/C 0.66)
  basic_plan     날짜 다름              KR=2019-06    DB=2009-12    src=src-kr-major-projects-wide  타당성조사 및 기본계획 수립 용역 시행
  detail_design  DB만                KR=-          DB=2013-01-30 src=src-kr-major-projects-wide
  construction   같음                 KR=2014-06-29 DB=2014-06-29 src=src-kr-major-projects-wide  공사 착공

## 수도권 광역급행철도 C노선(BTO) → plan-gtx-c
  plan_listed    DB만                KR=-          DB=2011-04    src=src-molit-nrp2-plan
  feasibility    날짜 다름              KR=2011-12    DB=2018-12-11 src=src-molit-press-2018-12-11-gtx-c-pfs  예비타당성조사, C노선(B/C 0.66)
  basic_plan     날짜 다름              KR=2019-06    DB=2020-12-22 src=src-kric-gazette  타당성조사 및 기본계획 수립 용역 시행
  detail_design  DB만                KR=-          DB=2023-12-27 src=src-kric-gazette
  construction   DB만                KR=-          DB=2024-01-25 src=src-molit-press-2024-01-25-gtx-c-groundbreaking

## 대전~옥천 광역철도 → plan-chungcheong-wide-area-rail-okcheon
  plan_listed    같음                 KR=2016-06    DB=2016-06-27 src=src-molit-nrp3-notice  제3차 국가철도망 구축계획 추가검토사업 반영
  prefeasibility 같음                 KR=2016-11    DB=2016-11    src=src-kr-major-projects-wide  대전~옥천 광역철도 사전타당성조사 시행(국가철도공단)
  basic_plan     날짜 다름              KR=2020-02    DB=2021-10-29 src=src-kric-gazette  타당성조사 및 기본계획 수립 용역 착수(국토교통부)
  basic_design   DB만                KR=-          DB=2022-05    src=src-kr-major-projects-wide
  detail_design  DB만                KR=-          DB=2025-06    src=src-kr-major-projects-wide

## 대장-홍대 광역급행철도 → plan-daejanghongdaeseon-bucheondaejang-hongdaeipgu
  plan_listed    같음                 KR=2016-06    DB=2016-06-27 src=src-molit-nrp3-notice  제3차 국가철도망 구축계획 반영
  detail_design  날짜 다름              KR=2023-10    DB=2025-09-26 src=src-kric-gazette  실시설계 착수
  construction   같음 (DB 출처 약함)      KR=2025-12    DB=2025-12-15 src=src-news-heraldk-daejanghongdae-2025  착공기념식

## 용산-강남 복선전철 → plan-shinbundang-yongsan-gangnam
  plan_listed    DB만                KR=-          DB=2006-03    src=src-molit-nrp1-notice
  basic_design   DB만                KR=-          DB=           src=src-kr-project-status-wide
  detail_design  날짜 다름              KR=2024-12    DB=2016-08-12 src=src-kric-gazette  2단계(용산~신사) 보완실시설계 착수
  construction   KR만                KR=2016-08    DB=-            사업실시계획 승인고시 및 1단계(신사~강남) 구간 공사착공
  opened         KR만                KR=2022-05-28 DB=-            1단계 구간(신사~강남) 개통

## 장항선 개량 2단계 → plan-janghangseon-onyangoncheon-gunsan-gaeryang-onyangoncheon-gunsan
  plan_listed    DB만                KR=-          DB=2006-03    src=src-molit-nrp1-notice
  feasibility    KR만                KR=2006-06    DB=-            장항선(온양온천~군산) 예비타당성조사(B/C 0.63, 기재부)
  strategic_eia  KR만                KR=2016-12    DB=-            신성~주포 전략환경영향평가 협의 완료
  detail_design  KR만                KR=2017-04    DB=-            후속분야(건축·궤도·시스템) 실시설계 착수
  construction   날짜 다름              KR=2014-11    DB=2022       src=src-news-dailian-chungcheong-rail-2022  남포~간치 노반 3,4공구 착공
  opened         KR만                KR=2020-12    DB=-            남포~간치 개통

## 장항선(신창~대야) 복선전철화 → plan-janghangseon-onyangoncheon-gunsan-bokseonjeoncheolhwa-onyangoncheon-gu
  plan_listed    날짜 다름              KR=2011-04    DB=2006-03    src=src-molit-nrp1-notice  제2차 국가철도망구축계획 반영
  feasibility    KR만                KR=2016-11    DB=-            장항선 개량 2단계 타당성조사 및 기본계획
  detail_design  DB만                KR=-          DB=2024-01-03 src=src-kric-gazette
  construction   같음                 KR=2019-12    DB=           src=src-kr-project-status-conventional  신창∼홍성 구간 전철화 착공
  opened         KR만                KR=2024-11    DB=-            신창~홍성간 개통 및 주포~대야간 공사 계속

## 월곶~판교 복선전철 → plan-wolgot-pangyo-line
  plan_listed    DB만                KR=-          DB=2011-04    src=src-molit-nrp2-plan
  feasibility    KR만                KR=2012-05    DB=-            예비타당성조사(KDI)
  basic_plan     같음                 KR=2018-11    DB=2018-11-09 src=src-kric-gazette  기본계획 고시(B/C 1.01)
  detail_design  날짜 다름              KR=2020-10    DB=2021-11-02 src=src-kric-gazette  노반 기타공사(2~5,7,9~10공구) 실시설계 착수
  construction   DB만                KR=-          DB=2024-08-13 src=src-news-kyeonggi-dongin-wolpan-2024

## 인덕원-동탄 복선전철 → plan-indeogwon-dongtan-line
  plan_listed    DB만                KR=-          DB=2006-03    src=src-molit-nrp1-notice
  feasibility    KR만                KR=2011-04    DB=-            예비타당성조사(B/C 0.95, AHP 0.514, KDI)
  basic_plan     날짜 다름              KR=2014-12    DB=2018-03-29 src=src-kric-gazette  기본계획 수립 용역 재착수
  detail_design  날짜 다름              KR=2020-05    DB=2021-11-02 src=src-kric-gazette  노반 실시설계 착수
  construction   DB만                KR=-          DB=2021       src=src-news-smarttoday-dongin-2024

## 춘천~속초 철도건설 → plan-chuncheon-sokcho-cheoldo-chuncheon-sokcho
  plan_listed    DB만                KR=-          DB=2006-03    src=src-molit-nrp1-notice
  feasibility    KR만                KR=2014-05    DB=-            예비타당성조사(B/C 0.79 AHP 0.518)
  strategic_eia  KR만                KR=2019-04    DB=-            전략환경영향평가서(본안) 협의 완료
  basic_plan     KR만                KR=2020-03    DB=-            기본계획 고시(국토교통부 제2020-222호)
  basic_design   KR만                KR=2021-07    DB=-            노반 제2,3,4,5,6,8공구 기본설계 용역 준공
  detail_design  날짜 다름              KR=2021-11    DB=2022-06-02 src=src-kric-gazette  노반 제2,3,4,5,6,8공구 실시설계 용역 착수
  construction   날짜 다름              KR=2022-09    DB=2022-10    src=src-news-seoul-chuncheon-sokcho-2022  노반 제1,7공구(T/K) 착공

## 강릉-제진 철도건설 → plan-donghaeseon-gangreung-jejin-gangreung-jeojin
  plan_listed    날짜 다름              KR=2011-04    DB=2006-03    src=src-molit-nrp1-notice  제2차 국가철도망 구축계획 추가 검토사업 반영
  feasibility    KR만                KR=2020-04    DB=-            예비타당성조사 면제 결정
  basic_plan     같음                 KR=2020-12    DB=2020-12-23 src=src-kric-gazette  기본계획 고시(국토교통부 제2020-1027호)
  detail_design  날짜 다름              KR=2021-08    DB=2021-11-17 src=src-kric-gazette  제3,5,7,8공구 기본 및 실시설계 용역 발주
  construction   날짜 다름              KR=2021-11    DB=2022-01-05 src=src-news-seoul-gangneung-jejin-2022  제1공구(T/K) 강릉역 우선시공구간 착공

## 여주-원주 복선전철 → plan-gyeonggang-yeoju-wonju
  plan_listed    DB만                KR=-          DB=2011-04    src=src-molit-nrp2-plan
  feasibility    KR만                KR=2012-12    DB=-            예비타당성조사(복선전철, KDI)
  basic_plan     같음                 KR=2018-03    DB=2018-03-29 src=src-kric-gazette  기본계획 고시(국토교통부고시 제2018-180호)
  basic_design   KR만                KR=2018-09    DB=-            노반 기본설계 착수
  construction   같음 (DB 출처 약함)      KR=2024-01    DB=2024-01-12 src=src-news-kukinews-yeoju-wonju-2024  실시계획 고시 및 착공식 행사

## 천안-청주공항 복선전철 → plan-cheonan-cheongjugonghangseon-cheonan-cheongjugonghang
  plan_listed    DB만                KR=-          DB=2011-04    src=src-molit-nrp2-plan
  feasibility    같음                 KR=2012-06    DB=2012-06    src=src-kr-major-projects-conventional  예비타당성조사(B/C 0.97, AHP 0.524, KDI)
  basic_plan     같음                 KR=2017-08    DB=2017-08-02 src=src-kric-gazette  기본계획 고시(국토교통부고시 제2017-512호)
  basic_design   날짜 다름              KR=2018-11    DB=2017-12    src=src-kr-major-projects-conventional  궤도 및 시스템(전력, 통신, 신호)분야 기본설계 착수
  detail_design  날짜 다름              KR=2022-12    DB=2025-12-31 src=src-kric-gazette  노반 기본 및 실시설계 용역 착수
  construction   KR만                KR=2026-02    DB=-            노반공사 착공

## 남부내륙철도 → plan-southern-inland-line
  plan_listed    날짜 다름              KR=2011-04    DB=2006-03    src=src-molit-nrp1-notice  제2차 국가철도망 구축계획(2011∼2020) 반영
  feasibility    날짜 다름              KR=2019-01    DB=2017-05    src=src-kr-major-projects-conventional  국가균형발전 프로젝트 선정 (예타면제)
  basic_plan     날짜 다름              KR=2019-11    DB=2022-01-13 src=src-kric-gazette  타당성조사 및 기본계획 수립 용역 착수 (국토부)
  basic_design   DB만                KR=-          DB=2022-06    src=src-kr-major-projects-conventional
  detail_design  날짜 다름              KR=2022-06    DB=2026-01-09 src=src-kric-gazette  기본 및 실시설계 착수 (제2~8공구)
  construction   DB만                KR=-          DB=2026-02-06 src=src-news-khan-southern-inland-2026

## 대구산업선 철도건설 → plan-daegusaneopseon-seodaegu-daehapsandan
  plan_listed    같음                 KR=2016-06    DB=2016-06-27 src=src-molit-nrp3-notice  제3차 국가철도망 구축계획(2016~2025) 반영
  prefeasibility KR만                KR=2016-09    DB=-            사전타당성조사 용역 수행 (대구시, B/C=0.67)
  feasibility    KR만                KR=2015-03    DB=-            대구도시철도 1호선 국가산단 연장 예타 (KDI, B/C=0.25)
  basic_plan     날짜 다름              KR=2019-11    DB=2022-03-25 src=src-kric-gazette  타당성조사 및 기본계획 수립 용역 착수 (국토교통부)
  basic_design   KR만                KR=2023-08    DB=-            대구산업선 터널기계 기본설계 착수
  detail_design  날짜 다름              KR=2022-12    DB=2025-04-30 src=src-kric-gazette  대구산업선 제3공구 노반 기본 및 실시설계 착수
  construction   DB만                KR=-          DB=2025-11    src=src-news-hankyung-daegu-industrial-2025

## 수서-광주 복선전철 → plan-suseo-gwangju-line
  plan_listed    날짜 다름              KR=2011-04    DB=2006-03    src=src-molit-nrp1-notice  제2차 국가철도망 구축계획(2011∼2020) 반영
  feasibility    KR만                KR=2019-07    DB=-            예비타당성조사 (KDI, B/C = 1.24, AHP = 0.695)
  basic_plan     날짜 다름              KR=2020-01    DB=2023-02-24 src=src-kric-gazette  타당성조사 및 기본계획 수립 용역 착수
  detail_design  날짜 다름              KR=2023-10    DB=2026-04-17 src=src-kric-gazette  제1공구(수서정거장) 실시설계 착수
  construction   DB만                KR=-          DB=           src=src-kr-project-status-conventional

## 석문산단 인입철도 → plan-asansandan-inipcheoldo-hapdeok-asansandan
  plan_listed    날짜 다름              KR=2016-06    DB=2011-04    src=src-molit-nrp2-plan  제3차 국가철도망 구축계획 반영
  prefeasibility 같음                 KR=2017-12    DB=2017-12    src=src-kr-major-projects-conventional  사전타당성조사(B/C=0.82)
  feasibility    같음 (DB 출처 약함)      KR=2019-01    DB=2019-01-29 src=src-news-newsis-balance-project-2019  국가균형발전 프로젝트 선정(예타면제)
  basic_plan     같음                 KR=2022-04    DB=2022-04-22 src=src-kric-gazette  기본계획 고시 (국토교통부 제2022-195호)
  basic_design   같음                 KR=2022-11    DB=2022-11    src=src-kr-major-projects-conventional  석문산단 인입철도 제1,2공구 노반 기본설계 착수

## 광주송정~순천 철도건설 → plan-gyeongjeonseon-gwangjusongjeong-suncheon
  plan_listed    같음                 KR=2011-04    DB=2011-04    src=src-molit-nrp2-plan  제2차 국가철도망 구축계획(2011~2020) 반영
  prefeasibility 같음                 KR=2012-12    DB=2012-12    src=src-kr-major-projects-conventional  사전타당성조사 검토(국토해양부, B/C 0.82)
  feasibility    날짜 다름              KR=2018-11    DB=2019-12    src=src-kr-major-projects-conventional  예비타당성 조사(1차) 완료(KDI, B/C 0.85, AHP 0.49)
  basic_plan     날짜 다름              KR=2020-05    DB=2023-03-14 src=src-kric-gazette  타당성조사 및 기본계획 수립 및 고시(국토교통부)
  basic_design   날짜 다름              KR=2024-06    DB=2023-08    src=src-kr-major-projects-conventional  궤도분야 기본설계 착수
  detail_design  날짜 다름              KR=2023-08    DB=2024-05    src=src-kr-major-projects-conventional  기타공사(제2,5공구) 노반 기본 및 실시설계 착수

## 충북선 고속화 건설사업 → plan-chungbukseon-jochiwon-bongyang
  plan_listed    날짜 다름              KR=2016-06    DB=2011-04    src=src-molit-nrp2-plan  제3차 국가철도망 구축계획 신규사업 반영(국토교통부)
  prefeasibility 같음                 KR=2015-12    DB=2015-12    src=src-kr-major-projects-conventional  사전타당성조사(`11년 2차망, 공단, B/C 0.3~0.8)
  feasibility    날짜 다름              KR=2017-01    DB=2019-01-29 src=src-news-newsis-balance-project-2019  예비타당성조사 착수(KDI)
  basic_plan     날짜 다름              KR=2019-08    DB=2023-12-01 src=src-kric-gazette  기본계획 수립 용역 착수
  basic_design   같음                 KR=2024-08    DB=2024-08    src=src-kr-major-projects-conventional  기타공사 통합기본설계 착수(제1,5공구)
  detail_design  날짜 다름              KR=2025-07    DB=2025-06-19 src=src-news-redaily-chungbuk-turnkey-2025  턴키공사 노반 실시설계 착수(제2,3,4공구)

## 가덕도신공항 접근철도 → None
  feasibility    KR만                KR=2022-04    DB=-            예비타당성조사 면제(기획재정부 재정사업평가위원회)
  basic_plan     KR만                KR=2024-09    DB=-            기본계획 고시(국토교통부고시 제2024-464호)

## 문경~김천 철도건설 → plan-mungyeong-jeomchonseon-mungyeong-jeomchon-gimcheon
  plan_listed    날짜 다름              KR=2016-06    DB=2006-03    src=src-molit-nrp1-notice  제3차 국가철도망 구축계획 반영
  feasibility    같음                 KR=2023-01    DB=2023-01    src=src-kr-project-status-conventional  예비타당성조사 완료(B/C 0.58, AHP 0.616)
  basic_plan     날짜 다름              KR=2025-06    DB=2024-12    src=src-kr-major-projects-conventional  기본계획 고시(국토교통부고시 제2025-294호)
  basic_design   같음                 KR=2026-01    DB=2026-01    src=src-kr-project-status-conventional  노반분야 기본설계 착수(1,2,3,4공구)

## 새만금항 인입철도 건설사업 → plan-saemangeumseon-daeya-saemangeumhang
  plan_listed    날짜 다름              KR=2016-06    DB=2011-04    src=src-molit-nrp2-plan  제3차 국가철도망 구축계획 반영('16∼‘25)
  prefeasibility 같음                 KR=2019-05    DB=2019-05    src=src-kr-major-projects-conventional  사전타당성조사 완료(B/C 1.11)
  feasibility    같음                 KR=2021-12    DB=2021-12    src=src-kr-major-projects-conventional  예비타당성조사(B/C 0.83, AHP 0.617)
  basic_plan     날짜 다름              KR=2022-05    DB=2025-11-12 src=src-kric-gazette  기본계획 수립 용역 착수
  basic_design   DB만                KR=-          DB=2026-08-13 src=src-news-smarttoday-saemangeum-design-2026

## 호남선 고속화 건설사업 → plan-honamseon-gasuwon-nonsan
  plan_listed    같음                 KR=2016-06    DB=2016-06-27 src=src-molit-nrp3-notice  제3차 국가철도망 구축계획 반영('16∼‘25)
  prefeasibility KR만                KR=2019-03    DB=-            사전타당성조사 완료(B/C 1.11)
  feasibility    날짜 다름              KR=2022-09    DB=2022-08-24 src=src-moef-press-2022-08-24-fiscal-committee-3rd  예비타당성조사(B/C 0.83, AHP 0.617)
  basic_plan     날짜 다름              KR=2023-01    DB=2025-12-24 src=src-kric-gazette  타당성 조사 및 기본계획 수립 용역 착수
  basic_design   DB만                KR=-          DB=           src=src-kr-project-status-conventional

 {'DB만': 47, '날짜 다름': 55, 'KR만': 48, '같음': 36, '약한 출처': 5}
```
