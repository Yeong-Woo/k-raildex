"""코레일 광역전철 시간표 파일(노선별 xlsx) — 출처와 운행 노선 대응표(dataset_key korail_metro_diagram) — 2026-12-02.

사용: python3 korail_metro_diagram_2026_12_02.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

SRC = 'src-korail-metro-diagram-2026-09-01'
MAP = {
    'svc-sudogwon-1': ['경부장항', '서동탄-의정부', '경인', '경인급행', '광명셔틀', '서울급행'],
    'svc-sudogwon-suinbundang': ['수인분당'],
    'svc-sudogwon-4': ['안산과천'],
    'svc-sudogwon-gyeongchun': ['경춘', '망우직결'],
    'svc-gyeongchun': ['ITX청춘'],
    'svc-sudogwon-gyeonguijungang': ['경의중앙', '경의'],
    'svc-sudogwon-seohae': ['서해'],
    'svc-daegu-daegyeong': ['대경'],
    'svc-busan-donghae': ['동해'],
}
ops = []
if not get('source', SRC):
    ops.append({'op': 'create', 'entity_type': 'source', 'data': {
        'id': SRC, 'group_id': 'sg-korail', 'type': 'dataset_file', 'publisher': '한국철도공사',
        'title': '한국철도공사 광역전철 시간표 파일(1호선·경의중앙선·경춘선·수인분당선·안산과천선·대경선·동해선, 2026-08-22~2026-09-01 개정)',
        'license': '미확인 — 사용자가 받은 파일(한국철도공사 누리집 시간표 자료)', 'license_class': 'unknown',
        'data_as_of': '2026-09-01', 'retrieved_at': '2026-12-02', 'checked_at': '2026-12-02', 'refresh': 'on_event',
        'note': '파일 8개(1호선 평일·휴일, 경의중앙선·경춘선 평일·휴일(ITX-청춘·서해선·경의선 시트 포함), 수인분당선·안산과천선(2026-08-22), '
                '대경선·동해선). 시트 = 노선·요일·방향, 정거장마다 도착·출발 두 줄, 도착 없이 출발만 있으면 통과. 평일·휴일 2종(토요일 = 휴일)',
    }})
for sid, codes in MAP.items():
    sv = get('service', sid)
    cur = sv.get('source_routes', [])
    have = {(r['dataset_key'], r['source_code']) for r in cur}
    add = [{'dataset_key': 'korail_metro_diagram', 'source_code': c} for c in codes if ('korail_metro_diagram', c) not in have]
    if add:
        ops.append({'op': 'update', 'entity_type': 'service', 'id': sid, 'data': {'source_routes': cur + add}})
submit('코레일 광역전철 시간표 파일 — 출처와 운행 노선 대응표',
       '2026-12-02 할 일 목록: 코레일 광역전철 시간표 파일(노선별)을 읽어 2026-05-31 운행정보 판을 대신한다. '
       '시트 이름(노선)을 운행 노선에 대응시킨다. ITX-청춘 시트는 일반열차 경춘선 운행 노선.', ops, '--apply' in sys.argv)
