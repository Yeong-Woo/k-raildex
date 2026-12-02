"""도감 주소의 옛 행정구역 이름·오타 정정 — 2026-12-03 (review-261202 R-10).

- 인천 "남구" → "미추홀구"(2018-07-01 구 이름 변경). 나머지 주소는 그대로.
- "강원도 춘춘시" → "강원도 춘천시"(오타).
대상은 DB 에서 찾는다. 사용: python3 address_fix_2026_12_03.py [--apply]
"""
import re
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import submit

out = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-AtF', '\t', '-c',
                      "select id, coalesce(address_road,''), coalesce(address_jibun,'') from line_station where deleted_at is null "
                      "and (coalesce(address_road,'')||' '||coalesce(address_jibun,'')) ~ '(인천(시|광역시)? ?남구|춘춘시)' order by 1"],
                     capture_output=True, text=True, check=True).stdout
fix = lambda a: re.sub(r'(인천(?:시|광역시)?) ?남구', r'\1 미추홀구', a).replace('춘춘시', '춘천시')
ops = []
for l in out.splitlines():
    i, road, jibun = l.split('\t')
    data = {k: fix(v) for k, v in (('address_road', road), ('address_jibun', jibun)) if v and fix(v) != v}
    for k, v in data.items():
        print(i, k, '→', v)
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': i, 'data': data})
submit('도감 주소의 옛 행정구역 이름(인천 남구 → 미추홀구)·오타(춘춘시) 정정',
       '2026-12-03 사용자 결정(review-261202 R-10): 인천 남구는 2018-07-01 미추홀구로 이름이 바뀌었다. 춘춘시는 춘천시의 오타. 나머지 주소 부분은 그대로.',
       ops, '--apply' in sys.argv)
