"""서울역·수서역 정거장별 주소·좌표(QA D-8 나머지) — 2026-12-03. 근거 = 레일포털 역사별 정보 API(convenientInfo/stationInfo).

보관한 호출 결과 docs/raw-open-api/results/2026-12-03/kric/kric-station-info.json 의 운영기관·선별 역 기록.
- 서울: 공항철도(AR A01) 청파로 378 · 1호선(S1 150) 세종대로 지하2 · 4호선(S1 426) 한강대로 지하392 · 경의중앙(KR P313)·GTX-A(GX X106) 통일로 1
  — 지금은 공항철도 정거장에 1호선 주소가 붙어 있고 나머지가 그 좌표를 빌린다. 경부선·GTX-B 정거장은 자료가 없어 그대로(공항철도 정거장 좌표를 빌림).
- 수서: GTX-A(GX X108) 밤고개로 99 · 3호선(S1 339) 광평로 지하270 · 수인분당(KR K221) 광평로 지하270 지하1층
  — 지금은 수서평택고속선 정거장에 3호선 주소가 붙어 있다. 고속선 정거장의 기록은 레일포털에 없다: GTX-A 와 같은 역사를 쓰므로
    GTX-A 정거장의 좌표를 빌리게 한다(수서광주선·경기남부광역철도도). 주소 표기의 "서울시"는 "서울특별시"로.
사용: python3 rail_address_kric_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SRC = 'src-kric-api-station-info'
OWN = {   # 정거장 → (도로명, 지번, lat, lng, 레일포털 코드)
    'ls-arex--seoul': ('서울특별시 용산구 청파로 378(동자동)', '서울특별시 용산구 동자동 43-227', 37.553018, 126.969764, 'AR A1 A01'),
    'ls-seoul-1--seoul': ('서울특별시 중구 세종대로 지하2(남대문로 5가)', '서울특별시 중구 남대문로5가 73-6', 37.55585, 126.972103, 'S1 1 150'),
    'ls-seoul-4--seoul': ('서울특별시 용산구 한강대로 지하392(동자동)', '서울특별시 용산구 동자동 14-151', 37.553172, 126.972706, 'S1 4 426'),
    'ls-gyeongui--seoul': ('서울특별시 중구 통일로 1', '서울특별시 중구 봉래동2가 122-28', 37.556713, 126.971387, 'KR K4 P313'),
    'ls-gtx-a--seoul': ('서울특별시 중구 통일로 1', '서울특별시 중구 봉래동2가 122-28', 37.55585, 126.97268, 'GX A X106'),
    'ls-gtx-a--suseo': ('서울특별시 강남구 밤고개로 99', '서울특별시 강남구 수서동 214-3', 37.486944, 127.101944, 'GX A X108'),
    'ls-seoul-3--suseo': ('서울특별시 강남구 광평로 지하270(수서동)', '서울특별시 강남구 수서동 728', 37.4875, 127.101924, 'S1 3 339'),
    'ls-bundang--suseo': ('서울특별시 강남구 광평로 지하270 지하1층(수서동)', '서울특별시 강남구 수서동 728', 37.487633, 127.101118, 'KR K1 K221'),
}
BORROW = {   # 자료가 없는 정거장 → 좌표를 빌릴 정거장(같은 역사)
    'ls-suseo-pyeongtaek-hsr--suseo': 'ls-gtx-a--suseo',
    'ls-suseo-gwangju--suseo-suseo-gwangju': 'ls-gtx-a--suseo',
    'ls-gyeonggi-nambu-wide-area--suseo': 'ls-gtx-a--suseo',
}
srcs_of = lambda r: [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in r['sources']]
not_addr = lambda s: not (s['field'] or '').startswith('address') and s['field'] != 'geom'
ops = []
for i, (road, jibun, lat, lng, code) in OWN.items():
    cur = get('line_station', i)
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': i, 'data': {
        'geom': {'lat': lat, 'lng': lng}, 'coord_source': 'official', 'coord_basis': None, 'coord_same_as_id': None,
        'address_road': road, 'address_jibun': jibun, 'coord_note': f'레일포털 역사별 정보({code}) 주소·좌표(2026-12-03)',
        'sources': [s for s in srcs_of(cur) if not_addr(s)] + [{'source_id': SRC, 'field': f, 'locator': code, 'note': None}
                                                               for f in ('address_road', 'address_jibun', 'geom')]}})
for i, to in BORROW.items():
    cur = get('line_station', i)
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': i, 'data': {
        'geom': None, 'coord_source': None, 'coord_basis': None, 'coord_same_as_id': to, 'address_road': None, 'address_jibun': None,
        'coord_note': '수서역(SRT·GTX-A 공용 역사) — 레일포털에 이 정거장의 기록이 없어 GTX-A 정거장의 좌표·주소를 빌림(2026-12-03)',
        'sources': [s for s in srcs_of(cur) if not_addr(s)]}})
submit('서울역·수서역 정거장별 주소·좌표(레일포털 역사별 정보)', 'QA D-8(2026-12-03): 한 정거장에 다른 노선 역사의 주소가 붙어 있던 것을 정거장별로 나눈다.', ops, APPLY)
