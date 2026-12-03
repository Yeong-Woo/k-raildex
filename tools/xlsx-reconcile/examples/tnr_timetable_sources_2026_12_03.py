"""공식 출처가 없는 열차번호대에 시간표 판의 출처를 붙인다 — 2026-12-03 (todo-qa-261203 N2 후속).

사용자 결정(2026-12-03): 공식 출처 미확인으로 두되 공공데이터(API·파일)에서 찾을 수 있으면 출처를 붙인다.
도감에 넣은 운영기관 시간표(공식 파일·API)의 열차가 번호대에 들고 열차 등급이 번호대와 어긋나지 않으면, 그 시간표 출처를 붙인다.
시간표가 뒷받침하는 것은 "이 번호의 열차가 이 등급으로 다닌다"까지다 — 번호대의 경계·설명은 여전히 공식 출처가 없다는 것을 메모에 적는다.
운영기관·시간표 종류마다 가장 새 판만 본다. 읽기는 DB(docker exec psql), 쓰기는 관리 API.
사용: python3 tnr_timetable_sources_2026_12_03.py [--apply]
"""
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SQL = r"""
with un as (select t.* from train_number_range t where deleted_at is null and not exists (
    select 1 from record_source r join source s on s.id = r.source_id
     where r.entity_id = t.id and s.type not in ('manual', 'wiki', 'map_data'))),
latest as (select distinct on (operator_id, regexp_replace(id, '-[0-9]{8}$', '')) id, source_id, valid_from
             from timetable_edition where source_id is not null
            order by operator_id, regexp_replace(id, '-[0-9]{8}$', ''), valid_from desc)
select un.id, e.source_id, e.valid_from, count(*), min(substring(t.train_no, '([0-9]+)$')::int), max(substring(t.train_no, '([0-9]+)$')::int),
       count(*) filter (where un.train_class_id is not null and t.train_class_id is distinct from un.train_class_id)
  from un join v_trip_number_range x on x.range_id = un.id join train_trip t on t.id = x.trip_id join latest e on e.id = t.edition_id
 group by 1, 2, 3 order by 1, 2"""
out = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-F', '|', '-c', SQL],
                     capture_output=True, text=True, check=True).stdout
by = {}
for line in out.strip().split('\n'):
    rid, sid, day, n, lo, hi, bad = line.split('|')
    if int(bad):
        continue   # 등급이 번호대와 다른 열차가 섞임 — 붙이지 않는다
    by.setdefault(rid, []).append((sid, day, int(n), lo, hi))
ops = []
for rid, rows in sorted(by.items()):
    cur = get('train_number_range', rid)
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources']]
    have = {s['source_id'] for s in srcs}
    add = [{'source_id': sid, 'field': None, 'locator': None,
            'note': f'{day} 시행 시간표의 열차 {n}개(번호 {lo}~{hi})가 이 번호대에 든다. 번호대의 경계·설명은 공식 출처 미확인'}
           for sid, day, n, lo, hi in rows if sid not in have]
    if add:
        ops.append({'op': 'update', 'entity_type': 'train_number_range', 'id': rid, 'data': {'sources': srcs + add}})
print('번호대', len(ops))
submit('열차번호대에 시간표 출처 붙이기(시간표로 확인되는 번호대)',
       '2026-12-03 결정: 공공데이터에서 확인되는 것은 출처를 붙인다. 시간표가 뒷받침하는 범위(운행 번호·등급)는 메모에 적음.', ops, APPLY)
