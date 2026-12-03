"""좌표·주소를 빌려 쓰던 정거장의 빌림 풀기 — 2026-12-03(round-10 Q164 사용자 결정: 75곳 모두).

대상: 레일포털 역사별 정보(kric-station-info)와 대응하고, 다른 정거장의 좌표·주소를 빌려 쓰며(coord_same_as_id),
      레일포털 도로명·지번이 빌려 온 주소와 다른 정거장. 빌림을 풀고 레일포털 좌표·주소를 자기 값으로 넣는다(좌표 출처 = 기관 공개 좌표).
레일포털 좌표가 없는 정거장은 빌림을 풀 수 없어 건너뛰고 보고한다. 출처 = src-kric-api-station-info(칸마다, 위치 = 레일포털 코드).
사용: python3 ext_unborrow_2026_12_03.py [--apply]
"""
import json
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SRC = 'src-kric-api-station-info'
SQL = """select json_agg(x) from (
  select distinct c.entity_id, r.record_key, r.address_road, r.address_jibun,
         st_y(r.geom::geometry) lat, st_x(r.geom::geometry) lng
    from ext.v_station_compare c
    join ext.station_record r on r.dataset_id = c.dataset_id and r.record_key = c.record_key
   where c.dataset_id = 'kric-station-info' and c.entity_type = 'line_station' and c.o_borrowed
     and c.field in ('address_road', 'address_jibun') and c.status = 'differs'
   order by 1) x"""
rows = json.loads(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', SQL],
                                 capture_output=True, text=True, check=True).stdout or 'null') or []
ops, skipped = [], []
for r in rows:
    cur = get('line_station', r['entity_id'])
    if not cur.get('coord_same_as_id'):
        continue
    if r['lat'] is None:
        skipped.append((r['entity_id'], '레일포털 좌표 없음'))
        continue
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources']]
    srcs = [s for s in srcs if s['field'] not in ('geom', 'address_road', 'address_jibun')]
    for f in ('geom', 'address_road', 'address_jibun'):
        if f == 'geom' or r[f]:
            srcs.append({'source_id': SRC, 'field': f, 'locator': r['record_key'], 'note': None})
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': r['entity_id'], 'data': {
        'coord_same_as_id': None, 'geom': {'lat': round(r['lat'], 6), 'lng': round(r['lng'], 6)},
        'coord_source': 'official', 'coord_basis': None,
        'address_road': r['address_road'], 'address_jibun': r['address_jibun'],
        'coord_note': f"레일포털 역사별 정보({r['record_key']}) — 옛 빌림 {cur['coord_same_as_id']}(같은 역사로 봤으나 노선 역사 주소가 다름, 2026-12-03)",
        'sources': srcs}})
print('빌림 풀기', len(ops), '| 건너뜀', skipped)
submit('빌림 풀기 — 노선 역사 주소가 다른 정거장 75곳(레일포털 역사별 정보)',
       'round-10 Q164(2026-12-03 사용자 결정): 다른 정거장의 좌표·주소를 빌려 쓰던 정거장 가운데 레일포털이 다른 노선 역사 주소를 주는 곳은 모두 빌림을 풀고 레일포털 좌표·주소를 넣는다.',
       ops, APPLY)
