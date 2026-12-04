"""역간거리 차이 보고서 — 2026-12-04(todo-261204 2절 결정: 자료끼리 동등, 원인별 분류, 설명되지 않는 것은 자료 대조 화면).

입력: ext.v_distance_points(역간거리 자료의 점 — 묶음마다 자료 순서·도감 정거장·도감 km).
- 앞 역부터 자료(basis prev — 국가철도공단 역간거리 3종): 이웃한 두 점의 구간 거리(자료 값)와 도감 km 의 차를 견준다.
  같으면 끝. 다르면 한 칸 밀어(값이 "이 역에서 다음 역까지"인 자료) 다시 견준다.
  원인: 같은 철도 노선이 아님(노선이 바뀌는 지점·순환선 이음매) · 도감 km 없음 · 방향(다음 역까지) · 원인 미상.
- 기준역부터 자료(basis origin — 한국철도공사 철도운행거리 4종): 0.05km 넘게 다른 점 가운데, 같은 기준인 묶음에서 혼자 벗어난 점(자료 대조 화면 kind km 와 같은 규칙)과
  묶음 기준이 다른 것(기준역·경로가 도감 철도 노선과 다름)을 나눈다.
출력: docs/review/distance-diff-2026-12-04.md
사용: python3 distance_diff_report_2026_12_04.py
"""
import json
import subprocess
from collections import defaultdict

TOL = 0.15  # 자료는 0.1km 단위 — 반올림 둘이 겹쳐도 0.1 안
SQL = """select json_agg(x order by dataset_id, grp, ord) from (
  select p.dataset_id, p.grp, p.ord, p.to_name, p.cum_km::float8 cum, p.line_id, l.name_ko line_name, p.line_station_id, p.our_km::float8 our,
         r.km::float8 km, r.basis, r.from_name
    from ext.v_distance_points p
    join ext.distance_record r on r.dataset_id = p.dataset_id and r.record_key = p.record_key
    left join line l on l.id = p.line_id) x"""
rows = json.loads(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', SQL],
                                 capture_output=True, text=True, check=True).stdout or 'null') or []
NAMES = json.loads(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c',
                                   "select json_object_agg(id, name_ko) from ext.dataset"], capture_output=True, text=True, check=True).stdout)
groups = defaultdict(list)
for r in rows:
    groups[(r['dataset_id'], r['grp'])].append(r)

out = defaultdict(list)  # 원인 → 줄
counts = defaultdict(int)
for (ds, grp), pts in groups.items():
    if pts[0]['basis'] != 'prev':
        continue
    # 구간 i = (점 i-1, 점 i). 값 해석 A = 행 i 의 값(앞 역부터), B = 행 i-1 의 값(이 역에서 다음 역까지). 묶음마다 더 많이 맞는 쪽
    segs = []
    for i in range(1, len(pts)):
        a, b = pts[i - 1], pts[i]
        ours = None
        if a['line_station_id'] and b['line_station_id'] and a['our'] is not None and b['our'] is not None:
            ours = round(abs(b['our'] - a['our']), 2)
        segs.append((a, b, ours, b['km'], a['km']))
    ok_a = sum(1 for *_, o, va, vb in segs if o is not None and va is not None and abs(o - va) <= TOL)
    ok_b = sum(1 for *_, o, va, vb in segs if o is not None and vb is not None and abs(o - vb) <= TOL)
    use_b = ok_b > ok_a
    if use_b:
        counts['묶음 해석: 이 역에서 다음 역까지'] += 1
    for a, b, ours, va, vb in segs:
        data = vb if use_b else va
        seg = f"{a['to_name']}–{b['to_name']}"
        if not a['line_station_id'] or not b['line_station_id']:
            counts['대응 없음'] += 1
            continue
        if ours is None:
            counts['도감 km 없음'] += 1
            out['도감 km 없음'].append((NAMES.get(ds, ds), grp, seg, data, None, b['line_name']))
            continue
        if data is not None and abs(ours - data) <= TOL:
            counts['같음'] += 1
            continue
        other_v = va if use_b else vb
        if other_v is not None and abs(ours - other_v) <= TOL:
            counts['같음(반대 해석)'] += 1
            continue
        if data is None or ours > 5 * max(data, 0.5):
            cause = '같은 철도 노선의 이웃이 아님(순환선 이음매·지선 분기·노선 바뀜)'
        else:
            cause = '원인 미상'
        counts[cause] += 1
        out[cause].append((NAMES.get(ds, ds), grp, seg, data, ours, b['line_name']))

# 기준역부터(운행거리 누적표)
ORIGIN = """select json_agg(x) from (
  with g as (select dataset_id, grp, count(*) filter (where our_km is not null) n,
                    count(*) filter (where our_km is not null and abs(diff - offset_km) <= 0.2) ok from ext.v_distance_compare group by 1, 2)
  select d.dataset_id, d.grp, d.to_name, d.our_km::float8 our, round((d.cum_km + d.offset_km)::numeric, 1)::float8 cand, g.n, g.ok,
         l.name_ko line_name, (g.n >= 5 and g.ok >= 0.8 * g.n) consistent
    from ext.v_distance_compare d join g using (dataset_id, grp) left join line l on l.id = d.line_id
   where d.our_km is not null and abs(d.diff - d.offset_km) > 0.2
     and exists (select 1 from ext.distance_record r where r.dataset_id = d.dataset_id and r.basis = 'origin')) x"""
orig = json.loads(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', ORIGIN],
                                 capture_output=True, text=True, check=True).stdout or 'null') or []
lone = [o for o in orig if o['consistent']]
other = defaultdict(int)
for o in orig:
    if not o['consistent']:
        other[(NAMES.get(o['dataset_id'], o['dataset_id']), o['grp'].split('|')[0])] += 1

md = ['# 역간거리·운행거리 자료와 도감 거리(km) 대조 — 2026-12-04', '',
      '`docs/todo-list/todo-261204.md` 2절 결정: 자료끼리 동등(어느 자료도 우선하지 않음), 원인별로 나누고, 원인으로 설명되지 않는 것은 관리 앱 **자료 대조** 화면(거리 탭)으로.',
      '12-03 보고서(`distance-diff-2026-12-03.md`)는 외부 기준 자료(ext) 적재 전의 대조라, ext 의 역간거리 기록(`ext.distance_record`·`v_distance_points`)으로 다시 셌다.',
      '스크립트 `tools/xlsx-reconcile/examples/distance_diff_report_2026_12_04.py`.', '',
      '## 1. 국가철도공단 역간거리(앞 역부터) — 이웃한 두 역의 구간', '',
      '| 결과 | 구간 수 |', '| --- | ---: |']
md += [f'| {k} | {v} |' for k, v in sorted(counts.items(), key=lambda x: -x[1])]
md += ['', f'- 같음: 자료 값과 도감 km 의 차가 {TOL}km 안(자료는 0.1km 단위).',
       '- 값의 방향은 자료마다(선마다) 다르다 — 묶음마다 "앞 역부터"·"이 역에서 다음 역까지" 가운데 더 많이 맞는 해석을 골랐다("묶음 해석" 줄 = 뒤의 해석을 고른 묶음 수). 고른 해석으로는 안 맞고 반대 해석으로 맞는 구간은 "같음(반대 해석)".',
       '- 대응 없음: 자료의 역을 도감 정거장으로 찾지 못한 점(이름 다름·도감에 없음) — 대조 밖.', '']
esc = lambda t: t.replace('|', ' · ')
NOTE = {
    '원인 미상': ['구간 길이의 차이라 양 끝 가운데 어느 정거장 km 가 틀렸는지 자료만으로 정할 수 없다 — 자료 대조 화면(칸 하나에 값 하나)에 올리지 않고 여기서 확인한다.',
               '구로–가산디지털단지는 1호선(경부선) 묶음이 구로에서 경인선과 갈리는 곳이라 자료의 "앞 역"이 다를 수 있다.', ''],
    '같은 철도 노선의 이웃이 아님(순환선 이음매·지선 분기·노선 바뀜)': [
        '2호선 시청–충정로 = 순환선의 시점(시청 0km)과 끝(충정로 47.7km)의 이음매, 성수·신도림 = 성수지선·신정지선 분기, '
        '5호선 하남시청–방화·강동–둔촌동 = 본선 끝에서 마천지선으로 넘어가는 자료 순서 — 원인으로 닫는다.', ''],
}
for cause in ('원인 미상', '같은 철도 노선의 이웃이 아님(순환선 이음매·지선 분기·노선 바뀜)', '도감 km 없음'):
    items = out.get(cause, [])
    if not items:
        continue
    md += [f'### {cause} ({len(items)})', '', '| 자료 | 묶음 | 구간 | 자료 km | 도감 차 km | 도감 철도 노선 |', '| --- | --- | --- | ---: | ---: | --- |']
    md += [f'| {d} | {esc(g)} | {s} | {k} | {"" if o is None else o} | {l or ""} |' for d, g, s, k, o, l in items]
    md.append('')
    md += NOTE.get(cause, [])
md += ['## 2. 한국철도공사 철도운행거리(기준역부터 누적) — 0.2km 넘게 벗어난 점', '',
       f'### 같은 기준인 묶음에서 혼자 벗어난 점 ({len(lone)}) — 자료 대조 화면 거리 탭', '',
       '묶음 = 자료의 (선명, 기준역). 우리 km 가 있는 점이 5개 이상이고 80% 이상이 0.2km 안에 드는 묶음에서 혼자 벗어난 점. 후보 = 자료 누적 + 묶음 차이(중앙값).', '',
       '| 자료 | 묶음 | 역 | 도감 km | 자료 기준 km | 도감 철도 노선 |', '| --- | --- | --- | ---: | ---: | --- |']
md += [f"| {NAMES.get(o['dataset_id'], o['dataset_id'])} | {esc(o['grp'])} | {o['to_name']} | {o['our']} | {o['cand']} | {o['line_name'] or ''} |"
       for o in sorted(lone, key=lambda o: (o['dataset_id'], o['grp'], o['to_name']))]
md += ['', '- 호남고속선 묶음의 익산·정읍·나주·노안은 고속선 운행거리를 **호남선(일반선) 정거장** km 와 견준 것 — 대응 단계에서 철도 노선을 잘못 고른 것으로 보인다(도감 유지).',
       '', '### 묶음 기준이 도감 철도 노선과 다른 것(기준역·경로가 다름 — 대조 밖)', '',
       '| 자료 | 선명 | 점 수 |', '| --- | --- | ---: |']
md += [f'| {d} | {g} | {n} |' for (d, g), n in sorted(other.items())]
md += ['', '운행거리 누적표는 열차가 다니는 경로를 따라 기준역부터 잰 값이라, 경로가 도감 철도 노선과 다른 묶음(고속선 ↔ 일반선 연결 등)은 견줄 수 없다.', '']
open('docs/review/distance-diff-2026-12-04.md', 'w', encoding='utf-8').write('\n'.join(md))
print(dict(counts), '기준역부터 혼자 벗어남', len(lone), '기준 다름', sum(other.values()))
