"""위키 문서 링크를 외부 코드로 넣는다 — 2026-12-03 (todo-qa-261203 SC-3, 결정 15).

입력: docs/quality-assurance/wiki-links-261203.tsv (entity_type · entity_id · name_ko · wiki · url · verified).
- verified=yes 인 것만(위키백과·리브레위키 325건). 나무위키 166건은 문서를 열어 보지 못해 넣지 않는다.
- 체계 kowiki·librewiki(0090 시드), 코드 = 주소의 문서 제목(퍼센트 인코딩을 풀고 밑줄은 빈칸으로).
- 이미 같은 체계·코드가 붙어 있으면 건너뛴다. 값의 근거가 아니라 참고 링크라 출처(source_id)는 붙이지 않는다.
**API 가 0090 을 아는 판이어야 한다(스택을 올린 뒤).** 사용: python3 wiki_links_2026_12_03.py [--apply]
"""
import collections
import csv
import sys
import urllib.parse
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, refs_of, submit

TSV = __file__.rsplit('/', 4)[0] + '/docs/quality-assurance/wiki-links-261203.tsv'
by_entity = collections.defaultdict(list)
for r in csv.DictReader(open(TSV, newline='', encoding='utf-8'), delimiter='\t'):
    if r['verified'] != 'yes' or r['wiki'] not in ('kowiki', 'librewiki'):
        continue
    title = urllib.parse.unquote(r['url'].split('/wiki/', 1)[1]).replace('_', ' ').strip()
    by_entity[(r['entity_type'], r['entity_id'])].append((r['wiki'], title))

ops, missing = [], []
for (et, eid), links in sorted(by_entity.items()):
    cur = get(et, eid)
    if not cur:
        missing.append(eid)
        continue
    refs = refs_of(cur)
    have = {(x['system'], x['code']) for x in refs}
    add = [{'system': w, 'code': t, 'label': None, 'is_primary': False, 'source_id': None, 'note': None}
           for w, t in dict.fromkeys(links) if (w, t) not in have]
    if add:
        ops.append({'op': 'update', 'entity_type': et, 'id': eid, 'data': {'external_refs': refs + add}})
print('개체', len(by_entity), '· 넣을 개체', len(ops), '· 링크', sum(len(o['data']['external_refs']) for o in ops), '(기존 포함)')
if missing:
    print('도감에 없는 id(건너뜀):', ', '.join(missing))
submit('위키 문서 링크(위키백과·리브레위키) — 외부 코드', 'QA 2026-12-03 이 모은 위키 문서 주소 가운데 문서를 실제로 열어 확인한 것. 참고 링크(값의 근거 아님).',
       ops, '--apply' in sys.argv)
