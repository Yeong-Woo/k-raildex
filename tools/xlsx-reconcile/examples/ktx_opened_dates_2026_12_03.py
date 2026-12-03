"""KTX 운행 노선의 운행 개시일·KTX-이음 등급(QA D-20) — 2026-12-03. 국토교통부 보도자료·정책브리핑으로 확인한 것만.

- KTX 강릉선: 2017-12-22 영업 운행 시작(국토교통부 2017-11-27 — 12.21 개통행사, 12.22 부터 영업운행)
- KTX 중앙선: 2021-01-05 청량리~안동 KTX-이음 운행 시작(정책브리핑 'KTX-이음' 개통)
- KTX 중부내륙선: 2021-12-31 이천~충주 영업 운행(국토교통부 — 12.30 개통식, 12.31 부터 영업운행)
- KTX-이음(열차 등급): 2021-01-05 운행 시작, 최고 260km/h(같은 정책브리핑)
넣지 않은 것: KTX 동해선 서울~포항(개통식 2015-03-31 만 확인, 영업 개시일 미확인), 부전~강릉 KTX-이음(운행 시작일이 보도자료 본문에서 분명하지 않음),
KTX 경부·호남·전라·경전선(원문 미확보).
사용: python3 ktx_opened_dates_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
BASE = {'group_id': 'sg-molit-press', 'type': 'press_release', 'license': '공공누리 제1유형 (국토교통부 보도자료, 출처 표시)',
        'license_class': 'kogl_1', 'retrieved_at': '2026-12-03', 'checked_at': '2026-12-03', 'refresh': 'once', 'review_status': 'unverified'}
SRC = {
    'gangneung': {**BASE, 'id': 'src-molit-press-2017-11-27-gangneung-ktx-open', 'publisher': '국토교통부', 'attribution': '국토교통부 2017-11-27',
                  'title': '12.21일 개통행사 개최, 11.30일부터 서울~강릉 KTX 예매실시 (국토교통부 보도자료, 2017-11-27)',
                  'url': 'https://www.molit.go.kr/USR/NEWS/m_71/dtl.jsp?id=95079982', 'published': {'value': '2017-11-27', 'precision': 'day'},
                  'note': '원주~강릉 철도 12.21 개통행사, 12.22 부터 영업운행'},
    'eum': {**BASE, 'id': 'src-korea-briefing-2021-01-ktx-eum-open', 'publisher': '정책브리핑(korea.kr)', 'attribution': '정책브리핑 2021-01',
            'type': 'official_page', 'license': '정책브리핑 (출처 표시)', 'license_class': 'restricted',
            'title': "'KTX-이음' 개통…문 대통령 \"올해 저탄소·친환경 열차 보급 원년으로\" (정책브리핑 부처 브리핑, 2021-01)",
            'url': 'https://www.korea.kr/briefing/policyBriefingView.do?newsId=148882056', 'published': {'value': '2021-01', 'precision': 'month'},
            'note': '중앙선 청량리~안동 KTX-이음 2021-01-05 운행 시작. 국내 첫 동력분산식 고속열차, 최고 260km/h'},
    'jungbu': {**BASE, 'id': 'src-molit-press-2021-12-jungbunaeryuk-icheon-chungju-open', 'publisher': '국토교통부', 'attribution': '국토교통부 2021-12',
               'title': '중부내륙선 이천~문경 철도건설사업 이천~충주(54km)구간 우선개통 (국토교통부 보도자료, 2021-12)',
               'url': 'https://www.molit.go.kr/USR/NEWS/m_71/dtl.jsp?lcmspage=2&id=95086387', 'published': {'value': '2021-12', 'precision': 'month'},
               'note': '12.30 개통식(충주역), 12.31 부터 영업운행. KTX-이음 투입'},
}
ops = [{'op': 'create', 'entity_type': 'source', 'data': s} for s in SRC.values() if not get('source', s['id'])]
srcs_of = lambda r: [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in r['sources']]
for sid, day, key, note in (('svc-ktx-gangneung', '2017-12-22', 'gangneung', '12.22 영업 운행 시작'),
                            ('svc-ktx-jungang', '2021-01-05', 'eum', '청량리~안동 KTX-이음 운행 시작'),
                            ('svc-ktx-jungbunaeryuk', '2021-12-31', 'jungbu', '이천~충주 영업 운행 시작')):
    cur = get('service', sid)
    assert cur['opened'] is None, (sid, cur['opened'])
    ops.append({'op': 'update', 'entity_type': 'service', 'id': sid, 'data': {
        'opened': {'value': day, 'precision': 'day'}, 'checked_at': '2026-12-03',
        'sources': srcs_of(cur) + [{'source_id': SRC[key]['id'], 'field': 'opened', 'locator': None, 'note': note}]}})
cur = get('train_class', 'tc-ktx-eum')
assert cur['started'] is None and cur['max_speed_kmh'] is None
ops.append({'op': 'update', 'entity_type': 'train_class', 'id': 'tc-ktx-eum', 'data': {
    'started': {'value': '2021-01-05', 'precision': 'day'}, 'max_speed_kmh': 260, 'checked_at': '2026-12-03',
    'sources': srcs_of(cur) + [{'source_id': SRC['eum']['id'], 'field': f, 'locator': None, 'note': None} for f in ('started', 'max_speed_kmh')]}})
submit('KTX 운행 노선 운행 개시일 3건·KTX-이음 운행 시작·최고속도(QA D-20)', '국토교통부 보도자료·정책브리핑으로 확인한 빈 값만 채움(2026-12-03).', ops, APPLY)
