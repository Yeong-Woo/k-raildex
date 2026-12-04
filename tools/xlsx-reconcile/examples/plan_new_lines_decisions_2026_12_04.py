"""신설 노선 레코드 7개·경부선 이중 연결 — 2026-12-04 사용자 결정 반영(docs/review/plan-new-lines-2026-12-04.md).

결정:
  1. 충청권 광역철도 1단계: 신설 노선 유지 + 개략 선형(고시 제2018-803호 8절 정거장 12곳 순서: 계룡~신탄진)
  2. 천안~청주공항: 신설 노선 유지 + 개략 선형(고시 제2022-576호 8절: 천안·전의·서창·오송·북청주·청주공항)
  3. 공항철도 급행화: 신설 노선 레코드 정리(휴지통) — 계획은 인천국제공항선 upgrades 만
  4. 장항선 "온양온천~군산 복선전철화": 레코드 정리 + 이름 "장항선 신창~대야 복선전철화"(지금 고시 이름). 1단계 개통(2024-11-01)·준공(2026-01-16, 제2026-21호)은
     단계 이력에 "개통"을 넣으면 계획 전체가 개통으로 계산되므로 넣지 않고 설명·출처로 둔다
  5. 장항선 "온양온천~군산 개량": 레코드 정리 + 이름 "장항선 개량 2단계" + 구간 + 복선전철화와 관계(같은 축). 계획–노선 연결은
     (계획, 노선, 역할)이 키라 한 줄 — 지금 공사 중인 신성~주포를 구간으로, 남포~간치(2020-12 개통)는 메모
  6. 태화강~북울산: 레코드 정리(운행은 동해선 광역전철 연장 — 검수 대기 묶음)
  7. 대구권 광역철도 2단계: 레코드 정리, 계획은 경부선 shares(김천~구미). 대경선 운행 노선 연장은 기본계획이 나오면(설명에 적음)
  8. 경부선 이중 연결: 부산진~부산역·대전조차장 지하화 = 경부선 upgrades 연결을 뺌(선로는 그대로 — 인공지반·조차장 이전), 사상~범일 = replaces(구간 미확인)
사용: python3 plan_new_lines_decisions_2026_12_04.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
DAY = '2026-12-04'
GZ = 'https://gwanbo.go.kr/ezpdf/customLayout.jsp?contentId={c}&tocId={t}'


def gosi(no, title, day, c, t):
    return {'id': f'src-gosi-molit-{no}', 'group_id': 'sg-molit-notice', 'type': 'notice', 'publisher': '국토교통부',
            'title': f'국토교통부 고시 제{no}호 {title}', 'url': GZ.format(c=c, t=t), 'license': '고시(공공저작물)', 'license_class': 'public_work',
            'attribution': '국토교통부', 'published': {'value': day, 'precision': 'day'}, 'notice_number': f'제{no}호',
            'retrieved_at': '2026-10-12', 'checked_at': DAY, 'refresh': 'once', 'review_status': 'unverified',
            'note': '관보 원문(철도산업정보센터 관보 목록 → 관보 뷰어). 로컬 사본 docs/raw-gosi/future-rail-db/src-kric-gazette/texts'}


G = {
    '2018-803': gosi('2018-803', '충청권 광역철도 1단계(계룡~신탄진) 건설사업 기본계획', '2018-12-19',
                     '00000000000000001545031187445000', '000000000000000015450311891'),
    '2023-833': gosi('2023-833', '충청권 광역철도 1단계(계룡~신탄진) 건설사업 실시계획 승인', '2023-12-27',
                     'I0000000000000001703234776626000', 'I00000000000000017030574271'),
    '2022-576': gosi('2022-576', '천안~청주공항 복선전철 기본계획 변경', '2022-11-04', 'I0000000000000001667367894010000', 'I00000000000000016668373026'),
    '2025-960': gosi('2025-960', '천안~청주공항 복선전철 건설사업(전의~북청주구간) 실시계획승인', '2025-12-31',
                     'I0000000000000001766981770346000', 'I00000000000000017667240234'),
    '2019-860': gosi('2019-860', '장항선(신창~대야) 복선전철화 사업 실시계획 승인', '2020-01-03', '00000000000000001577925521772000', '000000000000000015779255224'),
    '2023-946': gosi('2023-946', '장항선 복선전철화 2단계(홍성~대야) 사업 실시계획 승인', '2024-01-03',
                     'I0000000000000001703826218245000', 'I00000000000000017036509771'),
    '2026-21': gosi('2026-21', '장항선 복선전철화 1단계(신창~홍성) 사업 준공', '2026-01-16', 'I0000000000000001768467394190000', 'I00000000000000017676784888'),
    '2026-284': gosi('2026-284', '장항선 개량 2단계 철도건설사업 실시계획 변경 승인', '2026-06-18',
                     'I0000000000000001781590775269000', 'I00000000000000017812302486'),
    '2022-493': gosi('2022-493', '태화강~송정 광역철도 건설사업 기본계획', '2022-09-01', 'I0000000000000001661834604031000', 'I00000000000000016617329447'),
}
ops = [{'op': 'create', 'entity_type': 'source', 'data': s} for s in G.values() if not get('source', s['id'])]
src_keys = ('source_id', 'field', 'locator', 'note')
srcs = lambda r: [{k: x.get(k) for k in src_keys} for x in r.get('sources', [])]
add_src = lambda r, items: srcs(r) + [i for i in items if i['source_id'] not in {x['source_id'] for x in srcs(r)}]
LINE_KEYS = ('line_id', 'role', 'from_line_station_id', 'to_line_station_id', 'note', 'is_representative', 'representative_source_id',
             'representative_note', 'dropped', 'dropped_source_id')
lines_of = lambda p: [{k: l.get(k) for k in LINE_KEYS} for l in p['lines']]


def plan_update(pid, fn):
    p = get('plan', pid)
    data = fn(p)
    ops.append({'op': 'update', 'entity_type': 'plan', 'id': pid, 'data': data})


def drop_line_record(pid, line_id, why):
    plan_update(pid, lambda p: {'lines': [l for l in lines_of(p) if l['line_id'] != line_id]})
    if get('line', line_id):
        ops.append({'op': 'delete', 'entity_type': 'line', 'id': line_id, 'reason': why})


def schematic(line_id, via, src, note):
    l = get('line', line_id)
    geos = [g for g in l.get('geometries', []) if g.get('kind') != 'schematic']
    geos.append({'kind': 'schematic', 'via_station_ids': via, 'source_id': src, 'note': note, 'accuracy_m': None, 'method_note': None})
    ops.append({'op': 'update', 'entity_type': 'line', 'id': line_id, 'data': {'geometries': geos, 'sources': add_src(l, [
        {'source_id': src, 'field': None, 'locator': '8. 주요 경유지, 정거장', 'note': '정거장 순서·신설/기존 구분'}])}})


# 1·2 개략 선형
schematic('line-chungcheong-wide-area-rail-1',
          ['stn-gyeryong', 'stn-heukseok-ri', 'stn-gasuwon', 'stn-doma', 'stn-munhwa', 'stn-seodaejeon', 'stn-yongdu-daejeon', 'stn-jungchon',
           'stn-ojeong', 'stn-hoedeok', 'stn-deogam', 'stn-sintanjin'],
          G['2018-803']['id'], '고시 제2018-803호 8절 순서(계룡·흑석리·가수원·도마·문화·서대전·용두·중촌·오정·회덕·덕암·신탄진) — 기존선(호남선·경부선) 개량 구간')
schematic('line-cheonan-cheongjugonghangseon-cheonan-cheongjugonghang',
          ['stn-cheonan', 'stn-jeonui', 'stn-seochang', 'stn-osong', 'stn-bukcheongju', 'stn-cheongju-airport'],
          G['2022-576']['id'], '고시 제2022-576호 8절 순서 — 경부선 전의~전동 직선화(4.0km), 충북선 오송~청주공항 시설개량·공항 인근 선형변경(2.9km)')
plan_update('plan-chungcheong-wide-area-rail-1', lambda p: {'sources': add_src(p, [
    {'source_id': G['2018-803']['id'], 'field': None, 'locator': None, 'note': '기본계획'},
    {'source_id': G['2023-833']['id'], 'field': None, 'locator': None, 'note': '실시계획 승인 — 경부선 2복선화·호남선 시설개량, 정거장 신설 6·개량 6'}])})
plan_update('plan-cheonan-cheongjugonghangseon-cheonan-cheongjugonghang', lambda p: {'sources': add_src(p, [
    {'source_id': G['2022-576']['id'], 'field': None, 'locator': None, 'note': '기본계획 변경 — 천안~서창 2복선 신설 취소, 전의~전동 직선화'},
    {'source_id': G['2025-960']['id'], 'field': None, 'locator': None, 'note': '전의~북청주 구간 실시계획 승인'}])})

# 3 공항철도 급행화
drop_line_record('plan-gonghangcheoldo-seouryeok-incheongukjegonghang', 'line-gonghangcheoldo-seouryeok-incheongukjegonghang',
                 '신설 노선 아님 — 4차 국가철도망 "기존 공항철도 노선에 150km/h급 고속 차량을 운행"(2026-12-04 사용자 결정)')

# 4 장항선 신창~대야 복선전철화
P4 = 'plan-janghangseon-onyangoncheon-gunsan-bokseonjeoncheolhwa-onyangoncheon-gu'
L4 = 'line-janghangseon-onyangoncheon-gunsan-bokseonjeoncheolhwa-onyangoncheon-gu'
plan_update(P4, lambda p: {
    'name_ko': '장항선 신창~대야 복선전철화',
    'lines': [l for l in lines_of(p) if l['line_id'] != L4],
    'description': ((p.get('description') or '') + ' 옛 이름 "장항선 온양온천~군산 복선전철화"(1·2차 국가철도망). 1단계 신창~홍성 2024-11-01 개통(국가철도공단)·'
                    '2026-01-16 준공(고시 제2026-21호), 2단계 홍성~대야 공사·설계 중 — 단계 이력의 "개통"은 2단계까지 끝난 뒤에.').strip(),
    'sources': add_src(p, [{'source_id': G[k]['id'], 'field': None, 'locator': None, 'note': n} for k, n in
                           (('2019-860', '1단계 실시계획 승인'), ('2023-946', '2단계 실시계획 승인 — 개량 2단계 남포~간치 제외'),
                            ('2026-21', '1단계(신창~홍성) 준공'))]),
})
if get('line', L4):
    ops.append({'op': 'delete', 'entity_type': 'line', 'id': L4, 'reason': '신설 노선 아님 — 장항선 신창~대야 복선전철화(기존 노선 개량, 2026-12-04 사용자 결정)'})

# 5 장항선 개량 2단계
P5 = 'plan-janghangseon-onyangoncheon-gunsan-gaeryang-onyangoncheon-gunsan'
L5 = 'line-janghangseon-onyangoncheon-gunsan-gaeryang-onyangoncheon-gunsan'


def p5(p):
    ls = []
    for l in lines_of(p):
        if l['line_id'] == L5:
            continue
        if l['line_id'] == 'line-janghang' and l['role'] == 'upgrades':
            l = {**l, 'from_line_station_id': 'ls-janghang--sinseong', 'to_line_station_id': 'ls-janghang--jupo',
                 'note': '공사 중 신성~주포(18.8km 직선화). 다른 구간 남포~간치(14.2km)는 2020-12 개통 — 계획–노선 연결은 한 줄이라 메모로'}
        ls.append(l)
    rel = [{k: r.get(k) for k in ('target_plan_id', 'relation', 'note', 'source_id')} for r in p.get('relations', [])]
    if not any(r['target_plan_id'] == P4 for r in rel):
        rel.append({'target_plan_id': P4, 'relation': 'same_corridor', 'source_id': G['2023-946']['id'],
                    'note': '복선전철화 2단계 82.28km 중 개량 2단계(남포~간치) 구간 제외 — 두 사업이 구간을 나눠 가짐'})
    return {'name_ko': '장항선 개량 2단계', 'lines': ls, 'relations': rel,
            'description': ((p.get('description') or '') + ' 옛 이름 "장항선 온양온천~군산 개량"(1·2차 국가철도망의 복선전제 단선개량 잔여분). '
                            '신성~주포·남포~간치 직선화(선형 신설, 기존선 대체), 정거장 웅천·광천.').strip(),
            'sources': add_src(p, [{'source_id': G['2026-284']['id'], 'field': None, 'locator': None, 'note': '실시계획 변경 승인'}])}


plan_update(P5, p5)
if get('line', L5):
    ops.append({'op': 'delete', 'entity_type': 'line', 'id': L5, 'reason': '신설 노선 아님 — 장항선 개량 2단계(기존 노선 선형 개량, 2026-12-04 사용자 결정)'})

# 6 태화강~북울산
drop_line_record('plan-taehwagang-bukulsan', 'line-taehwagang-bukulsan',
                 '신설 노선 아님 — 고시 제2022-493호 "전동차 연장운행을 위한 시설 구축(기존선 활용)"(2026-12-04 사용자 결정)')
plan_update('plan-taehwagang-bukulsan', lambda p: {'sources': add_src(p, [
    {'source_id': G['2022-493']['id'], 'field': None, 'locator': None, 'note': '기본계획 — 기존선 활용, 동해선 광역전철 연장운행'}])})

# 7 대구권 2단계
P7 = 'plan-daegugwon-gwangyeokcheoldo-2dangye-gimcheon-gumi'
drop_line_record(P7, 'line-daegugwon-gwangyeokcheoldo-2dangye-gimcheon-gumi',
                 '신설 노선 아님 — 4차 국가철도망 "기존선 개량형 광역 … 복선전철(기존선)"(2026-12-04 사용자 결정)')
plan_update(P7, lambda p: {'description': ((p.get('description') or '') +
                                           ' 운행은 대경선(대구권 광역철도 1단계) 운행 노선을 김천까지 늘리는 것 — 기본계획이 나오면 운행 노선 연장을 넣는다.').strip()})

# 8 경부선 이중 연결
for pid in ('plan-underground-gyeongbu-busanjin-busan', 'plan-underground-daejeon-jochajang'):
    plan_update(pid, lambda p: {'lines': [l for l in lines_of(p) if not (l['line_id'] == 'line-gyeongbu' and l['role'] == 'upgrades')]})
plan_update('plan-gyeongbuseon-sasang-beomil', lambda p: {'lines': [
    ({**l, 'role': 'replaces', 'note': '3차 국가철도망 추가검토 사업 "경부선 사상∼범일 복선전철(경부선 이전) 1.9km" — 구간 미확인, 4차 미반영'}
     if l['line_id'] == 'line-gyeongbu' and l['role'] == 'upgrades' else l) for l in lines_of(p)]})

# 같은 계획을 여러 번 고쳤으면 한 op 로 합친다(한 묶음에서 같은 개체를 두 번 고치면 version 이 어긋난다)
merged, seen = [], {}
for o in ops:
    k = (o['op'], o['entity_type'], o.get('id'))
    if o['op'] == 'update' and k in seen:
        seen[k]['data'].update(o['data'])
        continue
    if o['op'] == 'update':
        seen[k] = o
    merged.append(o)
# 계획에서 노선 연결을 뺀 뒤 노선을 지운다(삭제 op 를 끝으로)
merged = [o for o in merged if o['op'] != 'delete'] + [o for o in merged if o['op'] == 'delete']
for o in merged:
    print(o['op'], o['entity_type'], o.get('id') or o['data'].get('id'), sorted(o.get('data', {}).keys()) if o['op'] != 'delete' else o['reason'][:40])
submit('신설 노선 레코드 7개·경부선 이중 연결 정리(원문 조사표 결정)',
       '2026-12-04 사용자 결정 — docs/review/plan-new-lines-2026-12-04.md. 근거 고시 9건 출처 등록.', merged, APPLY)
