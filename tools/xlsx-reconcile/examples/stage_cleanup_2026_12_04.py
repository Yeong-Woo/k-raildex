"""단계 이력·추진 방식 정리 — 2026-12-04(docs/design/plan-stage-procedure.md 7절, 정리안 docs/review/stage-cleanup-2026-12-04.md, 사용자 확인).

0013 뒤. 한 변경 묶음:
  A. 손으로 넣은 "상위계획 반영"(plan_listed) 이력 551건 — 반영 항목에서 계산하므로 지운다. 예외(사용자 확인):
     · 휴면 2(제2차 인천 도시철도망 고시 제2026-75호에 없음) · 구상 26 · 민간제안 2(면목선은 같은 출처의 적격성조사·제3자 제안공고도 더함)
     · 반영 항목으로 5(대도시권 광역교통 시행계획 3 · 서울 제3차 도시철도망(안) 2) · 인천1호선 송도8공구 연장 → 2차 순환3호선 통합 계보
  B. "실시설계" 이력 43건 — 관보·고시 출처나 실시계획·사업계획 승인 메모 → 실시계획 승인 32, 실시협약 → 실시협약 체결 1, 그 밖 그대로.
     광주송정~순천의 실시설계 중 일어난 일 3건은 이력에서 빼고 그 사업의 실시설계 이력 메모에 덧붙인다
  C. 추진 방식 — 민간투자 9(공식 근거: 국가철도공단 사업명 BTO·BTL, 민간사업비, 실시협약 이력) · 도시철도 40(반영 항목이 도시철도망 계획에만). 나머지는 비움
이력의 순서는 DB 와 API 가 같다(date_from NULLS LAST, id). 사용: python3 stage_cleanup_2026_12_04.py [--apply]  (--apply 면 검수 대기로 만들고 미리 돌린 결과를 보인다 — 승인은 따로)
"""
import json
import re
import subprocess
import sys

sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import api, get, submit

APPLY = '--apply' in sys.argv
TODAY = '2026-12-04'


def sql(q: str) -> list[dict]:
    out = subprocess.run(['docker', 'exec', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c',
                          f"SELECT coalesce(json_agg(t), '[]') FROM ({q}) t"], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


# --- 결정(사용자 확인 2026-12-04) ---
TO_DORMANT = {568, 560}
TO_CONCEPT = {567, 521, 226, 796, 240, 244, 248, 323, 308, 372, 516, 518, 552, 559, 565, 599, 603, 610, 794, 846, 848, 856,
              822, 828, 830, 837}
TO_PROPOSAL = {820, 838}
TO_ITEM = {  # 이력 id → (상위 계획, 원문 표기 — 메모의 계획 이름)
    149: 'pp-wide-area-transport', 221: 'pp-wide-area-transport', 963: 'pp-wide-area-transport',
    819: 'pp-metro-seoul-3', 855: 'pp-metro-seoul-3',
}
MERGE_LINK = ('pi-metro-incheon-1-incheon-1-songdo-8', 'pi-metro-incheon-2-incheon-circular-3',
              '제2차 인천 도시철도망(고시 제2026-75호)에서 단독 노선이 아니라 순환3호선과 통합(2024-12 공청회 보도)')
MYEONMOK_EXTRA = [  # 면목선 820 메모의 같은 출처 사실
    ('pfi_test', {'value': '2009-08-16', 'precision': 'day'}, '민자적격성조사 완료'),
    ('third_party_notice', {'value': '2011-07-28', 'precision': 'day'}, '제3자 제안공고. 2011-12-15 사업제안자 평가에서 협상대상자 미지정으로 민자 추진 중단'),
]
PPP = ['plan-sinansan-line', 'plan-gtx-a-unjeong-samseong', 'plan-gtx-b', 'plan-gtx-c', 'plan-bujeon-masan-line',
       'plan-daejanghongdaeseon-bucheondaejang-hongdaeipgu', 'plan-seoul-dongbuk-line',
       'plan-wiryegwacheonseon-bokjeong-jeongbugwacheoncheongsa', 'plan-seoul-seobu-line']
GS_SUNCHEON = 'plan-gyeongjeonseon-gwangjusongjeong-suncheon'
GS_FOLD = {'2024-08', '2025-11-12', '2026-09-15'}  # 실시설계 중 일어난 일 → 2024-05 실시설계 이력 메모로

# --- 읽기 ---
events = sql("""SELECT e.id, e.plan_id, e.stage, e.kind, e.date_value, e.source_id, coalesce(e.note,'') AS note,
                       row_number() OVER (PARTITION BY e.plan_id ORDER BY e.date_from NULLS LAST, e.id) - 1 AS idx
                  FROM plan_stage_event e JOIN plan p ON p.id = e.plan_id AND p.deleted_at IS NULL""")
by_plan: dict[str, list[dict]] = {}
for e in events:
    by_plan.setdefault(e['plan_id'], []).append(e)
urban = [r['id'] for r in sql("""SELECT p.id FROM plan p WHERE p.deleted_at IS NULL AND p.delivery IS NULL
  AND EXISTS (SELECT 1 FROM plan_item_plan ip JOIN plan_item i ON i.id=ip.item_id AND i.deleted_at IS NULL JOIN plan_program pp ON pp.id=i.program_id
              WHERE ip.plan_id=p.id AND pp.kind='metro_network')
  AND NOT EXISTS (SELECT 1 FROM plan_item_plan ip JOIN plan_item i ON i.id=ip.item_id AND i.deleted_at IS NULL JOIN plan_program pp ON pp.id=i.program_id
              WHERE ip.plan_id=p.id AND pp.kind='national_rail')""") if r['id'] not in PPP]


DD_KEEP = {258}  # 동탄도시철도 실시설계도서 제출 — 메모의 '사업계획 승인'은 앞으로의 절차(사용자 확인 표대로 실시설계)


def dd_class(e: dict) -> str:
    if e['id'] in DD_KEEP:
        return 'detail_design'
    if re.search(r'실시협약', e['note']):
        return 'concession'
    if re.search(r'실시계획|사업계획\s*(변경\s*)?승인', e['note']) or e['source_id'].startswith(('src-kric-gazette', 'src-gosi')):
        return 'implementation_approved'
    return 'detail_design'


touched = {e['plan_id'] for e in events if e['stage'] in ('plan_listed', 'detail_design')} | set(PPP) | set(urban)
ops, items_new, stats = [], [], {}


def count(k):
    stats[k] = stats.get(k, 0) + 1


for pid in sorted(touched):
    rec = get('plan', pid)
    cur = rec['stage_events']
    db = by_plan.get(pid, [])
    assert len(cur) == len(db), (pid, len(cur), len(db))
    new = []
    fold_notes = []
    for e, c in zip(db, cur):
        c = dict(c)
        assert c['stage'] == e['stage'] and (c.get('source_id') == e['source_id']), (pid, e['id'])
        if e['stage'] == 'plan_listed':
            if e['id'] in TO_DORMANT:
                c['stage'] = 'dormant'; count('휴면')
            elif e['id'] in TO_CONCEPT:
                c['stage'] = 'concept'; count('구상')
            elif e['id'] in TO_PROPOSAL:
                c['stage'] = 'private_proposal'; count('민간제안')
                if e['id'] == 820:
                    for st, d, note in MYEONMOK_EXTRA:
                        new.append({'stage': st, 'kind': 'reached', 'date': d, 'note': note, 'source_id': e['source_id'],
                                    'origin': 'manual', 'bc': None, 'ahp': None}); count('민간제안 단계 추가')
            else:
                if e['id'] in TO_ITEM:
                    items_new.append((pid, TO_ITEM[e['id']], e)); count('반영 항목으로')
                else:
                    count('지움')
                continue
        elif e['stage'] == 'detail_design':
            if pid == GS_SUNCHEON and e['date_value'] in GS_FOLD:
                fold_notes.append(f"{e['date_value']}: {e['note']}(출처 {e['source_id']})"); count('메모로 합침')
                continue
            k = dd_class(e)
            c['stage'] = k
            count({'implementation_approved': '실시계획 승인', 'concession': '실시협약 체결', 'detail_design': '실시설계 그대로'}[k])
        new.append(c)
    if fold_notes:
        tgt = next(x for x in new if x['stage'] == 'detail_design' and x['date'].get('value') == '2024-05')
        tgt['note'] = ' · '.join([tgt.get('note') or '', *fold_notes]).strip(' ·')
    data = {}
    if new != cur:
        data['stage_events'] = new
    want = 'ppp' if pid in PPP else ('urban' if pid in urban else None)
    if want and rec.get('delivery') != want:
        data['delivery'] = want; count('민간투자' if want == 'ppp' else '도시철도')
    if data:
        ops.append({'op': 'update', 'entity_type': 'plan', 'id': pid, 'data': data, 'expected_version': rec['version']})

# 반영 항목(지운 이력 대신)
used = set()
for pid, prog, e in items_new:
    iid = f"pi-{prog.removeprefix('pp-')}-{pid.removeprefix('plan-')}"
    n = 2
    while iid in used or get('plan_item', iid):
        iid = f"pi-{prog.removeprefix('pp-')}-{pid.removeprefix('plan-')}-{n}"; n += 1
    used.add(iid)
    ops.append({'op': 'create', 'entity_type': 'plan_item', 'data': {
        'id': iid, 'program_id': prog, 'class': 'new', 'source_id': e['source_id'], 'checked_at': TODAY,
        'note': f"단계 이력 '상위계획 반영'({e['date_value']})에서 옮김 — {e['note']}"[:1000],
        'plans': [{'plan_id': pid, 'part': None}]}})

# 통합 계보
a, b, note = MERGE_LINK
to = get('plan_item', b)
preds = [{'from_item_id': p['from_item_id'], 'note': p.get('note')} for p in to.get('predecessors', [])]
if not any(p['from_item_id'] == a for p in preds):
    ops.append({'op': 'update', 'entity_type': 'plan_item', 'id': b, 'expected_version': to['version'],
                'data': {'predecessors': [*preds, {'from_item_id': a, 'note': note}]}})
    count('통합 계보')

print(json.dumps(stats, ensure_ascii=False))
cid = submit('단계 이력·추진 방식 정리(0013 — 상위계획 반영 → 최초 추진 근거, 실시계획 승인, 민간투자·도시철도)',
             'docs/design/plan-stage-procedure.md 7절 결정 · docs/review/stage-cleanup-2026-12-04.md 정리안(사용자 확인 2026-12-04)',
             ops, APPLY, approve=False)
if cid:
    r = api('POST', f'changesets/{cid}/preview', {})
    r = r.get('data') or r
    print('미리 돌리기:', r.get('ok'), len(r.get('results', [])))
