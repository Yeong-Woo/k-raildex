"""판단하지 못한 주소 28칸을 자료 값으로 — 2026-12-03(round-10 Q166 사용자 결정).

대상: ext_address_evidence_2026_12_03.py 판정에서 ambiguous 로 남은 칸(docs/review/ext-address-2026-12-03.md 의 표).
우리 값이 그사이 바뀌지 않은 칸만 우선순위 자료 값으로 바꾼다. 출처 = 그 자료의 데이터셋 출처(위치 = 레코드 키).
사용: python3 ext_address_ambiguous_2026_12_03.py <판정.tsv> [--apply]
"""
import csv
import json
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

TSV = sys.argv[1]
APPLY = '--apply' in sys.argv
src_of = dict(
    l.split('|')
    for l in subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c',
                             'select id, coalesce(source_id, \'\') from ext.dataset'], capture_output=True, text=True, check=True).stdout.split()
)
rows = [r for r in csv.DictReader(open(TSV, encoding='utf-8'), delimiter='\t') if r['verdict'] == 'ambiguous']
by = {}
for r in rows:
    by.setdefault(r['entity_id'], []).append(r)
ops, skipped = [], []
for ls_id, items in sorted(by.items()):
    cur = get('line_station', ls_id)
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources']]
    data = {}
    for it in items:
        sid = src_of.get(it['dataset_id'])
        if cur.get(it['field']) != it['ours'] or not sid:
            skipped.append((ls_id, it['field'], '우리 값이 바뀜' if sid else '출처 없음'))
            continue
        data[it['field']] = it['theirs']
        srcs = [s for s in srcs if s['field'] != it['field']]
        srcs.append({'source_id': sid, 'field': it['field'], 'locator': it['record_key'], 'note': f"옛 값 {it['ours']}"})
    if data:
        ops.append({'op': 'update', 'entity_type': 'line_station', 'id': ls_id, 'data': {**data, 'sources': srcs}})
print('바꿈 정거장', len(ops), '칸', sum(len(o['data']) - 1 for o in ops), '| 건너뜀', skipped)
submit('판단하지 못한 주소를 자료 값으로(외부 기준 자료 대조)', 'round-10 Q166(2026-12-03 사용자 결정): 지오코더로 판단하지 못한 주소 칸을 우선순위 자료의 값으로 바꾼다.', ops, APPLY)
