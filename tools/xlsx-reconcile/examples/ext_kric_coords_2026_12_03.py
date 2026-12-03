"""정거장 좌표를 레일포털 좌표로 — 2026-12-03(round-10 Q165 사용자 결정).

대상: 레일포털 역사별 정보와 대응하고 좌표가 100m 넘게 다른 정거장(자기 좌표를 가진 것). 5km 넘게 떨어진 것은 레일포털 자료 오류로 보고 뺀다
(중앙선 양원 — 189km). 좌표 출처 = 기관 공개 좌표, 출처 = src-kric-api-station-info(geom, 위치 = 레일포털 코드).
이 정거장의 좌표를 빌려 쓰는 다른 정거장은 따라 바뀐다.
사용: python3 ext_kric_coords_2026_12_03.py [--apply]
"""
import json
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SRC = 'src-kric-api-station-info'
SQL = """select json_agg(x) from (
  select c.entity_id, c.record_key, round(c.distance_m) d, st_y(r.geom::geometry) lat, st_x(r.geom::geometry) lng
    from ext.v_station_compare c
    join ext.station_record r on r.dataset_id = c.dataset_id and r.record_key = c.record_key
   where c.dataset_id = 'kric-station-info' and c.entity_type = 'line_station' and c.field = 'geom'
     and c.status = 'differs' and not c.o_borrowed
   order by 1) x"""
rows = json.loads(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', SQL],
                                 capture_output=True, text=True, check=True).stdout or 'null') or []
ops, skipped = [], []
for r in rows:
    if r['d'] > 5000:
        skipped.append((r['entity_id'], r['d']))
        continue
    cur = get('line_station', r['entity_id'])
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources'] if x.get('field') != 'geom']
    srcs.append({'source_id': SRC, 'field': 'geom', 'locator': r['record_key'], 'note': f"옛 좌표에서 {int(r['d'])}m"})
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': r['entity_id'], 'data': {
        'geom': {'lat': round(r['lat'], 6), 'lng': round(r['lng'], 6)}, 'coord_source': 'official', 'coord_basis': None, 'sources': srcs}})
print('바꿈', len(ops), '| 뺌', skipped)
submit('정거장 좌표 → 레일포털 좌표(100m 넘게 다른 것)', 'round-10 Q165(2026-12-03 사용자 결정): 레일포털 역사별 정보와 100m 넘게 다른 정거장 좌표를 레일포털 좌표로. 5km 넘는 것은 자료 오류로 보고 뺐다.', ops, APPLY)
