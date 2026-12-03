"""외부 기준 자료와 다른 정거장 주소 판정(EXT-7 — 원인을 본 뒤 우리 값이 틀린 것만 교체) — 2026-12-03.

대상: ext.v_station_compare 에서 도로명·지번이 다른(status = differs) 정거장 가운데 자기 주소를 가진 것(다른 정거장 주소를 빌리는 것은 빼고).
자료 값은 데이터셋 우선순위(EXT-6)가 가장 앞선 것 하나.
근거 = VWorld 지오코더(관리 API /v1/admin/address/geocode): "지하"를 떼고 조회하고, 돌려준 정제 주소의 건물번호·지번이 조회한 것과 같을 때만 "찾음".
판정: 자료만 찾음 → 교체 / 둘 다 찾음 → 정거장 좌표에 자료 쪽이 100m 이상 가깝고 500m 안이면 교체, 우리 쪽이 가까우면 그대로 /
      우리만 찾음 → 그대로 / 둘 다 못 찾음·그 밖 → 애매(보고서).
사용: python3 ext_address_evidence_2026_12_03.py <보고서.tsv> [--apply]
"""
import csv
import json
import math
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

OUT = sys.argv[1]
APPLY = '--apply' in sys.argv
SQL = """select json_agg(x) from (
  select distinct on (c.entity_id, c.field) c.entity_id, c.field, c.ours, c.theirs, c.dataset_id, c.record_key, d.source_id,
         st_y(p.geom::geometry) lat, st_x(p.geom::geometry) lng
    from ext.v_station_compare c
    join ext.dataset d on d.id = c.dataset_id
    join public.v_line_station_point p on p.line_station_id = c.entity_id
   where c.entity_type = 'line_station' and c.field in ('address_road', 'address_jibun') and c.status = 'differs' and not c.o_borrowed
   order by c.entity_id, c.field, d.priority, c.dataset_id) x"""
rows = json.loads(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', SQL],
                                 capture_output=True, text=True, check=True).stdout or 'null') or []
cache = {}


def nums(a):
    """주소의 마지막 번호(건물번호 또는 지번)"""
    m = re.findall(r'(?:산\s?)?\d+(?:-\d+)?', re.sub(r'\([^)]*\)', '', a or ''))
    return m[-1].replace(' ', '') if m else None


def geocode(field, addr):
    if not addr:
        return None
    q = re.sub(r'지하\s*', '', addr) if field == 'address_road' else addr
    key = (field, q)
    if key not in cache:
        kind = 'road' if field == 'address_road' else 'jibun'
        url = f"http://127.0.0.1:5101/v1/admin/address/geocode?{kind}={urllib.parse.quote(q)}"
        try:
            r = json.load(urllib.request.urlopen(url, timeout=30)).get('result')
        except Exception:
            r = None
        time.sleep(0.05)
        ok = bool(r) and nums(r.get('refined')) == nums(q)
        cache[key] = r['point'] if ok else None
    return cache[key]


def dist(a, lat, lng):
    if not a or lat is None:
        return None
    dy = (a['lat'] - lat) * 111320
    dx = (a['lng'] - lng) * 111320 * math.cos(math.radians(lat))
    return round(math.hypot(dx, dy))


out, ops_by = [], {}
for r in rows:
    g_o, g_t = geocode(r['field'], r['ours']), geocode(r['field'], r['theirs'])
    d_o, d_t = dist(g_o, r['lat'], r['lng']), dist(g_t, r['lat'], r['lng'])
    if g_t and not g_o:
        verdict = 'replace' if (d_t is not None and d_t <= 800) else 'ambiguous'
    elif g_t and g_o:
        verdict = 'replace' if (d_t <= 500 and d_o - d_t >= 100) else ('keep' if d_o <= d_t else 'ambiguous')
    elif g_o and not g_t:
        verdict = 'keep'
    else:
        verdict = 'ambiguous'
    out.append({**r, 'ours_found': bool(g_o), 'theirs_found': bool(g_t), 'ours_m': d_o, 'theirs_m': d_t, 'verdict': verdict})
    if verdict == 'replace':
        ops_by.setdefault(r['entity_id'], []).append(r)
with open(OUT, 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=['verdict', 'entity_id', 'field', 'ours', 'theirs', 'ours_found', 'theirs_found', 'ours_m', 'theirs_m', 'dataset_id', 'record_key'],
                       delimiter='\t', extrasaction='ignore')
    w.writeheader()
    w.writerows(sorted(out, key=lambda x: (x['verdict'], x['entity_id'], x['field'])))
from collections import Counter
print('판정', dict(Counter((x['field'], x['verdict']) for x in out)))
ops = []
for ls_id, items in sorted(ops_by.items()):
    cur = get('line_station', ls_id)
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur['sources']]
    data = {}
    for it in items:
        if cur.get(it['field']) != it['ours']:
            continue
        data[it['field']] = it['theirs']
        srcs = [s for s in srcs if s['field'] != it['field']]
        if it['source_id']:
            srcs.append({'source_id': it['source_id'], 'field': it['field'], 'locator': it['record_key'],
                         'note': f"외부 기준 자료 대조 — 옛 값 {it['ours']} 는 VWorld 지오코더로 찾지 못하거나 정거장에서 더 멀었다"})
    if data:
        ops.append({'op': 'update', 'entity_type': 'line_station', 'id': ls_id, 'data': {**data, 'sources': srcs}})
print('교체 정거장', len(ops))
submit('정거장 주소 교체 — 외부 기준 자료 대조(VWorld 지오코더 근거)',
       'EXT-7(2026-12-03): 우리 주소가 지오코더로 찾아지지 않거나 정거장 좌표에서 더 먼 것만, 우선순위 자료의 주소로 바꾼다. 판정 보고서는 docs/review.', ops, APPLY)
