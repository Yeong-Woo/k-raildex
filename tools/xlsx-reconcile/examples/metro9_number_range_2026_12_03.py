"""9호선 급행 열차번호대 E9902~E9904 등록 — 2026-12-03 (review-261202 R-7).

서울교통공사 시간표 자료(2026-09-14 판)에 등록된 번호대(E9501~E9732) 밖의 열차 E9902·E9904 가 있다(평일 김포공항 → 신논현 급행).
기존 번호대(나무위키 근거)는 넓히지 않고, 시간표 자료를 근거로 하는 번호대를 따로 둔다. 열차의 성격(구간 급행·임시 등)은 미확인.
사용: python3 metro9_number_range_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import submit

SRC = sys.argv[1]
ops = [{'op': 'create', 'entity_type': 'train_number_range', 'data': {
    'id': 'tnr-metro9-express-9900',
    'operator_id': 'op-seoul-metro9', 'code_prefix': 'E', 'range_from': 9902, 'range_to': 9904, 'group': 'metro',
    'train_class_id': 'tc-metro', 'route_text': '김포공항 → 신논현 (9호선 급행, 평일)',
    'note': '시간표 자료에는 E9902·E9904 두 편(평일 상행)이 있다. 9903 과 이 번호대의 성격(구간 급행·임시 등)은 미확인',
    'checked_at': '2026-12-03', 'review_status': 'unverified',
    'sources': [{'source_id': SRC, 'field': None, 'locator': '9호선 급행 E9902·E9904', 'note': None}],
    'service_ids': ['svc-sudogwon-9'], 'line_ids': ['line-seoul-9']}}]
submit('9호선 급행 열차번호대 E9902~E9904 등록',
       '2026-12-03 사용자 결정(review-261202 R-7): 등록된 번호대 밖의 9호선 열차를 번호대로 등록한다. 근거 = 서울교통공사 시간표 자료(2026-09-14 판).',
       ops, '--apply' in sys.argv)
