"""외부 기준 자료로 빈 주소 채우기(EXT-7 — 우리 값이 비었으면 우선순위 자료로 채운다) — 2026-12-03.

근거: ext.v_station_compare 의 레일포털 역사별 정보(kric-station-info, 우선순위 1위) 가운데 status = ours_blank 인 도로명·지번.
대상: 자기 좌표·주소를 가진 정거장만(다른 정거장의 좌표를 빌리는 정거장은 주소도 빌려 쓰므로 제외). 숫자가 없는 지번(동 이름뿐)은 넣지 않는다.
출처 = src-kric-api-station-info, 위치(locator) = 레일포털 운영기관|선|역 코드. 읽기는 DB(docker exec psql), 쓰기는 관리 API.
사용: python3 ext_fill_address_2026_12_03.py [--apply]
"""
import json
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SRC = 'src-kric-api-station-info'
SQL = """select json_agg(x) from (
  select c.entity_id, c.record_key, c.field, c.theirs
    from ext.v_station_compare c
   where c.dataset_id = 'kric-station-info' and c.entity_type = 'line_station'
     and c.field in ('address_road', 'address_jibun') and c.status = 'ours_blank' and not c.o_borrowed
     and c.theirs ~ '[0-9]'
   order by 1, 3) x"""
rows = json.loads(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', SQL],
                                 capture_output=True, text=True, check=True).stdout or 'null') or []
by = {}
for r in rows:
    by.setdefault(r['entity_id'], []).append(r)
ops = []
for ls_id, items in sorted(by.items()):
    cur = get('line_station', ls_id)
    data, srcs = {}, [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources']]
    for it in items:
        if cur.get(it['field']):
            continue   # 그사이 채워졌으면 건너뜀
        data[it['field']] = it['theirs']
        srcs.append({'source_id': SRC, 'field': it['field'], 'locator': it['record_key'], 'note': None})
    if data:
        ops.append({'op': 'update', 'entity_type': 'line_station', 'id': ls_id, 'data': {**data, 'sources': srcs}})
print('정거장', len(ops), '칸', sum(len(o['data']) - 1 for o in ops))
submit('빈 주소 채우기 — 레일포털 역사별 정보(외부 기준 자료 대조)', 'EXT-7(2026-12-03): 우리 값이 빈 도로명·지번을 레일포털 역사별 정보로 채운다. 자기 주소를 가진 정거장만.', ops, APPLY)
