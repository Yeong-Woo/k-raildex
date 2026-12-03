"""외부 기준 자료로 빈 일본어·중국어(간체·번체) 역 이름 채우기 — 2026-12-03(사용자 결정: 일·중 모두 채운다).

근거: ext.v_station_compare 의 레일포털 역사별 정보(kric-station-info) 가운데 status = ours_blank 인 name_ja·name_zh_hans·name_zh_hant.
역 그룹 단위(entity_name kind translation). 같은 역 그룹의 레일포털 기록끼리 값이 엇갈리면 넣지 않고 보고한다.
출처 = src-kric-api-station-info(이름마다). 읽기는 DB(docker exec psql), 쓰기는 관리 API.
사용: python3 ext_fill_translations_2026_12_03.py [--apply]
"""
import json
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SRC = 'src-kric-api-station-info'
LANG = {'name_ja': 'ja', 'name_zh_hans': 'zh-Hans', 'name_zh_hant': 'zh-Hant'}
SQL = """select json_agg(x) from (
  select c.stn_id, c.field, array_agg(distinct c.theirs) vals, array_agg(distinct c.record_key) keys
    from ext.v_station_compare c
   where c.dataset_id = 'kric-station-info' and c.field in ('name_ja', 'name_zh_hans', 'name_zh_hant') and c.status = 'ours_blank'
   group by 1, 2 order by 1, 2) x"""
rows = json.loads(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', SQL],
                                 capture_output=True, text=True, check=True).stdout or 'null') or []
by, conflicts = {}, []
for r in rows:
    if len(r['vals']) > 1:
        conflicts.append((r['stn_id'], r['field'], r['vals']))
        continue
    by.setdefault(r['stn_id'], []).append(r)
ops, n = [], 0
for stn, items in sorted(by.items()):
    cur = get('station', stn)
    names = list(cur['names'])
    have = {(x['kind'], x['lang']) for x in names}
    for it in items:
        lang = LANG[it['field']]
        if ('translation', lang) in have:
            continue
        names.append({'name': it['vals'][0], 'kind': 'translation', 'lang': lang, 'valid_from': None, 'valid_to': None,
                      'source_id': SRC, 'note': f"레일포털 역사별 정보 {', '.join(it['keys'])}"})
        n += 1
    if len(names) > len(cur['names']):
        ops.append({'op': 'update', 'entity_type': 'station', 'id': stn, 'data': {'names': names}})
print('역 그룹', len(ops), '이름', n, '| 엇갈려 뺀 것', len(conflicts))
for c in conflicts:
    print('  ', c)
submit('빈 일·중 역 이름 채우기 — 레일포털 역사별 정보(외부 기준 자료 대조)',
       '2026-12-03 사용자 결정: 레일포털의 일본어·중국어(간체·번체) 이름으로 빈 칸을 채운다. 같은 역 그룹 안에서 값이 엇갈리는 것은 뺐다.', ops, APPLY)
