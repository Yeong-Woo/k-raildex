"""국가철도공단 주요사업현황·사업실명제 반영 — 2026-12-04(반영안 docs/review/kr-apply-2026-12-04.md, 사용자 결정: 수치·출처·새 사업은 바로, 단계 이력은 검수 대기).

데이터: kr_projects_2026_12_04.json(docs/raw-kr-file 원문에서 뽑은 값 — metrics 243줄, stage 151줄)
  묶음 1(승인): 출처 — 주요사업현황 3개 확인일, 사업실명제 7개 새로 · 새 계획 사업 2(GTX-B 용산~상봉 재정구간, 가덕도신공항 접근철도)
               · 사업 수치(주요사업현황 2026-09 + 사업실명제 연도별 총사업비)
  묶음 2(검수 대기): 단계 이력 — 추가 · 출처 보강(같은 날, 도감 출처가 보도뿐) · 날짜 바꿈(도감 출처가 관보·고시가 아님 — 옛 값은 메모)
사용: python3 kr_projects_2026_12_04.py [--apply]
"""
import json
import os
import sys

sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import api, get, submit

APPLY = '--apply' in sys.argv
TODAY = '2026-12-04'
DATA = json.load(open(os.path.join(os.path.dirname(__file__), 'kr_projects_2026_12_04.json')))
YS, GD = 'plan-gtx-b-yongsan-sangbong', 'plan-gadeokdo-airport-access-rail'
BOARDS = {'2026': '1100646', '2025': '1100597', '2024': '1100569', '2023': '1100515', '2022': '1100472', '2021': '1100363',
          '2016-2020': '1100123'}


def fz(date: str) -> dict:
    return {'value': date, 'precision': {4: 'year', 7: 'month', 10: 'day'}[len(date)]}


# ---------------- 묶음 1 ----------------
ops1 = []
for sid in ('src-kr-major-projects-hsr', 'src-kr-major-projects-conventional', 'src-kr-major-projects-wide'):
    s = get('source', sid)
    if s['checked_at'] != TODAY:
        ops1.append({'op': 'update', 'entity_type': 'source', 'id': sid, 'expected_version': s['version'],
                     'data': {'checked_at': TODAY, 'retrieved_at': TODAY,
                              'note': (s.get('note') or '') + ' · 2026-12-04 다시 수집(공정률 \'26.9월 기준, 36개 사업 — docs/raw-kr-file/주요사업현황)'}})
for y, bid in BOARDS.items():
    sid = f'src-kr-silmyeong-{y}'
    if get('source', sid):
        continue
    ops1.append({'op': 'create', 'entity_type': 'source', 'data': {
        'id': sid, 'group_id': 'sg-kr', 'title': f'국가철도공단 {y}년 사업실명제 대상사업(사업내역서)', 'publisher': '국가철도공단',
        'type': 'official_page', 'url': f'https://www.kr.or.kr/boardCnts/list.do?boardID={bid}', 'license': '공공저작물 (출처 표시)',
        'license_class': 'unknown', 'attribution': '국가철도공단', 'retrieved_at': TODAY, 'refresh': 'yearly', 'checked_at': TODAY,
        'note': '사업별 사업내역서(사업기간·총사업비·추진경과). 쪽(locator) = 등록번호. 담당자 이름·연락처는 쓰지 않는다. 원본 docs/raw-kr-file'}})
if not get('plan', YS):
    ops1.append({'op': 'create', 'entity_type': 'plan', 'data': {
        'id': YS, 'name_ko': '수도권 광역급행철도 B노선 용산~상봉(재정구간)', 'scope': 'line', 'delivery': 'public', 'checked_at': TODAY,
        'description': 'GTX-B 의 재정구간 용산~상봉 19.9km(상봉~중앙선 접속부 4.27km 신설 포함). 민자구간(인천대입구~용산, 상봉~마석)과 2021-08 분리 추진 결정, 재정구간 기본계획 고시 제2022-139호(국가철도공단 사업실명제·주요사업현황).',
        'relations': [{'target_plan_id': 'plan-gtx-b', 'relation': 'related', 'source_id': 'src-kr-major-projects-wide',
                       'note': '같은 GTX-B 노선의 재정구간(민자구간은 plan-gtx-b)'}],
        'sources': [{'source_id': 'src-kr-major-projects-wide', 'field': None, 'locator': '용산-상봉 광역급행철도', 'note': None}]}})
    it = get('plan_item', 'pi-national-rail-4-gtx-b')
    ops1.append({'op': 'update', 'entity_type': 'plan_item', 'id': it['id'], 'expected_version': it['version'], 'data': {
        'plans': [*({'plan_id': p['plan_id'], 'part': p.get('part')} for p in it['plans']), {'plan_id': YS, 'part': '용산~상봉(재정구간)'}]}})
if not get('plan', GD):
    ops1.append({'op': 'create', 'entity_type': 'plan', 'data': {
        'id': GD, 'name_ko': '가덕도신공항 접근철도', 'scope': 'line', 'delivery': 'public', 'checked_at': TODAY,
        'description': '부산신항~가덕도신공항 16.5km 복선전철 신설(국가철도공단 주요사업현황·사업실명제).',
        'sources': [{'source_id': 'src-kr-major-projects-conventional', 'field': None, 'locator': '가덕도신공항 접근철도', 'note': None}]}})
    ops1.append({'op': 'create', 'entity_type': 'plan_item', 'data': {
        'id': 'pi-standalone-gadeokdo-airport-access-rail', 'program_id': 'pp-standalone', 'class': 'new', 'title': '가덕도신공항 접근철도',
        'section': '부산신항~신공항', 'content': '복선전철', 'length_km': 16.5, 'source_id': 'src-kr-major-projects-conventional',
        'locator': '가덕도신공항 접근철도', 'checked_at': TODAY, 'plans': [{'plan_id': GD, 'part': None}]}})
by_plan: dict[str, list] = {}
for m in DATA['metrics']:
    by_plan.setdefault(m['plan_id'], []).append({k: m[k] for k in ('kind', 'value', 'as_of', 'raw', 'source_id', 'locator', 'note')})
for pid, ms in sorted(by_plan.items()):
    if pid in (YS, GD):
        for o in ops1:
            if o['op'] == 'create' and o['entity_type'] == 'plan' and o['data']['id'] == pid:
                o['data']['metrics'] = ms
        continue
    rec = get('plan', pid)
    have = {(x['kind'], json.dumps(x['as_of'], sort_keys=True), x['source_id']) for x in rec.get('metrics', [])}
    add = [x for x in ms if (x['kind'], json.dumps(x['as_of'], sort_keys=True), x['source_id']) not in have]
    if add:
        ops1.append({'op': 'update', 'entity_type': 'plan', 'id': pid, 'expected_version': rec['version'],
                     'data': {'metrics': [*rec.get('metrics', []), *add]}})

# ---------------- 묶음 2(단계 이력) ----------------
def build_stage_ops() -> list:
    ops = []
    rows_by_plan: dict[str, list] = {}
    for r in DATA['stage']:
        rows_by_plan.setdefault(r['plan_id'], []).append(r)
    for pid, rows in sorted(rows_by_plan.items()):
        rec = get('plan', pid)
        ev = [dict(e) for e in rec['stage_events']]
        for r in rows:
            note = f"원문: {r['text']} ({r['loc']})"
            kind = 'not_passed' if r['failed'] else 'reached'
            if r['exempt']:
                note = '예비타당성조사 면제 — ' + note
            if r['act'].startswith('추가'):
                ev.append({'stage': r['stage'], 'kind': kind, 'date': fz(r['date']), 'note': note, 'source_id': r['src'],
                           'origin': 'manual', 'bc': r['bc'], 'ahp': r['ahp']})
                continue
            same = [e for e in ev if e['stage'] == r['stage'] and e['kind'] == 'reached']
            if not same:
                continue
            tgt = min(same, key=lambda e: (e['date'] or {}).get('value') or '9')
            if r['act'].startswith('출처 보강'):
                tgt['note'] = ' · '.join(x for x in [tgt.get('note'), f"옛 출처 {tgt['source_id']}", note] if x)
                tgt['source_id'] = r['src']
            else:  # 날짜 바꿈
                old = (tgt['date'] or {}).get('value')
                tgt['note'] = ' · '.join(x for x in [tgt.get('note'), f"옛 값 {old}(출처 {tgt['source_id']})", note] if x)
                tgt['date'] = fz(r['date'])
                tgt['source_id'] = r['src']
        ops.append({'op': 'update', 'entity_type': 'plan', 'id': pid, 'expected_version': rec['version'], 'data': {'stage_events': ev}})
    return ops


print('묶음 1 op', len(ops1))
c1 = submit('국가철도공단 주요사업현황·사업실명제 — 출처·새 계획 사업 2·사업 수치(공식 수치)',
            'docs/review/kr-apply-2026-12-04.md 1~3절(사용자 결정 2026-12-04: 수치·출처·새 사업은 바로 반영)', ops1, APPLY)
if APPLY and not c1:
    sys.exit('묶음 1 실패')
ops2 = build_stage_ops() if (APPLY or '--stage' in sys.argv) else []
if ops2 or APPLY:
    c2 = submit('국가철도공단 주요사업현황·사업실명제 — 단계 이력(검수 대기)',
                'docs/review/kr-apply-2026-12-04.md 4절 — 추가·출처 보강·날짜 바꿈. 관리 앱 변경 묶음 화면에서 확인 뒤 승인',
                ops2, APPLY, approve=False)
    if c2:
        r = api('POST', f'changesets/{c2}/preview', {})
        r = r.get('data') or r
        print('묶음 2 미리 돌리기:', r.get('ok'), len(r.get('results', [])))
