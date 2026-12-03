"""위키·OSM 출처 연결을 걷어 내고 위키는 문서 링크로 옮긴다 — 2026-12-03 (todo-qa-261203 N2, 사용자 결정).

결정: 위키·OSM 은 출처가 아니라 참고 자료. 출처 연결(record_source)은 지우고, 위키는 외부 코드(kowiki·librewiki·namuwiki)의
문서 링크로 둔다. 출처가 0개가 되는 개체는 그대로 둔다(공개 사이트 "공식 출처 미확인", 품질 규칙 X-no-official-source).
- 대상: 종류가 wiki·map_data 인 출처가 레코드 출처로 붙은 개체 전부(약 1,800개), 이름(entity_name)의 출처가 그런 것.
- 문서 링크: ① 위치 메모(locator)의 문서 제목 — "경전선/역 목록 — 2. 구 경전선" 의 " — " 앞. 각주·연혁처럼 제목이 아닌 것은 건너뜀.
  나무위키는 문서를 열어 확인하지 못했으므로 메모에 "미확인"을 적는다. ② QA 가 확인한 링크(wiki-links-261203.tsv, verified=yes).
- 그대로 두는 것(보고만): 계획 반영 내역·단계 이력·노선 선형의 출처로 쓰인 위키(각각 출처가 필수인 사실 — 공식 근거를 찾아 바꿔야 한다).
**API 가 0092(출처 0개 허용)를 아는 판이어야 한다.** 사용: python3 wiki_osm_to_reference_2026_12_03.py [--apply]
"""
import collections
import csv
import subprocess
import sys
import urllib.parse
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, names_of, refs_of, submit


def psql(sql: str) -> list[list[str]]:
    out = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-F', '\t', '-c', sql],
                         capture_output=True, text=True, check=True).stdout
    return [l.split('\t') for l in out.splitlines() if l]


REF_SRC = {r[0]: r[1] for r in psql("select id, type from source where type in ('wiki','map_data')")}
SYSTEM = lambda sid: ('namuwiki' if 'namu' in sid else 'librewiki' if 'libre' in sid else 'kowiki' if 'wikipedia' in sid else None)
targets = psql("select distinct e.id, e.type from entity e where e.deleted_at is null and ("
               "exists (select 1 from record_source r join source s on s.id=r.source_id where r.entity_id=e.id and s.type in ('wiki','map_data')) "
               "or exists (select 1 from entity_name n join source s on s.id=n.source_id where n.entity_id=e.id and s.type in ('wiki','map_data'))) order by 2,1")

qa = collections.defaultdict(list)
TSV = __file__.rsplit('/', 4)[0] + '/docs/quality-assurance/wiki-links-261203.tsv'
for r in csv.DictReader(open(TSV, newline='', encoding='utf-8'), delimiter='\t'):
    if r['verified'] == 'yes' and r['wiki'] in ('kowiki', 'librewiki'):
        qa[r['entity_id']].append((r['wiki'], urllib.parse.unquote(r['url'].split('/wiki/', 1)[1]).replace('_', ' ').strip(), None))


def title_of(locator: str | None) -> str | None:
    t = (locator or '').split(' — ')[0].strip()
    if not t or any(x in t for x in ('각주', '연혁', '[', '노선별 역 목록', ',')) or len(t) > 40:
        return None
    return t


ops, stats = [], collections.Counter()
for eid, etype in targets:
    cur = get(etype, eid)
    if not cur:
        stats['읽지 못함'] += 1
        continue
    keep = [s for s in cur.get('sources', []) if s['source_id'] not in REF_SRC]
    drop = [s for s in cur.get('sources', []) if s['source_id'] in REF_SRC]
    refs = refs_of(cur)
    have = {(x['system'], x['code']) for x in refs}
    links = list(qa.get(eid, []))
    for s in drop:
        sysname, t = SYSTEM(s['source_id']), title_of(s.get('locator'))
        if sysname and t:
            links.append((sysname, t, '옛 출처 연결의 위치 메모에서 옮김' + (' — 문서 미확인' if sysname == 'namuwiki' else '')))
    add = []
    for sysname, t, note in dict.fromkeys(links):
        if (sysname, t) not in have:
            have.add((sysname, t))
            add.append({'system': sysname, 'code': t, 'label': None, 'is_primary': False, 'source_id': None, 'note': note})
    data = {'sources': [{k: s.get(k) for k in ('source_id', 'field', 'locator', 'note')} for s in keep]}
    if add:
        data['external_refs'] = refs + add
    names = names_of(cur)
    if any(n.get('source_id') in REF_SRC for n in names):
        data['names'] = [{**n, 'source_id': None} if n.get('source_id') in REF_SRC else n for n in names]
        stats['이름 출처 비움'] += 1
    stats['출처 연결 삭제'] += len(drop)
    stats['문서 링크 추가'] += len(add)
    stats['출처 0개가 됨'] += 0 if keep else 1
    ops.append({'op': 'update', 'entity_type': etype, 'id': eid, 'data': data})
# QA 링크만 있는 개체(위키 출처 연결은 없던 것)
done = {o['id'] for o in ops}
for eid, links in qa.items():
    if eid in done:
        continue
    etype = next((t for i, t in psql(f"select id, type from entity where id = '{eid}' and deleted_at is null")), None)
    cur = etype and get(etype, eid)
    if not cur:
        continue
    refs = refs_of(cur)
    have = {(x['system'], x['code']) for x in refs}
    add = [{'system': w, 'code': t, 'label': None, 'is_primary': False, 'source_id': None, 'note': None}
           for w, t, _ in dict.fromkeys(links) if (w, t) not in have]
    if add:
        stats['문서 링크 추가'] += len(add)
        ops.append({'op': 'update', 'entity_type': etype, 'id': eid, 'data': {'external_refs': refs + add}})

print('개체', len(ops), dict(stats))
for tb, col in (('plan_ref', 'source_id'), ('plan_stage_event', 'source_id'), ('line_geometry', 'source_id')):
    rows = psql(f"select x.{'plan_id' if tb != 'line_geometry' else 'line_id'}, x.{col} from {tb} x join source s on s.id = x.{col} where s.type in ('wiki','map_data')")
    print(f'  그대로 둠 — {tb}.{col}: {len(rows)}건', sorted({r[0] for r in rows})[:12])
B = 100000   # 한 묶음으로 — 검증(V-H25)이 이웃 개체까지 보므로 나눠 넣으면 아직 안 옮긴 이웃에 걸린다
for i in range(0, len(ops), B):
    submit(f'위키·OSM 출처 연결을 참고 자료(문서 링크)로 — {i // B + 1}/{(len(ops) + B - 1) // B}',
           '2026-12-03 사용자 결정: 위키·OSM 은 출처가 아니라 참고 자료. 출처 연결을 지우고 위키는 외부 코드 문서 링크로 옮긴다. 값은 바꾸지 않는다.',
           ops[i:i + B], '--apply' in sys.argv)
