"""동해선 광역전철 태화강 → 북울산 연장 묶음을 검수 대기(draft)로 — 2026-12-04(todo-261204 4절 W-6 결정: 동해선 광역전철 연장).

근거 계획: 태화강~북울산 광역철도(plan-taehwagang-bukulsan) — 국토교통부고시 제2022-493호 기본계획 "태화강역∼북울산역 간 전동차 연장운행을
위한 시설 구축(기존선 활용)". 북울산 정거장(ls-donghae--bugulsan)은 이미 운영 중(일반열차) — 광역전철 정차만 늘린다.
승인하지 않는다. 개통 발표가 나오면 빈칸(연장 개통일·출처, 계획 단계 이력 "개통")을 채워 승인한다(docs/review/plan-new-lines-2026-12-04.md).
사용: python3 donghae_metro_bugulsan_draft_2026_12_04.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

sv = get('service', 'svc-busan-donghae')
pats = []
for p in sv['stop_patterns']:
    p = {k: p.get(k) for k in ('code', 'name_ko', 'name_en', 'type', 'note', 'stops')}
    if p['code'] == 'local' and p['stops'][-1] == 'ls-donghae--taehwagang':
        p['stops'] = p['stops'] + ['ls-donghae--bugulsan']
        p['note'] = ((p['note'] or '') + ' 태화강~북울산 연장(개통 발표 뒤 승인)').strip()
    pats.append(p)
ops = [{'op': 'update', 'entity_type': 'service', 'id': 'svc-busan-donghae', 'data': {'stop_patterns': pats}}]
submit('동해선 광역전철 북울산 연장(검수 대기 — 개통 발표 뒤 승인)',
       'todo-261204 4절 W-6(2026-12-04 결정): 태화강~북울산은 동해선 광역전철 연장. 빈칸: 연장 개통일·출처, 계획 단계 이력 "개통".',
       ops, '--apply' in sys.argv, approve=False)
