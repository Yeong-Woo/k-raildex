"""정거장 개통일 빈칸 채우기 — 국가철도공단 철도역 정보의 역연혁(ext.station_event) — 2026-12-04(todo-261204 3절 D-20 결정).

규칙(ext.v_compare_candidate kind = opened, 0007):
  - 도감 개통일이 빈 정거장만. 후보 상태가 ours_blank 이고 값이 하나뿐인 것만 채운다.
    ours_blank = 역명 변경·폐지 기록이 없고 영업 시작 사건이 하나뿐인 역(정거장 하나)의 그 사건(0008).
  - "○○선 개통" 사건(line_open)은 쓰지 않는다 — 운영 자료로 보니 복선전철·전철화·누리로 운행 시작·"개통 예정" 같은 개량·운행 사건이 대부분(2026-12-04).
  - 역사 이전·이설·신축 뒤 영업개시("1943.06.01 역사 이전 영업개시")는 개통이 아니다 — 뺀다.
  - 정거장이 여럿인 역의 첫 영업 시작·폐지 뒤 부활(ambiguous)·후보가 엇갈리는 것은 채우지 않는다 → 관리 앱 [자료 대조] 개통일 탭.
  - 노선 개통일로 추정하지 않는다(원칙 1). 출처 = 데이터셋 출처(src-kric-station-info), 위치 = 역 이름 · 사건 원문.
사용: python3 ext_fill_opened_2026_12_04.py [--apply]
"""
import json
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

SQL = """select json_agg(x) from (
  select c.target_id, min(c.theirs) as day, count(distinct c.theirs) as n, bool_and(c.status = 'ours_blank') as all_blank,
         min(d.source_id) as source_id,
         string_agg(e.event_raw, ' / ' order by e.seq) as raw, min(c.record_key) as rec
    from ext.v_compare_candidate c
    join ext.dataset d on d.id = c.dataset_id
    join ext.station_event e on e.dataset_id = c.dataset_id and e.record_key = c.record_key and e.event_date::text = c.theirs
   where c.kind = 'opened' and c.ours is null and e.kind = 'open' and e.event_raw !~ '이전|이설|신축'
   group by c.target_id) x"""
rows = json.loads(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', SQL],
                                 capture_output=True, text=True, check=True).stdout or 'null') or []
ops, left = [], []
for r in sorted(rows, key=lambda x: x['target_id']):
    if not (r['all_blank'] and r['n'] == 1 and r['source_id']):
        left.append(r)
        continue
    cur = get('line_station', r['target_id'])
    if cur.get('opened') is not None:
        continue
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources'] if x.get('field') != 'opened']
    srcs.append({'source_id': r['source_id'], 'field': 'opened', 'locator': r['rec'], 'note': f"역연혁: {r['raw'][:180]}"})
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': r['target_id'],
                'data': {'opened': {'value': r['day'], 'precision': 'day'}, 'sources': srcs}})
print('채움', len(ops), '| 자료 대조로 남김', len(left))
for o in ops[:15]:
    print('  +', o['id'], o['data']['opened']['value'])
submit('정거장 개통일 — 국가철도공단 철도역 정보 역연혁', 'todo-261204 3절 D-20(2026-12-04 결정): ext 자료가 출처. 판정 규칙이 하나로 정한 빈칸만 채움.',
       ops, '--apply' in sys.argv)
