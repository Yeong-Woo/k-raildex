"""round-09 답변 반영 — 2026-12-03 (docs/review/round-09.md Q157·Q158).

Q157(B): 위키를 출처로 가리키던 11건(단계 이력 2·계획 반영 내역 7·노선 선형 2)의 출처를 수기 정리(src-manual-curation)로 바꾼다. 사실은 그대로.
Q158(A): 용인에버라인운영(주)을 운영기관으로 등록하고 에버라인의 위탁 운영사(contracted_operator)로 잇는다(용인특례시 2023-04-06 발표 보도).
        정식 명칭 묶음(cs-2026-12-03-6a917730)은 따로 승인한다.
사용: python3 round09_answers_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
WIKI = ('src-namuwiki', 'src-wikipedia-ko')
MANUAL = 'src-manual-curation'

# ---------------------------------------------------------------- Q157
ops, n = [], 0
PLANS = ['plan-gtx-b', 'plan-sinansan-line', 'plan-seoul-dmc-line', 'plan-seoul-dongbuk-line', 'plan-seoul-mokdong-line',
         'plan-seoul-myeonmok-line', 'plan-seoul-seobu-line', 'plan-seoul-sillim-line', 'plan-seoul-ui-sinseol-extension']
for pid in PLANS:
    cur = get('plan', pid)
    data = {}
    evs = [({**e, 'source_id': MANUAL} if e['source_id'] in WIKI else e) for e in cur['stage_events']]
    refs = [({**r, 'source_id': MANUAL} if r.get('source_id') in WIKI else r) for r in cur['refs']]
    if evs != cur['stage_events']:
        data['stage_events'] = evs
        n += sum(1 for a, b in zip(evs, cur['stage_events']) if a != b)
    if refs != cur['refs']:
        data['refs'] = refs
        n += sum(1 for a, b in zip(refs, cur['refs']) if a != b)
    if data:
        ops.append({'op': 'update', 'entity_type': 'plan', 'id': pid, 'data': data})
for lid in ('line-sinbundangseon-seobukbu-yeonjang-yongsan-samsong', 'line-ctx'):
    cur = get('line', lid)
    geoms = [({**g, 'source_id': MANUAL} if g['source_id'] in WIKI else g) for g in cur['geometries']]
    n += sum(1 for a, b in zip(geoms, cur['geometries']) if a != b)
    if geoms != cur['geometries']:
        ops.append({'op': 'update', 'entity_type': 'line', 'id': lid, 'data': {'geometries': geoms}})
print('바꾸는 행', n)
submit('위키 출처 11건 → 수기 정리(round-09 Q157)', '사용자 결정(2026-12-03): 사실은 두고 출처만 수기 정리로 바꾼다. 위키·OSM 은 참고 자료.',
       ops, APPLY)

# ---------------------------------------------------------------- Q158
SRC = 'src-news-metroseoul-yongin-everline-operator-2023-04-07'
OP = 'op-yongin-everline-operation'
ops = []
if not get('operator', OP):
    ops.append({'op': 'create', 'entity_type': 'operator', 'data': {
        'id': OP, 'name_ko': '용인에버라인운영', 'name_full': '용인에버라인운영(주)', 'kind': 'other', 'status': 'active',
        'checked_at': '2026-12-03',
        'provenance_note': '용인특례시 2023-04-06 발표(보도): 용인경량전철 운영 및 유지관리(3차) 계약의 관리운영사. 다원시스(주) 등 컨소시엄. 계약기간 2033-07 말까지',
        'sources': [{'source_id': SRC, 'field': None, 'locator': None, 'note': None}]}})
line = get('line', 'line-everline')
if not any(o['operator_id'] == OP for o in line['operators']):
    ops.append({'op': 'update', 'entity_type': 'line', 'id': 'line-everline', 'data': {
        'operators': line['operators'] + [{'operator_id': OP, 'role': 'contracted_operator',
                                           'note': '사업시행자 용인경량전철(주)의 위탁 — 운영 및 유지관리(3차) 계약, 2033-07 말까지'}]}})
submit('용인에버라인운영 등록·에버라인 위탁 운영사(round-09 Q158)', '사용자 결정(2026-12-03): 위탁 운영사도 등록(GTX-A 와 같은 모양). 근거 = 용인특례시 발표 보도.',
       ops, APPLY)
