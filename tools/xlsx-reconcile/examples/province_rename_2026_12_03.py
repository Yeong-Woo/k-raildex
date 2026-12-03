"""정거장 주소의 옛 시·도 이름을 지금 이름으로 — 2026-12-03 (QA D-8 "옛 행정구역 이름").

강원도 → 강원특별자치도(2023-06-11 「강원특별자치도 설치 등에 관한 특별법」 시행),
전라북도 → 전북특별자치도(2024-01-18 「전북특별자치도 설치 등에 관한 특별법」 시행). 시·도 이름만 바뀌고 그 아래 주소는 같다.
주소 맨 앞의 시·도 이름만 바꾼다(자료 원문은 옛 이름 — 출처는 그대로 둔다). 읽기는 DB, 쓰기는 관리 API.
사용: python3 province_rename_2026_12_03.py [--apply]
"""
import re
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
RULES = [(re.compile(r'^강원도 '), '강원특별자치도 '), (re.compile(r'^전라북도 '), '전북특별자치도 ')]
SQL = "select id from line_station where deleted_at is null and (address_road ~ '^(강원도|전라북도) ' or address_jibun ~ '^(강원도|전라북도) ') order by id"
ids = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', SQL],
                     capture_output=True, text=True, check=True).stdout.split()
ops = []
for i in ids:
    cur = get('line_station', i)
    data = {}
    for f in ('address_road', 'address_jibun'):
        v = cur.get(f)
        if not v:
            continue
        for pat, new in RULES:
            if pat.match(v):
                data[f] = pat.sub(new, v)
    if data:
        ops.append({'op': 'update', 'entity_type': 'line_station', 'id': i, 'data': data})
print('정거장', len(ops))
submit('정거장 주소의 시·도 이름: 강원도 → 강원특별자치도, 전라북도 → 전북특별자치도',
       'QA D-8(2026-12-03): 특별자치도 설치 특별법 시행(강원 2023-06-11, 전북 2024-01-18)으로 시·도 이름만 바뀜. 주소 맨 앞만 고친다.',
       ops, APPLY)
