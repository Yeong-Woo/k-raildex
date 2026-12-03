"""위례선 개통 목표 정정(초안) — 2026-12-03 (todo-qa-261203 B0, QA D-3).

도감: 개통 목표 2026-12(서울시 2026-01-26 보도자료). 서울시는 2026-10-28 브리핑에서 연내 개통 무산을 밝혔다 —
교통시설안전진단을 2027-03 까지 마치고 서울경찰청 교통안전심의·안전시설 보완·철도종합시험운행을 거쳐 개통,
확정 개통 일정은 2027 상반기에 발표. "2027-03 개통"(위키)은 안전진단 완료 목표를 잘못 옮긴 것이다.
서울시 보도자료 원문은 찾지 못해 근거가 언론 보도 2건뿐이다 → 결정 10 에 따라 승인하지 않고 검수 대기로 둔다.
사용: python3 wirye_open_target_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

PLAN = 'plan-seoul-wirye-line'
NEWS = {'group_id': 'sg-media', 'type': 'news', 'license': '언론 보도 (사실 확인용, 출처 표시)', 'license_class': 'restricted',
        'published': {'value': '2026-10-28', 'precision': 'day'}, 'retrieved_at': '2026-12-03', 'checked_at': '2026-12-03',
        'refresh': 'once', 'review_status': 'unverified'}
SOURCES = [
    {'id': 'src-news-hankookilbo-wirye-tram-2026-10-28', 'publisher': '한국일보', 'attribution': '한국일보 2026-10-28',
     'title': '공사 97% 끝난 위례선 트램, 안전 심의 지연에 연내 개통 무산 (한국일보, 2026-10-28)',
     'url': 'https://www.hankookilbo.com/news/article/amp/A2026102814120004984',
     'note': '서울시 도시기반시설본부장 2026-10-28 시청 브리핑: 연내 개통 무산. 교통시설안전진단 2027-03 까지 → 서울경찰청 교통안전심의 → 안전시설 보완 → 철도종합시험운행. 확정 개통 일정은 2027 상반기 중 발표'},
    {'id': 'src-news-sedaily-wirye-tram-2026-10-28', 'publisher': '서울경제', 'attribution': '서울경제 2026-10-28',
     'title': '위례선 트램 12월 개통 무산…안전심의 지연에 내년으로 (서울경제, 2026-10-28)',
     'url': 'https://m.sedaily.com/article/20107107',
     'note': '개통이 2026-12 에서 내년 이후로 연기. 2027-03 안전진단 완료 목표, 상반기 개통 일정 발표'},
]
ops = [{'op': 'create', 'entity_type': 'source', 'data': {**NEWS, **s}} for s in SOURCES if not get('source', s['id'])]

cur = get('plan', PLAN)
ms = cur['milestones']
assert len(ms) == 1 and ms[0]['expected']['value'] == '2026-12', ms
new_ms = [{'stage': 'opened', 'expected': {'value': '2027', 'precision': 'year'}, 'basis': 'press',
           'as_of': {'value': '2026-10-28', 'precision': 'day'}, 'source_id': SOURCES[0]['id'],
           'note': '서울시 2026-10-28 브리핑(보도): 2026-12 개통 무산, 내년으로 연기. 확정 개통 일정은 2027 상반기에 발표 예정 — 월은 미확정'}]
srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources']]
srcs += [{'source_id': s['id'], 'field': 'milestones', 'locator': None, 'note': None} for s in SOURCES]
desc = cur['description'].replace(
    '개통 목표 2026-12(서울시 2026-01-26·03 재확인).',
    '개통 목표였던 2026-12 는 무산(서울시 2026-10-28 브리핑, 보도): 트램 구간의 도로·철도 법적 지위를 둘러싼 이견으로 교통안전심의가 늦어져, '
    '교통시설안전진단(2027-03 까지) → 서울경찰청 교통안전심의 → 안전시설 보완 → 철도종합시험운행을 거쳐 개통하며 확정 일정은 2027 상반기에 발표.')
assert desc != cur['description']
ops.append({'op': 'update', 'entity_type': 'plan', 'id': PLAN,
            'data': {'milestones': new_ms, 'sources': srcs, 'description': desc, 'checked_at': '2026-12-03'}})
submit('위례선 개통 목표 2026-12 → 2027(보도 근거, 검수 대기)',
       'QA D-3(2026-12-03): 서울시 2026-10-28 브리핑으로 연내 개통 무산. 서울시 보도자료 원문 미확보 — 언론 2건 근거라 승인하지 않고 올린다.',
       ops, '--apply' in sys.argv, approve=False)
