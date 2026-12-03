"""완행 정차 패턴 두 건 바로잡기 — 2026-12-03 (todo-qa-261203 B9, QA D-4).

1) GTX-A 완행: "수서→성남→구성→동탄→서울→연신내→대곡" 한 줄(운정중앙·킨텍스 없음, 떨어진 두 구간이 이어짐).
   → 지금 운영 중인 정거장(철도 노선의 정거장 상태, 이미 출처가 있다)으로 두 패턴: 운정중앙–서울 / 수서–동탄.
   삼성(공사 중)을 사이에 두고 두 구간이 따로 운행한다(창릉·삼성은 미개통이라 뺀다).
2) 경의·중앙선 완행: 서울역 지선의 신촌·서울이 본선 순서 중간에 끼어 있음(…수색·신촌·디지털미디어시티·서울·가좌…).
   → 본선 패턴에서 두 역을 빼고, "완행(서울역 방향)" 패턴을 따로 둔다(문산–서울 완행 54편·대곡–서울 24편이 다니는 길:
   문산 … 수색·디지털미디어시티·가좌·신촌·서울). 1호선 완행을 방향별로 나눈 것(2026-12-02)과 같은 방식.
사용: python3 local_patterns_fix_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

ops = []

# ---- 1) GTX-A
sv = get('service', 'svc-sudogwon-gtx-a')
pats = sv['stop_patterns']
assert len(pats) == 1 and pats[0]['code'] == 'local' and len(pats[0]['stops']) == 7, pats
NORTH = ['unjeongjungang', 'kintex', 'daegok-gyeonggi', 'yeonsinnae', 'seoul']
SOUTH = ['suseo', 'seongnam-gyeonggi', 'guseong', 'dongtan']
for slug in NORTH + SOUTH:
    assert get('line_station', f'ls-gtx-a--{slug}')['status'] == 'operating', slug
ops.append({'op': 'update', 'entity_type': 'service', 'id': sv['id'], 'data': {'stop_patterns': [
    {'code': 'unjeongjungang--seoul', 'name_ko': '운정중앙–서울', 'name_en': None, 'type': 'local',
     'note': '수서–동탄 구간과는 삼성(공사 중)을 사이에 두고 따로 운행한다',
     'stops': [f'ls-gtx-a--{s}' for s in NORTH]},
    {'code': 'suseo--dongtan', 'name_ko': '수서–동탄', 'name_en': None, 'type': 'local',
     'note': '운정중앙–서울 구간과는 삼성(공사 중)을 사이에 두고 따로 운행한다',
     'stops': [f'ls-gtx-a--{s}' for s in SOUTH]},
]}})

# ---- 2) 경의·중앙선
sv = get('service', 'svc-sudogwon-gyeonguijungang')
pats = sv['stop_patterns']
local = next(p for p in pats if p['code'] == 'local')
BR = ['ls-gyeongui--sinchon-seodaemun', 'ls-gyeongui--seoul']
assert all(x in local['stops'] for x in BR)
main = [x for x in local['stops'] if x not in BR]
i_munsan, i_gajwa = main.index('ls-gyeongui--munsan'), main.index('ls-gyeongui--gajwa')
assert main[i_gajwa - 2:i_gajwa + 1] == ['ls-gyeongui--susaek', 'ls-gyeongui--digital-media-city', 'ls-gyeongui--gajwa'], main[i_gajwa - 2:i_gajwa + 1]
branch = main[i_munsan:i_gajwa + 1] + BR
new = []
for p in pats:
    if p['code'] == 'local':
        new.append({**p, 'stops': main, 'note': '본선(도라산·문산 ~ 용산 ~ 용문·지평). 서울역 방향은 따로 — 2026-12-03 서울역 지선의 신촌·서울을 본선 순서에서 뺌'})
        new.append({'code': 'local-seoul', 'name_ko': '완행(서울역 방향)', 'name_en': None, 'type': 'local',
                    'note': '가좌에서 갈라져 신촌·서울로 간다(문산–서울·대곡–서울 완행)', 'stops': branch})
    else:
        new.append(p)
ops.append({'op': 'update', 'entity_type': 'service', 'id': sv['id'], 'data': {'stop_patterns': new}})
print('GTX-A:', NORTH, SOUTH)
print('경의·중앙선 본선', len(local['stops']), '→', len(main), '· 서울역 방향', len(branch))
submit('완행 정차 패턴 바로잡기: GTX-A 두 구간, 경의·중앙선 서울역 방향',
       'QA D-4(2026-12-03): GTX-A 는 운영 중 정거장으로 두 구간을 나누고(운정중앙·킨텍스 포함), 경의·중앙선은 서울역 지선 역을 본선 순서에서 빼 따로 둔다. '
       '근거 = 철도 노선의 정거장 상태(기존 출처)와 현재 판의 열차 운행.',
       ops, '--apply' in sys.argv)
