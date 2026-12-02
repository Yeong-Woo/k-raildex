"""코레일 관광열차 시각표 파일 — 운행 노선 대응표(dataset_key korail_tourist_timetable) — 2026-12-03.

관광열차 시각표(2026-09-01 기준)의 표 제목(열차 이름)을 운행 노선 "관광열차"(svc-tourist)에 대응시킨다(review-261202 R-11).
출처 src-korail-timetable-tourist-2026-09-01 은 이미 있다.
사용: python3 korail_tourist_timetable_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

KEY = 'korail_tourist_timetable'
CODES = ['동해산타열차', '백두대간협곡열차', '남도해양열차(경전선)', '남도해양열차(전라선)', '서해금빛열차', '정선아리랑열차']
sv = get('service', 'svc-tourist')
cur = sv.get('source_routes', [])
have = {(r['dataset_key'], r['source_code']) for r in cur}
add = [{'dataset_key': KEY, 'source_code': c} for c in CODES if (KEY, c) not in have]
ops = [{'op': 'update', 'entity_type': 'service', 'id': 'svc-tourist', 'data': {'source_routes': cur + add}}] if add else []
submit('코레일 관광열차 시각표 — 운행 노선 대응표',
       '2026-12-03 사용자 결정(review-261202 R-11): 관광열차 시각표 파일을 읽어 관광열차 운행 노선에 열차별 운행을 붙인다. 표 제목(열차 이름)을 svc-tourist 에 대응.',
       ops, '--apply' in sys.argv)
