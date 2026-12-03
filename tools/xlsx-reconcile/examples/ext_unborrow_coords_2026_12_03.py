"""좌표만 다른 빌림 환승 정거장 풀기 — 2026-12-03(round-10 Q165 후속, 사용자 결정: 빌림을 풀고 레일포털 좌표로).

대상: 레일포털 역사별 정보와 대응하고 다른 정거장의 좌표를 빌려 쓰는데, 레일포털 좌표가 빌려 온 좌표에서 100m 넘게(5km 이하) 떨어진 정거장.
빌림을 풀고 레일포털 좌표·도로명·지번을 자기 값으로(좌표 출처 = 기관 공개 좌표, 출처 = src-kric-api-station-info).
사용: python3 ext_unborrow_coords_2026_12_03.py [--apply]
"""
import json
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SRC = 'src-kric-api-station-info'
SQL = """select json_agg(x) from (
  select distinct on (c.entity_id) c.entity_id, c.record_key, round(c.distance_m) d, r.address_road, r.address_jibun,
         st_y(r.geom::geometry) lat, st_x(r.geom::geometry) lng
    from ext.v_station_compare c
    join ext.station_record r on r.dataset_id = c.dataset_id and r.record_key = c.record_key
   where c.dataset_id = 'kric-station-info' and c.entity_type = 'line_station' and c.field = 'geom'
     and c.status = 'differs' and c.o_borrowed and c.distance_m <= 5000
   order by c.entity_id, c.distance_m desc) x"""
rows = json.loads(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', SQL],
                                 capture_output=True, text=True, check=True).stdout or 'null') or []
ops = []
for r in rows:
    cur = get('line_station', r['entity_id'])
    if not cur.get('coord_same_as_id'):
        continue
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources']
            if x.get('field') not in ('geom', 'address_road', 'address_jibun')]
    for f in ('geom', 'address_road', 'address_jibun'):
        if f == 'geom' or r[f]:
            srcs.append({'source_id': SRC, 'field': f, 'locator': r['record_key'], 'note': None})
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': r['entity_id'], 'data': {
        'coord_same_as_id': None, 'geom': {'lat': round(r['lat'], 6), 'lng': round(r['lng'], 6)},
        'coord_source': 'official', 'coord_basis': None, 'address_road': r['address_road'], 'address_jibun': r['address_jibun'],
        'coord_note': f"레일포털 역사별 정보({r['record_key']}) — 옛 빌림 {cur['coord_same_as_id']}에서 {int(r['d'])}m(노선별 승강장 위치, 2026-12-03)",
        'sources': srcs}})
print('빌림 풀기', len(ops))
submit('빌림 풀기 — 좌표만 다른 환승 정거장(레일포털 역사별 정보)', 'round-10 Q165 후속(2026-12-03 사용자 결정): 빌려 쓰는 환승 정거장도 레일포털 좌표로 — 빌림을 풀고 노선별 좌표·주소를 넣는다.', ops, APPLY)
