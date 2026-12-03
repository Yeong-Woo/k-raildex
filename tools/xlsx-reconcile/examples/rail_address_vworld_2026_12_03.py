"""철도 역사의 도로명 주소(QA D-8 나머지) — 2026-12-03.

역 그룹의 주소·좌표를 쥔 정거장에 도시철도 지하 역사의 주소가 붙어 있고 철도 정거장들이 그 좌표를 빌려 쓰던 세 곳.
국토교통부 VWorld 검색 API(type=place, 분류 "철도시설 > 철도/지하철 > 일반철도역·철도/지하철 공용")의 역사 주소·좌표로
철도 정거장을 고치고, 원래 값(지하 역사의 주소·좌표)은 도시철도 정거장의 자기 값으로 옮긴다.
- 부전: 부전로 181 / 부전동 280-75 (일반철도역) — 부산 1호선 부전 = 중앙대로 지하 786
- 대전: 중앙로 215 / 정동 1-280 (철도/지하철 공용) — 대전 1호선 대전역 = 중앙로 지하 218
- 청량리: 왕산로 214 / 전농동 588-1 (일반철도역) — 서울 1호선 청량리 = 왕산로 지하205
넣지 않은 것: 부산(검색 결과가 중앙대로 206·210 둘), 서울(한강대로 405 의 시·군·구 표기가 엇갈림), 수서(철도 역사 기록 없음).
사용: python3 rail_address_vworld_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SRC = 'src-vworld-search'
# (철도 정거장, 도시철도 정거장, 새 도로명, 새 지번, lat, lng, 분류)
ROWS = [
    ('ls-bujeon-branch--bujeon', 'ls-busan-1--bujeon', '부산광역시 부산진구 부전로 181', '부산광역시 부산진구 부전동 280-75', 35.164668, 129.060110, '일반철도역'),
    ('ls-gyeongbu-hsr--daejeon', 'ls-daejeon-1--daejeon', '대전광역시 동구 중앙로 215', '대전광역시 동구 정동 1-280', 36.332115, 127.434198, '철도/지하철 공용'),
    ('ls-gyeongwon--cheongnyangni', 'ls-seoul-1--cheongnyangni', '서울특별시 동대문구 왕산로 214', '서울특별시 동대문구 전농동 588-1', 37.580543, 127.046516, '일반철도역'),
]
srcs_of = lambda r: [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in r['sources']]
ops = []
for rail, metro, road, jibun, lat, lng, cat in ROWS:
    r, m = get('line_station', rail), get('line_station', metro)
    assert m['coord_same_as_id'] == rail and m['address_road'] is None and r['geom'], (rail, metro)
    assert '지하' in r['address_road'], r['address_road']
    # 주소 출처(address_*)는 지하 역사 주소를 따라 도시철도 정거장으로 옮긴다
    addr_src = [s for s in srcs_of(r) if (s['field'] or '').startswith('address')]
    keep_src = [s for s in srcs_of(r) if not (s['field'] or '').startswith('address')]
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': metro, 'data': {
        'geom': r['geom'], 'coord_source': r['coord_source'], 'coord_basis': None, 'coord_same_as_id': None,
        'address_road': r['address_road'], 'address_jibun': r['address_jibun'],
        'coord_note': f'지하 역사의 주소·좌표 — {rail} 에 붙어 있던 값을 옮김(2026-12-03, QA D-8)',
        'sources': srcs_of(m) + addr_src}})
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': rail, 'data': {
        'geom': {'lat': lat, 'lng': lng}, 'coord_source': 'official', 'coord_basis': None,
        'address_road': road, 'address_jibun': jibun,
        'coord_note': f'VWorld 검색(장소) "{cat}" 기록의 주소·좌표(2026-12-03 확인)',
        'sources': keep_src + [{'source_id': SRC, 'field': f, 'locator': f'type=place, 분류 철도시설 > 철도/지하철 > {cat}', 'note': None}
                               for f in ('address_road', 'address_jibun', 'geom')]}})
submit('철도 역사 주소·좌표: 부전·대전·청량리(VWorld 검색) — 지하 역사 값은 도시철도 정거장으로',
       'QA D-8(2026-12-03): 철도 정거장에 도시철도 지하 역사의 주소가 붙어 있던 것을 나눈다. 근거 = 국토교통부 VWorld 검색 API.', ops, APPLY)
