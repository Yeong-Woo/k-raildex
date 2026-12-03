"""외부 기준 자료 대조 보고서 — 2026-12-03(todo-ext-261203: Q167 목록·Q169 판정·Q170 남은 것·레일포털이 아닌 자료의 차이).
사용: python3 ext_report_2026_12_03.py <출력.md>
"""
import json
import subprocess
import sys

OUT = sys.argv[1]


def q(sql):
    out = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c',
                          f'select coalesce(json_agg(x), \'[]\') from ({sql}) x'], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def table(head, rows):
    out = ['| ' + ' | '.join(head) + ' |', '|' + ' --- |' * len(head)]
    for r in rows:
        out.append('| ' + ' | '.join('' if v is None else str(v).replace('|', '\\|') for v in r) + ' |')
    return out


L = ['# 외부 기준 자료 대조 — 남은 것(2026-12-03)', '',
     '`ext` 스키마 대조 결과 가운데 고치지 않고 남긴 것. 만든 도구: `tools/xlsx-reconcile/examples/ext_report_2026_12_03.py`(다시 만들 수 있음).', '']

# 1. 영어 이름(Q167 — 사용자가 직접)
rows = q("""select c.dataset_id, c.entity_type, c.entity_id, c.ours, c.theirs, c.record_key from ext.v_station_compare c
             where c.field = 'name_en' and c.status = 'differs' order by c.entity_id, c.dataset_id""")
L += ['## 1. 영어 이름이 다른 것(Q167 — 사용자가 하나씩 확인)', '', f'{len(rows)}칸.', '']
L += table(['자료', '개체', 'id', '우리', '자료 값', '레코드'], [[r['dataset_id'], r['entity_type'], f"`{r['entity_id']}`", r['ours'], r['theirs'], r['record_key']] for r in rows])

# 2. 역간거리(Q169)
g = q("""select dataset_id, grp, (select name_ko from public.line where id = line_id) line, n_points, n_ours,
                round(offset_km::numeric, 2) off, round(spread_km::numeric, 2) spread, same_basis
           from ext.v_distance_groups order by dataset_id, grp""")
blank = q("""select l.name_ko line, count(*) n from public.line_station ls join public.line l on l.id = ls.line_id
              where ls.deleted_at is null and ls.status = 'operating' and ls.km is null group by 1 order by 2 desc, 1""")
L += ['', '## 2. 역간거리 대조(Q169)', '',
      '판정: 우리 km 가 있는 점이 5개 이상이고 (우리 km − 누적)이 중앙값에서 0.2 km 넘게 벗어나지 않으면 "기준 같음"(`ext.v_distance_groups`).',
      f"기준 같음 {sum(1 for x in g if x['same_basis'])}묶음 / 전체 {len(g)}묶음. **채울 칸 0** — 기준이 같은 묶음의 정거장은 우리 km 가 이미 모두 있다.",
      '운영 중인데 km 가 빈 정거장(' + str(sum(x['n'] for x in blank)) + '곳)은 받은 역간거리 자료에 없는 노선이다: '
      + ', '.join(f"{x['line']} {x['n']}" for x in blank) + '.', '',
      '앞 역부터(prev) 자료는 운행 노선 단위(1호선(경부선)·경의중앙·수인분당 등)라 철도 노선 km 와 묶음이 맞지 않아 대부분 "기준 다름"이다.', '']
L += table(['자료', '묶음', '철도 노선', '점', '우리 km 있음', '차이 중앙값', '벗어남 최대', '기준 같음'],
           [[x['dataset_id'], x['grp'], x['line'], x['n_points'], x['n_ours'], x['off'], x['spread'], '예' if x['same_basis'] else ''] for x in g])

# 3. 대응 못 한 것(Q170)
iss = q("""select i.dataset_id, i.reason, count(*) n, string_agg(i.record_key, ', ' order by i.record_key) filter (where true) keys
             from ext.match_issue i group by 1, 2 order by 3 desc""")
L += ['', '## 3. 대응 못 한 외부 기록(Q170 — 규칙 고친 뒤 남은 것)', '',
      '이유: ambiguous = 이름이 같은 역 그룹이 여럿(운영기관·지역으로도 못 좁힘), no_candidate = 후보 없음(화물역·폐지역·우리에게 없는 역),',
      'not_matched_upstream = 거쳐 가는 레일포털 기록이 우리 정거장에 대응되지 않음.', '']
L += table(['자료', '이유', '건수', '레코드(앞 30개)'], [[x['dataset_id'], x['reason'], x['n'], ', '.join(x['keys'].split(', ')[:30])] for x in iss])

# 4. 레일포털이 아닌 자료와의 좌표·주소 차이
d = q("""select c.dataset_id, c.field, count(*) n, count(*) filter (where c.field = 'geom' and c.distance_m > 300) far
           from ext.v_station_compare c
          where c.dataset_id <> 'kric-station-info' and c.field in ('geom', 'address_road', 'address_jibun') and c.status = 'differs'
          group by 1, 2 order by 1, 2""")
far = q("""select c.dataset_id, c.entity_id, c.record_key, round(c.distance_m) d from ext.v_station_compare c
            where c.dataset_id <> 'kric-station-info' and c.field = 'geom' and c.status = 'differs' and c.distance_m > 300 order by 4 desc""")
L += ['', '## 4. 레일포털이 아닌 자료와의 좌표·주소 차이', '',
      '우선순위(EXT-6)가 레일포털보다 낮은 자료라 바꾸지 않았다. 주소는 대부분 표기 차이(건물번호 뒤 덧붙임·옛 지번), 좌표는 코레일 역 위치 정보(소수 5자리 이상만, Q163)의 행 밀림(경북선)·역사 중심과 승강장 차이.', '']
L += table(['자료', '칸', '다름', '300 m 넘음'], [[x['dataset_id'], x['field'], x['n'], x['far']] for x in d])
L += ['', '300 m 넘게 떨어진 좌표:', '']
L += table(['자료', '개체', '레코드', '거리(m)'], [[x['dataset_id'], f"`{x['entity_id']}`", x['record_key'], x['d']] for x in far])

open(OUT, 'w', encoding='utf-8').write('\n'.join(L) + '\n')
print('ok', OUT, len(L))
