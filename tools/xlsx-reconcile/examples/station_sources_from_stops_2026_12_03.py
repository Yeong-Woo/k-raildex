"""공식 출처가 없는 역 그룹에, 소속 정거장이 이미 달고 있는 공식 출처를 붙인다 — 2026-12-03 (todo-qa-261203 N2 후속).

정거장(line_station)은 고시·공공데이터 출처를 달고 있는데 역 그룹에는 없는 경우. 주소 검색·지오코더(vworld·juso)와 언론은 빼고
고시·공공데이터 파일만 옮긴다. 메모에 어느 정거장의 출처인지 적는다. 읽기는 DB(docker exec psql), 쓰기는 관리 API.
사용: python3 station_sources_from_stops_2026_12_03.py [--apply]
"""
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SQL = """
with un as (select s.id from station s where s.deleted_at is null and not exists (
    select 1 from record_source r join source x on x.id = r.source_id
     where r.entity_id = s.id and x.type not in ('manual', 'wiki', 'map_data')))
select un.id, x.id, string_agg(distinct ls.id, ',' order by ls.id)
  from un join line_station ls on ls.station_id = un.id and ls.deleted_at is null
  join record_source r on r.entity_id = ls.id join source x on x.id = r.source_id
 where x.type in ('notice', 'dataset_file', 'official_page', 'press_release') and x.deleted_at is null
 group by 1, 2 order by 1, 2"""
out = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-F', '|', '-c', SQL],
                     capture_output=True, text=True, check=True).stdout
by = {}
for line in out.strip().split('\n'):
    stn, sid, lss = line.split('|')
    by.setdefault(stn, []).append((sid, lss))
ops = []
for stn, rows in sorted(by.items()):
    cur = get('station', stn)
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources']]
    add = [{'source_id': sid, 'field': None, 'locator': None, 'note': f'소속 정거장({lss})의 출처'} for sid, lss in rows]
    ops.append({'op': 'update', 'entity_type': 'station', 'id': stn, 'data': {'sources': srcs + add}})
print('역 그룹', len(ops))
submit('역 그룹에 소속 정거장의 공식 출처 붙이기', '2026-12-03 결정: 공공데이터·고시에서 확인되는 것은 출처를 붙인다.', ops, APPLY)
