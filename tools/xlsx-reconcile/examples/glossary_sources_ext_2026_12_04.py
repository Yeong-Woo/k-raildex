"""용어에 외부 기준 자료(용어 자료 2종) 출처 붙이기 — 2026-12-04(todo-261204 3절 결정: ext 용어 자료에 같은 용어가 있으면 그 데이터셋 출처).

대상: 공식 출처가 없는 용어(품질 규칙 X-no-official-source 의 glossary_term).
맞추는 법: 괄호 앞 이름에서 공백을 뺀 값이 같으면 같은 용어. "A / B" 처럼 여러 용어를 묶은 항목은 낱말이 **모두** 자료에 있을 때만.
뜻풀이는 바꾸지 않는다(출처만 붙임). 이름은 같아도 뜻이 다른 것은 뺀다(SKIP). 출처가 없던 두 데이터셋은 출처를 새로 만들고 ext.dataset 에 잇는다.
이용허락범위는 공공데이터포털 자료 쪽(2026-12-04 확인): 두 자료 모두 "제한 없음".
사용: python3 glossary_sources_ext_2026_12_04.py [--apply]
"""
import json
import re
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
DATASETS = {  # 데이터셋 → (출처 id, 묶음, 제공기관, 자료 번호, 제목, 갱신)
    'odcloud-korail-rail-terms': ('src-korail-rail-terms', 'sg-korail', '한국철도공사', '15044498', '한국철도공사_철도 용어해설', None),
    'odcloud-kr-rail-dictionary': ('src-kr-rail-dictionary', 'sg-kr', '국가철도공단', '15067592', '국가철도공단_철도 용어 사전', 'yearly'),
}
# 이름은 같으나 뜻이 다름: 도감 term-8-3 '선형 (geometry)' = 지도 데이터의 좌표열, 사전 '선형' = 선로 중심선의 형상
SKIP = {'term-8-3'}


def psql(sql: str):
    out = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', sql],
                         capture_output=True, text=True, check=True).stdout
    return json.loads(out or 'null')


def key(name: str) -> str:
    return re.sub(r'\s', '', re.sub(r'\(.*$', '', name))


terms = psql("""select json_agg(json_build_object('id', g.id, 'term', g.term_ko)) from glossary_term g
  where g.deleted_at is null and not exists (select 1 from record_source r join source s on s.id = r.source_id
        where r.entity_id = g.id and s.type not in ('manual', 'wiki', 'map_data'))""") or []
recs = psql("""select json_agg(json_build_object('ds', dataset_id, 'key', record_key, 'name', payload->>'용어명'))
  from ext.raw_record where dataset_id in ('odcloud-korail-rail-terms', 'odcloud-kr-rail-dictionary')""") or []
index: dict[str, list[dict]] = {}
for r in recs:
    if r['name']:
        index.setdefault(key(r['name']), []).append(r)

ops, partial, none = [], [], []
for t in sorted(terms, key=lambda x: x['id']):
    if t['id'] in SKIP:
        none.append((t['id'], t['term'], ['뜻 다름 — 뺌']))
        continue
    parts = [key(p) for p in t['term'].split('/') if key(p)]
    hits = {p: index.get(p, []) for p in parts}
    if not all(hits.values()):
        (partial if any(hits.values()) else none).append((t['id'], t['term'], [p for p, h in hits.items() if h]))
        continue
    cur = get('glossary_term', t['id'])
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur.get('sources', [])]
    have = {s['source_id'] for s in srcs}
    for ds, (sid, *_rest) in DATASETS.items():
        found = [h for p in parts for h in hits[p] if h['ds'] == ds]
        if found and sid not in have:
            srcs.append({'source_id': sid, 'field': None,
                         'locator': ', '.join(f"{h['name']}(순번 {h['key']})" for h in found),
                         'note': '같은 용어가 실린 공식 용어 자료 — 뜻풀이는 도감 정리(2026-12-04)'})
    ops.append({'op': 'update', 'entity_type': 'glossary_term', 'id': t['id'], 'data': {'sources': srcs}})

src_ops = []
for ds, (sid, group, pub, no, title, refresh) in DATASETS.items():
    if get('source', sid):
        continue
    src_ops.append({'op': 'create', 'entity_type': 'source', 'data': {
        'id': sid, 'group_id': group, 'type': 'dataset_api', 'publisher': pub, 'title': f'{title} (공공데이터포털 {no})',
        'url': f'https://www.data.go.kr/data/{no}/fileData.do', 'license': '이용허락범위 제한 없음', 'license_class': 'open',
        'attribution': f'{pub}, {title.split("_", 1)[1]} (공공데이터포털)', 'retrieved_at': '2026-12-03', 'checked_at': '2026-12-04',
        'refresh': refresh, 'review_status': 'unverified',
        'note': '공공데이터포털 파일 데이터 API(odcloud)로 받음 — 외부 기준 자료(ext) 원본 층'}})

print('출처 붙임', len(ops), '| 일부만 맞음', len(partial), '| 없음', len(none))
for o in ops:
    print('  +', o['id'], [s['locator'] for s in o['data']['sources'] if s['source_id'] in {v[0] for v in DATASETS.values()}])
for p in partial:
    print('  ~', *p)
submit('용어 공식 출처 — 외부 기준 자료 용어 자료 2종', 'todo-261204 3절(2026-12-04 결정): ext 용어 자료에 같은 용어가 있으면 그 데이터셋 출처를 붙인다(뜻풀이는 그대로).',
       src_ops + ops, APPLY)
if APPLY:
    sql = ''.join(f"UPDATE ext.dataset SET source_id = '{v[0]}' WHERE id = '{d}' AND source_id IS NULL;" for d, v in DATASETS.items())
    subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-c', sql], check=True)
