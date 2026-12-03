"""레일포털 안에서 엇갈린 일·중 역 이름 채우기 — 2026-12-03(review-261203 Q168 A: 다른 자료와 같은 값이면 채움).

대상: ext_fill_translations_2026_12_03.py 에서 레일포털 기록끼리 값이 엇갈려 뺀 역 그룹·언어(아직 빈 칸).
고르는 법:
  1) 다른 자료(서울 열린데이터 등)의 값 가운데 레일포털 값과 같은 것이 정확히 하나면 그 값(출처 = 그 자료와 레일포털 둘 다).
  2) 간체·번체가 섞인 것: 레일포털 값 둘 가운데 하나가 이미 넣은 다른 글자체 이름(간체 칸이면 번체 이름)과 같으면 다른 하나
     (간체 칸에 번체가 든 것 — 백마 白馬/白马). 글자 수가 같은 두 값일 때만(부역명 차이는 글자체가 아님).
  한글이 섞인 값은 고르지 않는다. 그 밖은 비워 둔다(보고).
사용: python3 ext_translation_conflicts_2026_12_03.py [--apply]
"""
import json
import re
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
KRIC_SRC = 'src-kric-api-station-info'
LANG = {'name_ja': 'ja', 'name_zh_hans': 'zh-Hans', 'name_zh_hant': 'zh-Hant'}
OTHER = {'name_zh_hans': 'zh-Hant', 'name_zh_hant': 'zh-Hans'}
HANGUL = re.compile('[가-힣]')
SQL = """select json_agg(x) from (
  with k as (select stn_id, field, array_agg(distinct theirs) vals, array_agg(distinct record_key) keys from ext.v_station_compare
              where dataset_id = 'kric-station-info' and field in ('name_ja', 'name_zh_hans', 'name_zh_hant') and status = 'ours_blank'
              group by 1, 2 having count(distinct theirs) > 1)
  select k.stn_id, k.field, k.vals, k.keys,
         (select json_agg(json_build_object('dataset', o.dataset_id, 'value', o.theirs, 'key', o.record_key, 'source', d.source_id))
            from ext.v_station_compare o join ext.dataset d on d.id = o.dataset_id
           where o.stn_id = k.stn_id and o.field = k.field and o.dataset_id <> 'kric-station-info' and o.theirs is not null) others
    from k order by 1, 2) x"""
rows = json.loads(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', SQL],
                                 capture_output=True, text=True, check=True).stdout or 'null') or []
cache, picks, left = {}, {}, []
for r in rows:
    stn, field = r['stn_id'], r['field']
    cur = cache.setdefault(stn, get('station', stn))
    have = {(x['kind'], x['lang']): x['name'] for x in cur['names']}
    if ('translation', LANG[field]) in have:
        continue
    vals = [v for v in r['vals'] if not HANGUL.search(v)]
    others = r['others'] or []
    agree = sorted({o['value'] for o in others} & set(vals))
    pick, why, srcs = None, None, []
    if len(agree) == 1:
        pick = agree[0]
        o = next(o for o in others if o['value'] == pick)
        why = f"레일포털·{o['dataset']} 같은 값"
        if o['source']:
            srcs.append((o['source'], o['key']))
    other_name = have.get(('translation', OTHER.get(field, '')))
    # 글자체 차이만인 것(글자 수가 같음)에만 — 부역명이 붙은 것과의 차이는 글자체가 아니다
    if field in OTHER and len(vals) == 2 and len(vals[0]) == len(vals[1]):
        if pick is not None and pick == other_name:
            pick, why, srcs = next(v for v in vals if v != other_name), f'{OTHER[field]} 이름과 같은 값을 뺌(글자체)', []
        elif pick is None and other_name in vals:
            pick, why = next(v for v in vals if v != other_name), f'{OTHER[field]} 이름과 같은 값을 뺌(글자체)'
    if pick is None:
        left.append((stn, field, r['vals'], sorted({o['value'] for o in others})))
        continue
    picks.setdefault(stn, []).append({'name': pick, 'kind': 'translation', 'lang': LANG[field], 'valid_from': None, 'valid_to': None,
                                      'source_id': srcs[0][0] if srcs else KRIC_SRC,
                                      'note': f"{why} — 레일포털 역사별 정보 {', '.join(r['keys'])} 값 {' / '.join(r['vals'])}"})
ops = [{'op': 'update', 'entity_type': 'station', 'id': stn, 'data': {'names': list(cache[stn]['names']) + items}}
       for stn, items in sorted(picks.items())]
print('채움 역 그룹', len(ops), '이름', sum(len(v) for v in picks.values()), '| 비워 둠', len(left))
for stn, items in sorted(picks.items()):
    for it in items:
        print('  +', stn, it['lang'], it['name'], '|', it['note'][:60])
for l in left:
    print('  -', *l)
submit('엇갈린 일·중 역 이름 채우기(외부 기준 자료 대조)', 'review-261203 Q168 A(2026-12-03): 레일포털 기록끼리 엇갈린 일·중 이름은 다른 자료와 같은 값이 있을 때만 채운다.', ops, APPLY)
