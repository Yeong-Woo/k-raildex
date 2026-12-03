"""서울 2호선 정차 패턴을 순환(내선·외선) + 지선 둘로 — 2026-12-04(todo-261204 2절 결정: 2호선 본선도 순환 패턴으로).

정차 순서는 서울교통공사 열차운행시각표 판 tte-seoul-metro-seoul-metro-20260914 에서 가장 많은 열차의 순서 그대로
(내선 565편·외선 577편 = 성수 출발 한 바퀴 43곳 + 성수 도착, 성수지선 상·하행 각 321편, 신정지선 상·하행 각 320편).
지금의 "완행"(본선+지선 51곳을 한 줄로 묶은 것)은 없애고 넷으로 바꾼다. 출처 = 그 판의 출처.
사용: python3 seoul2_loop_patterns_2026_12_04.py [--apply]
"""
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

ED = 'tte-seoul-metro-seoul-metro-20260914'
SQL = f"""with seqs as (select t.id, t.direction, string_agg(s.line_station_id, ',' order by s.seq) filter (where s.stops) sq
 from train_trip t join train_trip_stop s on s.trip_id=t.id where t.service_id='svc-sudogwon-2' and t.edition_id='{ED}' group by t.id, t.direction)
select direction, count(*), sq from seqs group by 1,3 order by 2 desc limit 6"""
out = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-F', '|', '-c', SQL],
                     capture_output=True, text=True, check=True).stdout.strip().split('\n')
rows = [(d, int(n), sq.split(',')) for d, n, sq in (l.split('|') for l in out)]
inner = next(s for d, n, s in rows if d == 'inner')
outer = next(s for d, n, s in rows if d == 'outer')
assert inner[0] == inner[-1] == outer[0] == outer[-1] == 'ls-seoul-2--seongsu' and len(inner) == len(outer) == 44
seongsu = next(s for d, n, s in rows if d == 'down' and s[0] == 'ls-seoul-2--seongsu')
sinjeong = next(s for d, n, s in rows if d == 'up' and s[0] == 'ls-seoul-2--sindorim')
src = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c',
                      f"select source_id from timetable_edition where id = '{ED}'"], capture_output=True, text=True, check=True).stdout.strip()
pats = [
    {'code': 'loop-inner', 'name_ko': '순환(내선)', 'type': 'local', 'is_loop': True, 'direction': 'inner', 'stops': inner,
     'note': f'{ED} 내선 순환 열차의 정차 순서(성수 출발·도착)'},
    {'code': 'loop-outer', 'name_ko': '순환(외선)', 'type': 'local', 'is_loop': True, 'direction': 'outer', 'stops': outer,
     'note': f'{ED} 외선 순환 열차의 정차 순서(성수 출발·도착)'},
    {'code': 'branch-seongsu', 'name_ko': '성수지선', 'type': 'local', 'stops': seongsu, 'note': f'{ED} 성수~신설동'},
    {'code': 'branch-sinjeong', 'name_ko': '신정지선', 'type': 'local', 'stops': sinjeong, 'note': f'{ED} 신도림~까치산'},
]
sv = get('service', 'svc-sudogwon-2')
print('지금 패턴', [(p['code'], len(p['stops'])) for p in sv['stop_patterns']], '→', [(p['code'], len(p['stops'])) for p in pats], '출처', src)
srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in sv['sources']]
if src and src not in {s['source_id'] for s in srcs}:
    srcs.append({'source_id': src, 'field': 'stop_patterns', 'locator': ED, 'note': '정차 패턴 = 시각표 열차의 정차 순서'})
submit('서울 2호선 정차 패턴 — 순환(내선·외선)·지선 2', 'todo-261204 2절(2026-12-04 결정): 2호선 본선도 내선·외선 순환 패턴으로.',
       [{'op': 'update', 'entity_type': 'service', 'id': 'svc-sudogwon-2', 'data': {'stop_patterns': pats, 'sources': srcs, 'checked_at': '2026-12-04'}}],
       '--apply' in sys.argv)
