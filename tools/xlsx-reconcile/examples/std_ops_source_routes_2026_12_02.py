"""표준데이터 운행정보(노선코드) → 운행 노선 대응표(service.source_routes, dataset_key kric_std_ops) — 2026-12-02.

노선코드(external_ref line_code)가 붙은 철도 노선을 지나는 도시철도·경전철·사철 운행 노선에 그 노선코드를 대응시킨다.
수집기 train-timetable 이 표준데이터·기관 파일(인천·대구·부산 — 같은 노선코드를 route_code 로 쓴다)의 열차를 운행 노선에 배정할 때 쓴다.
사용: python3 std_ops_source_routes_2026_12_02.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

MAP = {
    'svc-busan-1': ['S2601'], 'svc-busan-2': ['S2602'], 'svc-busan-3': ['S2603'], 'svc-busan-4': ['L2604'],
    'svc-busan-busangimhae': ['L48B1'],
    'svc-daegu-1': ['S2701'], 'svc-daegu-2': ['S2702'], 'svc-daegu-3': ['S2703'],
    'svc-daejeon-1': ['S3001'], 'svc-gwangju-1': ['S2901'],
    'svc-sudogwon-incheon-1': ['S2801'], 'svc-sudogwon-incheon-2': ['S2802'],
    'svc-sudogwon-ebeorain': ['L41E1'], 'svc-sudogwon-gimpogoldeurain': ['L41G1'],
    'svc-sudogwon-uijeongbu': ['L41U1'], 'svc-sudogwon-uisinseol': ['L11UI'], 'svc-sudogwon-sillim': ['L11SL'],
    'svc-sudogwon-sinbundang': ['I11D1'], 'svc-sudogwon-gonghang': ['I28A1'],
}
ops = []
for sid, codes in MAP.items():
    sv = get('service', sid)
    cur = sv.get('source_routes', [])
    have = {(r['dataset_key'], r['source_code']) for r in cur}
    add = [{'dataset_key': 'kric_std_ops', 'source_code': c} for c in codes if ('kric_std_ops', c) not in have]
    if add:
        ops.append({'op': 'update', 'entity_type': 'service', 'id': sid, 'data': {'source_routes': cur + add}})
submit('표준데이터 운행정보 노선코드 → 운행 노선 대응표(도시철도·경전철)',
       '2026-12-02 할 일 목록: 표준데이터 운행정보와 기관 시간표 파일의 열차를 운행 노선에 배정하려면 노선코드 대응표가 필요하다. '
       '노선코드는 그 운행 노선이 지나는 철도 노선의 external_ref(line_code) 값 그대로다.', ops, '--apply' in sys.argv)
