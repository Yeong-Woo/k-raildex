---
name: xlsx-reconcile
description: 사용자가 철도 자료 엑셀(.xlsx — 공공데이터포털·레일포털·운영기관의 역사·철도 노선 정보)을 올리고 도감과 비교·누락 반영을 요청할 때. 추출 → 자료 판별(열 이름 ≠ 뜻) → 정거장 대응 → 빈 칸만 반영 → notes 기록.
---

# 엑셀 대조·반영

절차 전체는 `tools/xlsx-reconcile/README.md` 를 읽고 따른다. 요약:

1. 올린 파일을 스크래치 `<작업>/xlsx/` 로 복사 → `python3 tools/xlsx-reconcile/xlsx_to_tsv.py <작업>/xlsx/*.xlsx`, `sh tools/xlsx-reconcile/db_extract.sh <작업>`.
2. 이미 등록된 출처(같은 시트 이름·기준일)인지 확인. 열 이름이 아니라 값으로 뜻을 정한다 — 노선번호(고시 322) / 노선코드(I28A1) / 역번호(노선별 140, `line_station.station_code`) / 역코드(코레일 전산, 역 그룹 `korail_stn_cd`)(docs/spec/03-data-model.md 3-2-1절).
3. 자료 품질 검사(열 밀림·옛 체계·"해당없음" 값·섞인 칸)를 다른 자료나 도감과 맞춰 본다.
4. 라운드 스크립트 `tools/xlsx-reconcile/examples/<자료>_<날짜>.py` 를 `reconcile_lib` 로 만든다(예: `korail_2026_12_01.py`). `--apply` 없이 보고서 확인 → `--apply`.
5. 규칙: 빈 칸만 채움, 다른 값은 보고만, 자료 둘이 다르면 반영 안 함, 새 자료는 출처 먼저, 쓰기는 관리 API 변경 묶음만.
6. `docs/review/notes.md` 에 결과 절, 결정은 `docs/decisions.md`. 사용자 판단이 필요한 차이(기존 값과 다른 공식 값 등)는 질문 후보로.
