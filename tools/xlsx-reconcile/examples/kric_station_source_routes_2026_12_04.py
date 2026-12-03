"""레일포털 역사별 운행시각표의 선 코드 → 운행 노선 대응표(service.source_routes, dataset_key kric_station_timetable) — 2026-12-04.

수집기 train-timetable 의 kric_station 형식이 route_code "<운영기관 코드>:<선 코드>" 로 열차를 운행 노선에 배정할 때 쓴다.
선 코드는 레일포털 운영기관·역사 코드정보(docs/raw-open-api/KRIC_운영기관_역사_코드정보_2026.11.01.xlsx)와 받은 자료의 역명으로 확인했다.
사용: python3 kric_station_source_routes_2026_12_04.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

KEY = 'kric_station_timetable'
MAP = {  # 운행 노선 → [(route_code, 라벨)]
    'svc-gwangju-1': [('GJ:1', '광주교통공사 1호선')],
    'svc-sudogwon-uijeongbu': [('UL:U1', '의정부경전철')],
    'svc-sudogwon-ebeorain': [('EV:E1', '용인경전철(에버라인)')],
    'svc-sudogwon-gonghang': [('AR:A1', '공항철도')],
    'svc-sudogwon-gtx-a': [('GX:A', 'GTX-A')],
    'svc-sudogwon-incheon-2': [('IC:I2', '인천 2호선')],
    'svc-sudogwon-jagibusang': [('IA:M1', '인천공항 자기부상')],
}
ops = []
for sid, codes in MAP.items():
    sv = get('service', sid)
    cur = sv.get('source_routes', [])
    have = {(r['dataset_key'], r['source_code']) for r in cur}
    add = [{'dataset_key': KEY, 'source_code': c, 'label': lb} for c, lb in codes if (KEY, c) not in have]
    if add:
        ops.append({'op': 'update', 'entity_type': 'service', 'id': sid, 'data': {'source_routes': cur + add}})
submit('레일포털 역사별 운행시각표 선 코드 → 운행 노선 대응표',
       'todo-261204 3절(2026-12-04 결정): 시간표가 없는 노선을 레일포털 역사별 운행시각표로 열차 단위 판을 만든다. '
       '수집기가 열차를 운행 노선에 배정하려면 레일포털 운영기관·선 코드의 대응표가 필요하다.', ops, '--apply' in sys.argv)
