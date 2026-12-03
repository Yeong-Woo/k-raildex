"""언론 보도로 확인한 정정 — 검수 대기 묶음으로 올린다 — 2026-12-03 (todo-qa-261203 B8, QA D-2·D-3, 결정 10).

공식 발표를 옮긴 보도는 있으나 기관의 원문(보도자료·고시)을 찾지 못한 것. 승인은 사용자가 관리 앱에서 한다.
1) 인천공항 자기부상철도: 휴업 → 운영 중. 인천국제공항공사·인천시 발표(보도): 2025-10-17 운영 재개, 관광·체험열차로 변경,
   도시철도 폐업·전용궤도(궤도운송법) 승인. 철도 노선·운행 노선의 상태만 바꾼다(종류·법적 분류·역 이름은 원문 확인 뒤).
2) 동북선: 개통 목표 2027-11 → 2028-08. 서울시장 2026-11-17 시의회 시정질문 답변(보도): 준공 2028-08, 2028-08-21 까지 준공하지 못하면 지체상금.
사용: python3 qa_press_drafts_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
NEWS = {'group_id': 'sg-media', 'type': 'news', 'license': '언론 보도 (사실 확인용, 출처 표시)', 'license_class': 'restricted',
        'retrieved_at': '2026-12-03', 'checked_at': '2026-12-03', 'refresh': 'once', 'review_status': 'unverified'}
srcs_of = lambda rec: [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in rec.get('sources', [])]


def source_ops(items):
    return [{'op': 'create', 'entity_type': 'source', 'data': {**NEWS, **s}} for s in items if not get('source', s['id'])]


# ---------------------------------------------------------------- 1) 자기부상철도
MAGLEV = [
    {'id': 'src-news-segye-incheon-maglev-2025-10-19', 'publisher': '세계일보', 'attribution': '세계일보 2025-10-19',
     'title': '인천공항 자기부상열차 다시 달린다 (세계일보, 2025-10-19)', 'url': 'https://www.segye.com/newsView/20251019508616',
     'published': {'value': '2025-10-19', 'precision': 'day'},
     'note': '인천국제공항공사 2025-10-19: 휴업 중이던 자기부상열차를 관광·체험열차로 변경해 17일부터 운영. 휴업 기간에 도시철도 폐업·전용궤도 승인 등 인허가 완료'},
    {'id': 'src-news-incheontoday-incheon-maglev-2025-10-17', 'publisher': '인천투데이', 'attribution': '인천투데이 2025-10-17',
     'title': '39개월 멈춘 인천공항 자기부상철도, 17일 운행 재개 (인천투데이, 2025-10-17)',
     'url': 'https://www.incheontoday.com/news/articleView.html?idxno=309716',
     'published': {'value': '2025-10-17', 'precision': 'day'},
     'note': '인천시: 2016-02 개통, 2022-07 운행 중단, 2025-10-17 운영 재개. 도시철도 → 궤도운송시설(체험형·공항이동지원형) 전환'},
]
ops = source_ops(MAGLEV)
for et, eid in (('line', 'line-incheon-airport-maglev'), ('service', 'svc-sudogwon-jagibusang')):
    cur = get(et, eid)
    assert cur['status'] == 'suspended', (eid, cur['status'])
    ops.append({'op': 'update', 'entity_type': et, 'id': eid, 'data': {
        'status': 'operating', 'checked_at': '2026-12-03',
        'sources': srcs_of(cur) + [{'source_id': s['id'], 'field': 'status', 'locator': None,
                                    'note': '2025-10-17 운영 재개(관광·체험열차, 전용궤도)'} for s in MAGLEV]}})
submit('인천공항 자기부상철도 휴업 → 운영 중(보도 근거, 검수 대기)',
       'QA D-2(2026-12-03): 인천국제공항공사·인천시 발표(보도 2건) — 2025-10-17 운영 재개. 기관 원문 미확보라 승인하지 않고 올린다. '
       '남은 확인: 운행 노선의 종류(도시철도 → 궤도운송시설), 수도권 전철 여부, 1번 정거장 이름(인천공항1터미널), 소속 노선에 든 공항철도.',
       ops, APPLY, approve=False)

# ---------------------------------------------------------------- 2) 동북선
DB = [{'id': 'src-news-newspim-dongbuk-2026-11-19', 'publisher': '뉴스핌', 'attribution': '뉴스핌 2026-11-19',
       'title': '오세훈 "동북선 경전철 개통 연기 송구...28년 8월 준공 만전" (뉴스핌, 2026-11-19)',
       'url': 'https://www.newspim.com/news/view/20261119001137', 'published': {'value': '2026-11-19', 'precision': 'day'},
       'note': '서울시의회 제340회 정례회 시정질문 답변(2026-11-17): 개통이 2027-11 에서 2028-08 로 연기. 사업시행자 12.4개월 요구 → 9.3개월로 조정, '
               '2028-08-21 까지 준공하지 못하면 지체상금'}]
ops = source_ops(DB)
cur = get('plan', 'plan-seoul-dongbuk-line')
ms = cur['milestones']
assert len(ms) == 1 and ms[0]['expected']['value'] == '2027-11', ms
ops.append({'op': 'update', 'entity_type': 'plan', 'id': cur['id'], 'data': {
    'milestones': [{'stage': 'opened', 'expected': {'value': '2028-08', 'precision': 'month'}, 'basis': 'press',
                    'as_of': {'value': '2026-11-17', 'precision': 'day'}, 'source_id': DB[0]['id'],
                    'note': '서울시장 시의회 답변(보도): 준공 2028-08(2028-08-21 까지). 종전 목표 2027-11'}],
    'sources': srcs_of(cur) + [{'source_id': DB[0]['id'], 'field': 'milestones', 'locator': None, 'note': None}],
    'checked_at': '2026-12-03'}})
submit('동북선 개통 목표 2027-11 → 2028-08(보도 근거, 검수 대기)',
       'QA D-3(2026-12-03): 서울시장 2026-11-17 시의회 답변(뉴스핌 2026-11-19). 서울시 원문 미확보라 승인하지 않고 올린다.',
       ops, APPLY, approve=False)
