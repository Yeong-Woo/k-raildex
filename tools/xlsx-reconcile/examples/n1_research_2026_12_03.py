"""N1 공식 출처 조사 나머지 — 2026-12-03 (todo-qa-261203 N1, QA D-14).

용인경전철 운영기관: 도감의 `op-yongin-lrt`("용인경전철")는 이관 때 노선의 운영기관 글자에서 만든 이름이다.
용인특례시 2023-04-06 발표(보도): 사업시행자 = 용인경량전철(주), 관리운영사 = 용인에버라인운영(주)(운영 및 유지관리 3차 계약, ~2033-07).
시 원문을 확보하지 못해 검수 대기로 올린다(결정 10). 정식 명칭 칸만 채우고 이름·종류는 그대로 둔다.
사용: python3 n1_research_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SRC = {'id': 'src-news-metroseoul-yongin-everline-operator-2023-04-07', 'group_id': 'sg-media', 'type': 'news',
       'license': '언론 보도 (사실 확인용, 출처 표시)', 'license_class': 'restricted', 'retrieved_at': '2026-12-03',
       'checked_at': '2026-12-03', 'refresh': 'once', 'review_status': 'unverified',
       'publisher': '메트로신문', 'attribution': '메트로신문 2023-04-07',
       'title': '용인특례시, 용인경량전철 새 운영사 용인에버라인운영(주) 선정 (메트로신문, 2023-04-07)',
       'url': 'https://www.metroseoul.co.kr/article/20230406500589', 'published': {'value': '2023-04-07', 'precision': 'day'},
       'note': '용인특례시 2023-04-06 발표: 사업시행자 용인경량전철(주)와 용인에버라인운영(주)의 운영 및 유지관리(3차) 계약 승인. 계약기간 8월부터 2033-07 말까지 10년'}
cur = get('operator', 'op-yongin-lrt')
assert cur['name_full'] is None, cur['name_full']
srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources']]
ops = ([] if get('source', SRC['id']) else [{'op': 'create', 'entity_type': 'source', 'data': SRC}]) + [
    {'op': 'update', 'entity_type': 'operator', 'id': cur['id'], 'data': {
        'name_full': '용인경량전철(주)', 'checked_at': '2026-12-03',
        'editor_note': '사업시행자 = 용인경량전철(주). 운영·유지관리는 용인에버라인운영(주)에 위탁(3차 계약, 2033-07 말까지) — 위탁 운영사를 따로 등록할지는 미정',
        'sources': srcs + [{'source_id': SRC['id'], 'field': 'name_full', 'locator': None, 'note': '사업시행자 표기'}]}}]
submit('용인경전철 운영기관 정식 명칭(보도 근거, 검수 대기)',
       'QA D-14(2026-12-03): 용인특례시 2023-04-06 발표를 옮긴 보도. 시 원문 미확보라 승인하지 않고 올린다.', ops, APPLY, approve=False)
