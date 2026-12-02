"""제5차 국가철도망 구축계획의 계획 노선 "경기남부광역철도" 추가 — 2026-12-02 사용자 지시.

수서 → 서판교 → 상현 → 광교중앙 → 아주대삼거리 → 매탄권선 → 병점. 근거 자료(고시·보도)는 아직 등록하지 않았다 —
출처는 운영자 수기 큐레이션, 검수 상태 unverified. 정거장 위치는 정해진 것이 없어 같은 역 그룹의 기존 정거장 좌표를 빌린다.
연장·사업비·단계 이력·개통 목표는 근거가 없어 비워 둔다(C-1).
사용: python3 gyeonggi_nambu_wide_area_2026_12_02.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

LINE = 'line-gyeonggi-nambu-wide-area'
PLAN = 'plan-gyeonggi-nambu-wide-area-rail'
SRC = [{'source_id': 'src-manual-curation', 'field': None, 'locator': None, 'note': '2026-12-02 사용자 지시'}]
NOTE = '2026-12-02 사용자 지시로 추가. 제5차 국가철도망 구축계획 수록 근거(고시·보도 원문)와 연장·사업비·정거장 위치는 미확인 — 확인되면 출처를 바꾼다'
STOPS = [  # (역 그룹, 좌표를 빌릴 기존 정거장)
    ('stn-suseo', 'ls-suseo-pyeongtaek-hsr--suseo'),
    ('stn-wolgot-pangyo-10', 'ls-wolgot-pangyo--wolgot-pangyo-10'),
    ('stn-sanghyeon', 'ls-shinbundang--sanghyeon'),
    ('stn-gwanggyo-jungang', 'ls-shinbundang--gwanggyo-jungang'),
    ('stn-indeogwon-dongtan-109', 'ls-indeogwon-dongtan--indeogwon-dongtan-109'),
    ('stn-maetan-gwonseon', 'ls-bundang--maetan-gwonseon'),
    ('stn-byeongjeom', 'ls-byeongjeom-depot--byeongjeom'),
]
ops = []
if not get('line', LINE):
    ops.append({'op': 'create', 'entity_type': 'line', 'data': {
        'id': LINE, 'name_ko': '경기남부광역철도', 'rail_class': None, 'is_wide_area': True, 'passenger_service': True, 'regions': ['11', '41'],
        'checked_at': '2026-12-02', 'review_status': 'unverified', 'provenance_note': NOTE, 'sources': SRC}})
    for i, (stn, borrow) in enumerate(STOPS):
        assert get('station', stn) and get('line_station', borrow), (stn, borrow)
        ops.append({'op': 'create', 'entity_type': 'line_station', 'data': {
            'id': f"ls-gyeonggi-nambu-wide-area--{stn.removeprefix('stn-')}", 'line_id': LINE, 'station_id': stn, 'seq': (i + 1) * 10,
            'order_confirmed': True, 'status': 'planned', 'coord_same_as_id': borrow,
            'note': '정거장 위치 미정 — 같은 역 그룹의 기존 정거장 좌표를 빌림(2026-12-02 사용자 지시의 경유 순서)', 'sources': SRC}})
if not get('plan', PLAN):
    ops.append({'op': 'create', 'entity_type': 'plan', 'data': {
        'id': PLAN, 'name_ko': '경기남부광역철도', 'scope': 'line', 'is_national': True, 'regions': ['11', '41'],
        'name_full': '경기남부광역철도(수서~서판교~상현~광교중앙~아주대삼거리~매탄권선~병점)',
        'description': '서울 수서역에서 성남 서판교, 용인 상현, 수원 광교중앙·아주대삼거리·매탄권선을 지나 화성 병점역에 이르는 광역철도 계획 노선.',
        'checked_at': '2026-12-02', 'review_status': 'unverified', 'provenance_note': NOTE, 'sources': SRC,
        'lines': [{'line_id': LINE, 'role': 'new', 'is_representative': True}],
        'refs': [{'program_id': 'pp-national-rail-5', 'class': 'new', 'category': 'wide_area',
                  'section': '수서~서판교~상현~광교중앙~아주대삼거리~매탄권선~병점', 'source_id': 'src-manual-curation'}],
        'watch_keywords': ['경기남부광역철도']}})
submit('경기남부광역철도 — 제5차 국가철도망 구축계획의 계획 노선으로 추가',
       '2026-12-02 사용자 지시: 수서역에서 서판교·상현·광교중앙·아주대삼거리·매탄권선을 지나 병점역으로 가는 노선. '
       '근거 자료는 아직 없어 출처는 수기 큐레이션, 검수 상태 unverified.', ops, '--apply' in sys.argv)
