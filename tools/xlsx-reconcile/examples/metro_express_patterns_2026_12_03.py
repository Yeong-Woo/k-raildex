"""광역전철·도시철도 급행 정차 패턴을 열차 시간표에서 다시 만든다 — 2026-12-03 (todo-qa-261203 B9, QA D-4·W-5, 결정 11).

QA 가 짚은 것: 9호선 급행에 마곡나루·석촌·올림픽공원이 없음, 1호선 급행 4종의 정차역이 옛 것(특급은 폐지), 경의·중앙선 급행의
정차·통과가 뒤바뀜, 수인·분당선 오이도~인천 급행 없음. KTX·일반열차(R-6·R-9)와 같은 방식으로 맞춘다.
- 대상: 현재 판(v_trip_current)에 급행(run_type express) 열차가 있는 광역전철·도시철도 운행 노선(인자로 좁힐 수 있다).
- 급행 열차를 기점·종점 쌍(방향 무시)으로 묶고, 쌍 안에서 **정차역 구성이 같은 열차끼리** 패턴 하나(2026-12-03 결정 — 합집합을 쓰지 않는다).
  이름 "기점–종점 급행", 구성이 여럿이면 정차 수를 붙인다("문산–용문 급행(38곳)").
  방향은 하행 열차의 순서(하행이 없으면 상행을 뒤집음).
- 그 운행 노선의 급행·특급(type express·limited) 패턴만 갈아 끼운다. 완행(local) 패턴은 그대로 둔다.
- 정차역 순서를 한 줄로 늘어놓을 수 없는 쌍이 있으면 그 운행 노선은 건드리지 않고 보고한다.
입력: DB 의 현재 운행. 사용: python3 metro_express_patterns_2026_12_03.py [svc-id …] [--apply] [--show]
"""
import collections
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit


def psql(sql: str) -> list[list[str]]:
    out = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-Atc', sql],
                         capture_output=True, text=True, check=True).stdout
    return [l.split('|') for l in out.splitlines() if l]


LS = {i: (st, nm, ln) for i, st, nm, ln in psql(
    "select x.id, x.station_id, coalesce(x.name_ko, s.name_ko), x.line_id from line_station x join station s on s.id=x.station_id where x.deleted_at is null")}
ARGS = [a for a in sys.argv[1:] if a.startswith('svc-')]
TRIPS = collections.defaultdict(list)   # svc → [(방향, [정거장…])]
for svc, direction, seq in psql(
        "select v.service_id, v.service_direction, string_agg(s.line_station_id, ',' order by s.seq) "
        "from v_train_trip v join v_trip_current c on c.trip_id=v.trip_id join service sv on sv.id=v.service_id "
        "join train_trip_stop s on s.trip_id=v.trip_id and s.stops and s.line_station_id is not null "
        "where v.run_type='express' and sv.kind not in ('high_speed','intercity','tourist') and sv.deleted_at is null "
        "group by v.service_id, v.trip_id, v.service_direction"):
    TRIPS[svc].append((direction, seq.split(',')))
TARGETS = ARGS or sorted(TRIPS)
stn = lambda s: list(dict.fromkeys(LS[x][0] for x in s))


def merge(seqs: list[list[str]]) -> list[str] | None:
    """역 그룹 순서 여러 줄을 한 줄로(위상 정렬). 순서가 어긋나면 None."""
    after = collections.defaultdict(set)
    first = {}
    for t in sorted(seqs, key=len, reverse=True):
        for i, x in enumerate(t):
            first.setdefault(x, (len(first), i))
            for y in t[i + 1:]:
                after[x].add(y)
    nodes = list(first)
    indeg = {x: sum(1 for y in nodes if x in after[y]) for x in nodes}
    out = []
    while nodes:
        free = [x for x in nodes if indeg[x] == 0]
        if not free:
            return None
        # 긴 열차에서 먼저 나온 역부터
        x = min(free, key=lambda q: (first[q][1], first[q][0]))
        out.append(x)
        nodes.remove(x)
        for y in after[x]:
            indeg[y] -= 1
    return out


ops, skipped = [], []
for svc in TARGETS:
    trips = TRIPS.get(svc, [])
    if not trips:
        print(f'{svc}: 현재 판에 급행 열차 없음 — 건드리지 않음')
        continue
    groups = collections.defaultdict(list)
    for direction, s in trips:
        sts = stn(s)
        if len(sts) < 2 or sts[0] == sts[-1]:
            continue
        groups[frozenset((sts[0], sts[-1]))].append((direction, s))
    pats, bad = [], []
    for _key, g in sorted(groups.items(), key=lambda kv: -len(kv[1])):
        down = [s for d, s in g if d == 'down']
        up = [s[::-1] for d, s in g if d == 'up']
        other = [s for d, s in g if d not in ('down', 'up')]
        if not down and not up:   # 방향을 모르면 가장 많은 쪽을 앞으로
            head = collections.Counter(stn(s)[0] for s in other).most_common(1)[0][0]
            seqs = [s if stn(s)[0] == head else s[::-1] for s in other]
        else:
            ref = (down or up)[0]
            seqs = down + up + [s if stn(s)[0] == stn(ref)[0] else s[::-1] for s in other]
        # 2026-12-03 결정: 쌍 안에서 정차역 구성이 같은 열차끼리 패턴을 나눈다(합집합은 어느 열차와도 다른 모양이 됐다)
        variants = collections.defaultdict(list)
        for s in seqs:
            variants[frozenset(stn(s))].append(s)
        a, b = LS[seqs[0][0]][1], LS[seqs[0][-1]][1]
        made = []
        for _vk, vs in sorted(variants.items(), key=lambda kv: (-len(kv[1]), -len(kv[0]))):
            order = merge([stn(s) for s in vs])
            if order is None:
                bad.append(f'{svc} {a}–{b} 급행 {len(vs)}편 (한 줄로 늘어놓을 수 없음)')
                continue
            use = collections.Counter(x for s in vs for x in s)   # 역 그룹의 대표 정거장 = 이 열차들이 가장 많이 서는 것
            rep = {}
            for x, n in use.items():
                if LS[x][0] not in rep or n > use[rep[LS[x][0]]]:
                    rep[LS[x][0]] = x
            made.append(([rep[x] for x in order], len(vs)))
        sizes = collections.Counter(len(st) for st, _ in made)
        seen_size = collections.Counter()
        for stops, n in made:
            code = f'{LS[stops[0]][0][4:]}--{LS[stops[-1]][0][4:]}-express'
            name = f'{LS[stops[0]][1]}–{LS[stops[-1]][1]} 급행'
            if len(made) > 1:   # 구성이 여럿이면 정차 수로 구분(같은 수가 또 있으면 차례 번호)
                seen_size[len(stops)] += 1
                k = f'-{seen_size[len(stops)]}' if sizes[len(stops)] > 1 else ''
                code += f'-{len(stops)}{k}'
                name += f'({len(stops)}곳{"·" + str(seen_size[len(stops)]) if k else ""})'
            pats.append({'code': code, 'name_ko': name, 'name_en': None, 'type': 'express',
                         'note': f'2026-12-03 열차 시간표에서 계산(이 구간에서 정차역이 같은 급행 열차 {n}편)',
                         'stops': stops, '_n': n})
    if bad:
        skipped += bad
        print(f'{svc}: 건드리지 않음(만들지 못한 묶음 {len(bad)})')
        continue
    sv = get('service', svc)
    old = sv.get('stop_patterns', [])
    keep = [p for p in old if p['type'] == 'local']
    gone = [p for p in old if p['type'] != 'local']
    assert len({p['code'] for p in keep + pats}) == len(keep + pats), svc
    print(f'{svc}: 급행·특급 패턴 {len(gone)} → {len(pats)} (완행 {len(keep)}개는 그대로)')
    old_sets = {p['name_ko']: [LS[x][1] for x in p['stops']] for p in gone}
    for p in pats:
        names = [LS[x][1] for x in p['stops']]
        print(f'    {p["name_ko"]} — {p["_n"]}편, {len(names)}곳')
        if '--show' in sys.argv:
            print('       ', '·'.join(names))
    for nm, names in old_sets.items():
        print(f'    (옛) {nm} {len(names)}곳')
    new_pats = keep + [{k: v for k, v in p.items() if k != '_n'} for p in pats]
    lines = list(sv.get('lines', []))
    missing = [ln for ln in dict.fromkeys(LS[x][2] for p in pats for x in p['stops']) if ln not in lines]
    data = {'stop_patterns': new_pats}
    if missing:
        data['lines'] = lines + missing
        print(f'   소속 노선 추가: {", ".join(missing)}')
    ops.append({'op': 'update', 'entity_type': 'service', 'id': svc, 'data': data})
for x in skipped:
    print('만들지 않음:', x)
submit('광역전철·도시철도 급행 정차 패턴을 열차 시간표에서 다시 만듦',
       '2026-12-03 품질 검증 D-4·W-5(사용자 결정): 현재 판의 급행 열차를 기점·종점 쌍 + 정차역 구성별로. '
       '완행 패턴은 그대로. 근거 = 현재 판(코레일 광역전철 2026-08-22~09-01 개정, 서울교통공사 2026-09-14)의 열차 운행.',
       ops, '--apply' in sys.argv)
