"""도시철도(지하) 역사 주소가 일반·고속철도 정거장에 붙은 것 바로잡기(일부) — 2026-12-03 (todo-qa-261203 N1, QA D-8).

0072 에서 역 그룹의 주소가 대표 정거장(일반·고속철도)으로 내려가면서 지하 역사 주소가 철도 정거장에 붙었다.
국가철도공단 코레일·지하철 주소데이터(2026-11-03, 이미 등록된 출처)에 철도 정거장의 도로명주소가 있는 세 곳만 고친다:
  분당선 왕십리 = 왕십리광장로 17 · 경부고속선 동대구 = 동대구로 550(신암동) · 호남고속선 광주송정 = 상무대로 201.
- 철도 정거장: 도로명주소를 자료 값으로(행정구역 이름은 지금 이름 — 2026-07-01 전남광주통합특별시).
- 같은 역 그룹의 도시철도 정거장(좌표·주소를 철도 정거장에서 빌리던 것): 지금까지 보이던 지하 역사 주소를 자기 칸에 적어 그대로 둔다
  (보이는 값은 바뀌지 않는다 — 출처는 새로 붙이지 않는다).
남은 여섯 곳(부산·부전·대전·청량리·서울(공항철도)·수서)은 자료에 철도 정거장의 도로명이 없어 그대로다.
사용: python3 rail_address_fix_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

SRC = 'src-kr-korail-metro-address-2026-11-03'
FIX = [
    ('ls-bundang--wangsimni', '서울특별시 성동구 왕십리광장로 17', '지하300', ['ls-seoul-2--wangsimni', 'ls-seoul-5--wangsimni']),
    ('ls-gyeongbu-hsr--dongdaegu', '대구광역시 동구 동대구로 550(신암동)', '지하530', ['ls-daegu-1--dongdaegu']),
    ('ls-honam-hsr--gwangjusongjeong', '전남광주통합특별시 광산구 상무대로 201', '지하 201-99', ['ls-gwangju-1--gwangjusongjeong']),
]
ops = []
for rail, new, marker, metros in FIX:
    cur = get('line_station', rail)
    old = cur['address_road']
    assert marker in old, (rail, old)
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources'] if x.get('field') != 'address_road']
    srcs.append({'source_id': SRC, 'field': 'address_road', 'locator': None,
                 'note': '철도 역사의 도로명주소. 전에는 같은 역 그룹의 지하(도시철도) 역사 주소가 들어 있었다'})
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': rail, 'data': {'address_road': new, 'sources': srcs}})
    for m in metros:
        mc = get('line_station', m)
        assert mc['address_road'] is None and mc['coord_same_as_id'] == rail, (m, mc['address_road'], mc['coord_same_as_id'])
        ops.append({'op': 'update', 'entity_type': 'line_station', 'id': m, 'data': {'address_road': old}})
    print(rail, ':', old, '→', new, '| 지하 주소 유지:', ', '.join(metros))
submit('철도 정거장에 붙은 지하 역사 주소 바로잡기: 왕십리·동대구·광주송정',
       'QA D-8(2026-12-03): 국가철도공단 코레일·지하철 주소데이터(2026-11-03)의 철도 역사 도로명주소. 도시철도 정거장은 보이던 지하 역사 주소를 자기 칸에 유지.',
       ops, '--apply' in sys.argv)
