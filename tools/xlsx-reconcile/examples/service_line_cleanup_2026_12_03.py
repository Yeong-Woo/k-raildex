"""운행 노선의 소속 철도 노선 정리 — 2026-12-03 (todo-qa-261203 B10, QA D-12·P-4).

정차 패턴에 그 노선의 정거장이 없고, 현재 판의 어느 열차 경로(mv_trip_path)에도 없는 소속 노선 가운데 분명한 것만 뺀다.
- svc-ktx-gyeongbu ↔ line-donghae: KTX 경부선 패턴에서 포항을 뺀 뒤(R-6, 포항은 KTX 동해선) 남은 것. 지도에서 동해선이 통째로 강조됐다.
- svc-sudogwon-2 ↔ line-gyeongui: 2호선은 경의선을 다니지 않는다(정차 패턴·열차 경로에 없음).
그대로 둔 것(서지 않고 지나는 구간일 수 있어 확인 필요): svc-jungang ↔ 경부선·대구선, svc-gyeongjeon·svc-mokpo-boseong ↔ 전라선,
svc-ktx-jungang ↔ 경원선, svc-ktx-donghae-bujeon ↔ 삼척선, svc-sudogwon-1 ↔ 1호선 연장(운행 예정).
사용: python3 service_line_cleanup_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

ops = []
for svc, line in (('svc-ktx-gyeongbu', 'line-donghae'), ('svc-sudogwon-2', 'line-gyeongui')):
    sv = get('service', svc)
    assert line in sv['lines'], (svc, sv['lines'])
    assert not any(x.startswith('ls-' + line[5:] + '--') for p in sv['stop_patterns'] for x in p['stops']), svc
    ops.append({'op': 'update', 'entity_type': 'service', 'id': svc, 'data': {'lines': [x for x in sv['lines'] if x != line]}})
    print(svc, sv['lines'], '→', ops[-1]['data']['lines'])
submit('운행 노선의 소속 철도 노선 정리: KTX 경부선의 동해선, 2호선의 경의선',
       'QA D-12·P-4(2026-12-03): 정차 패턴과 현재 판 열차 경로 어디에도 없는 소속 노선. 지도 강조에 노선 전체가 들어갔다.',
       ops, '--apply' in sys.argv)
