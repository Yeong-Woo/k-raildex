"""열차 시간표에서 만든 정차 패턴을 "기점·종점 쌍 + 경유"별로 다시 만든다 — 2026-12-03 (review-261202 R-6·R-9).

대상: 인자로 준 운행 노선, 없으면 정차 패턴이 모두 열차 시간표에서 계산된 것(메모 "열차 시간표에서 계산")인 고속·일반열차 운행 노선.
- 기점·종점 쌍(방향 무시)마다 그 쌍을 다니는 열차들의 정차역 합집합을 달리는 순서대로.
- 같은 쌍이라도 길이 갈리면(광명↔수원, 공주↔서대전, 울산↔밀양 같은 나란한 두 길) 패턴을 나누고 이름에 "(○○ 경유)"를 붙인다.
- 수도권 쪽 끝(서울·용산·행신·수서·청량리)을 앞에 둔다.
- 앞뒤·함께 섬 통계: 고속열차는 대상 운행 노선을 모아서 센다(한 운행 노선만 보면 김천구미↔서대구처럼 우연히 함께 선 적 없는 쌍을 갈림길로 잘못 본다).
  일반열차는 운행 노선별로 센다(망이 수도권에서 뻗는 나무 꼴이 아니라 모으면 방향이 서로 어긋난다).
- 옛 패턴의 기점·종점 쌍을 다니는 열차가 이제 없으면 그 패턴은 지운다(2026-12-03 일반열차 판 정정 뒤: 대구선 포항–경주, 서해선 홍성–합덕, 호남선 극락강–목포 → 광주–목포).
- 기점과 종점이 같은 열차는 빼고 보고한다. 한 줄로 늘어놓을 수 없는 묶음이 하나라도 있는 운행 노선은 건드리지 않는다.
- 정차역의 철도 노선이 운행 노선의 소속 노선에 없으면 그 노선을 소속 노선에 더한다(V-H05).
입력: DB 의 현재 운행(v_trip_current). 사용: python3 stop_patterns_by_pair_2026_12_03.py [svc-id …] [--apply] [--show]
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
SEQ = {i: int(q) for i, q in psql("select id, seq from line_station where deleted_at is null")}
TARGETS = [a for a in sys.argv[1:] if a.startswith('svc-')] or [r[0] for r in psql(
    "select s.id from service s where s.deleted_at is null and s.kind in ('high_speed','intercity') "
    "and exists (select 1 from stop_pattern p where p.service_id=s.id) "
    "and not exists (select 1 from stop_pattern p where p.service_id=s.id and coalesce(p.note,'') not like '%열차 시간표에서 계산%') order by 1")]
TRIPS = collections.defaultdict(list)
for svc, _tid, seq in psql(
        "select t.service_id, t.id, string_agg(s.line_station_id, ',' order by s.seq) from v_trip_current c "
        "join train_trip t on t.id=c.trip_id join train_trip_stop s on s.trip_id=t.id and s.stops and s.line_station_id is not null "
        "where t.service_id is not null group by 1,2"):
    TRIPS[svc].append(seq.split(','))
CAPITAL = {r[0] for r in psql("select id from station where id in ('stn-seoul','stn-yongsan-seoul','stn-haengsin','stn-suseo','stn-cheongnyangni')")}
stn = lambda s: list(dict.fromkeys(LS[x][0] for x in s))


KIND = {i: k for i, k in psql("select id, kind from service where deleted_at is null")}
skipped = []
before, seen, cnt, best = collections.Counter(), collections.Counter(), collections.Counter(), {}
ORIENTED = collections.defaultdict(list)
# 1) 방향 맞추기(같은 종류의 운행 노선을 모아서): 수도권 끝이 있으면 그쪽을 앞에, 없으면 긴 열차부터 이미 센 앞뒤 관계와 더 맞는 쪽으로
SCOPE = {t: KIND[t] if KIND[t] == 'high_speed' else t for t in TARGETS}  # 통계를 모으는 단위
for kind in sorted(set(SCOPE.values())):
    pool = [(svc, s) for svc in TARGETS if SCOPE[svc] == kind for s in TRIPS.get(svc, [])]
    for svc, s in sorted(pool, key=lambda q: (-len(q[1]), q[1])):
        sts = stn(s)
        if sts[0] == LS[s[-1]][0] or len(sts) < 2:
            skipped.append(f'{svc} {LS[s[0]][1]}–{LS[s[-1]][1]} (기점과 종점이 같음)')
            continue
        a_cap, b_cap = sts[0] in CAPITAL, sts[-1] in CAPITAL
        if a_cap != b_cap:
            rev = b_cap
        else:
            fwd = sum(before[(kind, sts[i], sts[j])] for i in range(len(sts)) for j in range(i + 1, len(sts)))
            bwd = sum(before[(kind, sts[j], sts[i])] for i in range(len(sts)) for j in range(i + 1, len(sts)))
            rev = bwd > fwd or (bwd == fwd and sts[0] > sts[-1])
        if rev:
            s, sts = s[::-1], sts[::-1]
        ORIENTED[svc].append(s)
        seen.update((kind, x) for x in sts)
        cnt.update((kind, x) for x in s)
        for i in range(len(sts)):
            for j in range(i + 1, len(sts)):
                before[(kind, sts[i], sts[j])] += 1
for (k, x), n in cnt.items():  # 역 그룹마다 그 단위에서 가장 많이 서는 정거장
    if (k, LS[x][0]) not in best or n > cnt[(k, best[(k, LS[x][0])])]:
        best[(k, LS[x][0])] = x


def patterns_of(svc: str, trips: list[list[str]], bad: list[str]) -> list[dict]:
    kind = SCOPE[svc]
    B = lambda x, y: before[(kind, x, y)]
    S = lambda x: seen[(kind, x)]
    ALL = [x for (k, x) in seen if k == kind]
    own = collections.Counter(x for t in trips for x in t)  # 대표 정거장은 이 운행 노선의 열차가 가장 많이 서는 것
    top = {}
    for x, n in own.items():
        if LS[x][0] not in top or n > own[top[LS[x][0]]]:
            top[LS[x][0]] = x
    best_ = lambda x: top.get(x) or best[(kind, x)]
    together = lambda x, y: x == y or B(x, y) or B(y, x)
    lt = lambda x, y: B(x, y) > B(y, x)

    def apart(x, y):
        """길이 갈리는 역 쌍인가: 한 열차에 함께 선 적이 없고, 철도 노선이 다르고, 둘 사이에 두 역 모두와 함께 서는 역이 없다."""
        if together(x, y) or LS[best_(x)][2] == LS[best_(y)][2]:
            return False
        return not any((lt(x, z) and lt(z, y)) or (lt(y, z) and lt(z, x)) for z in ALL if z != x and z != y)

    def order_of(seqs):
        # 이 묶음 열차들의 앞뒤 관계를 먼저 따르고(가지 선: 광주–극락강–광주송정 은 용산–광주 열차와 방향이 반대), 모르는 쌍만 전체 통계로
        own_b = collections.Counter()
        for t in map(stn, seqs):
            for i in range(len(t)):
                for j in range(i + 1, len(t)):
                    own_b[(t[i], t[j])] += 1
        W = lambda x, y: own_b[(x, y)] * 100000 + B(x, y)
        order = []
        for st in sorted({x for s in seqs for x in stn(s)}, key=lambda x: (-S(x), x)):
            cost = [sum(W(st, y) for y in order[:k]) + sum(W(y, st) for y in order[k:]) for k in range(len(order) + 1)]
            order.insert(min(range(len(cost)), key=lambda q: (cost[q], q)), st)
        # 함께 선 적이 없어 앞뒤를 모르는 이웃 쌍은, 같은 철도 노선이면 그 노선의 정거장 순서로(방향은 앞뒤를 아는 쌍에서)
        sign = collections.Counter()
        for i in range(len(order)):
            for j in range(i + 1, len(order)):
                x, y = best_(order[i]), best_(order[j])
                if LS[x][2] == LS[y][2] and (B(order[i], order[j]) or B(order[j], order[i])):
                    sign[LS[x][2]] += 1 if SEQ[y] > SEQ[x] else -1
        for _ in range(len(order)):
            swapped = False
            for k in range(len(order) - 1):
                x, y = best_(order[k]), best_(order[k + 1])
                if LS[x][2] != LS[y][2] or B(order[k], order[k + 1]) or B(order[k + 1], order[k]) or not sign[LS[x][2]]:
                    continue
                if (SEQ[y] - SEQ[x]) * sign[LS[x][2]] < 0:
                    order[k], order[k + 1] = order[k + 1], order[k]
                    swapped = True
            if not swapped:
                break
        mono = all(all(order.index(p) < order.index(q) for p, q in zip(t, t[1:])) for t in map(stn, seqs))
        return [best_(st) for st in order], mono

    groups = collections.defaultdict(list)
    for s in trips:
        groups[(LS[s[0]][0], LS[s[-1]][0])].append(s)
    pats = []
    for _key, g in sorted(groups.items(), key=lambda kv: (-len(kv[1]), kv[0])):
        clusters = []
        for s in sorted(g, key=len, reverse=True):
            for c in clusters:
                if not any(apart(x, y) for x in stn(s) for t in c for y in stn(t)):
                    c.append(s)
                    break
            else:
                clusters.append([s])
        sets = [set(x for s in c for x in stn(s)) for c in clusters]
        for i, c in sorted(enumerate(clusters), key=lambda ic: -len(ic[1])):
            o, mono = order_of(c)
            if not mono or len(o) < 2:
                bad.append(f'{svc} {LS[c[0][0]][1]}–{LS[c[0][-1]][1]} 열차 {len(c)} (한 줄로 늘어놓을 수 없음)')
                continue
            code, name = f'{LS[o[0]][0][4:]}--{LS[o[-1]][0][4:]}', f'{LS[o[0]][1]}–{LS[o[-1]][1]}'
            if len(clusters) > 1:
                vias = []
                for j, other in enumerate(sets):
                    if j == i:
                        continue
                    mine = [x for x in o if any(apart(LS[x][0], y) for y in other)]
                    if mine:
                        v = max(mine, key=lambda x: S(LS[x][0]))
                        if v not in vias:
                            vias.append(v)
                vias.sort(key=o.index)
                if vias:
                    code += '--via-' + '-'.join(LS[v][0][4:] for v in vias)
                    name += '(' + '·'.join(LS[v][1] for v in vias) + ' 경유)'
            pats.append({'code': code, 'name_ko': name, 'type': 'limited',
                         'note': f'2026-12-03 열차 시간표에서 계산(이 구간 열차 {len(c)}편의 정차역 합집합)', 'stops': o})
    assert len({p['code'] for p in pats}) == len(pats), [p['code'] for p in pats]
    return pats


ops = []
for svc in TARGETS:
    if not ORIENTED.get(svc):
        continue
    bad = []
    pats = patterns_of(svc, ORIENTED[svc], bad)
    skipped += bad
    if not pats or bad:
        if bad:
            print(f'{svc}: 건드리지 않음(만들지 못한 묶음 {len(bad)})')
        continue
    sv = get('service', svc)
    old = sv.get('stop_patterns', [])
    # 수도권 끝이 없는 쌍은 옛 패턴의 방향을 따른다(괜히 뒤집지 않는다)
    old_dir = {(LS[p['stops'][0]][0], LS[p['stops'][-1]][0]) for p in old if p.get('stops')}
    for p in pats:
        a_, b_ = LS[p['stops'][0]][0], LS[p['stops'][-1]][0]
        if a_ not in CAPITAL and b_ not in CAPITAL and (b_, a_) in old_dir and (a_, b_) not in old_dir:
            p['stops'] = p['stops'][::-1]
            head, _, via = p['code'].partition('--via-')
            p['code'] = '--'.join(head.split('--')[::-1]) + (('--via-' + via) if via else '')
            nm, par, rest = p['name_ko'].partition('(')
            p['name_ko'] = '–'.join(nm.split('–')[::-1]) + par + rest
    ends = lambda ps: {frozenset((LS[p['stops'][0]][0], LS[p['stops'][-1]][0])) for p in ps}
    gone = [p['name_ko'] for p in old if frozenset((LS[p['stops'][0]][0], LS[p['stops'][-1]][0])) not in ends(pats)]
    if gone:
        print(f'   이제 다니는 열차가 없는 옛 패턴(지움): {", ".join(gone)}')
    key = lambda ps: sorted((p['code'], p['name_ko'], tuple(p['stops'])) for p in ps)
    if key(old) == key(pats):
        print(f'{svc}: 변화 없음({len(pats)})')
        continue
    print(f'{svc}: {len(old)} → {len(pats)}')
    o_ = {tuple(LS[x][0] for x in p['stops']): p['name_ko'] for p in old}
    for p in pats:
        k_ = tuple(LS[x][0] for x in p['stops'])
        was = o_.get(k_) or o_.get(k_[::-1])
        if was is None:
            print('    새 순서·구성:', p['name_ko'])
        elif was != p['name_ko']:
            print(f'    이름만: {was} → {p["name_ko"]}' + ('' if k_ in o_ else ' (방향 뒤집음)'))
    n_ = {tuple(LS[x][0] for x in p['stops']) for p in pats}
    for k_, nm in o_.items():
        if k_ not in n_ and k_[::-1] not in n_:
            print('    옛 것 사라짐:', nm, '·'.join(LS['ls-x'][1] if False else x[4:] for x in k_)[:150])
    if '--show' in sys.argv:
        for p in pats:
            print('   ', p['name_ko'], '·'.join(LS[x][1] for x in p['stops']))
    lines = list(sv.get('lines', []))
    missing = [ln for ln in dict.fromkeys(LS[x][2] for p_ in pats for x in p_['stops']) if ln not in lines]
    data = {'stop_patterns': pats}
    if missing:
        data['lines'] = lines + missing
        print(f'   소속 노선 추가: {", ".join(missing)}')
    ops.append({'op': 'update', 'entity_type': 'service', 'id': svc, 'data': data})
print('만들지 않은 것:', len(skipped))
for x, n in collections.Counter(skipped).items():
    print('  ', x, f'×{n}' if n > 1 else '')
submit('열차 시간표에서 만든 정차 패턴을 기점·종점 쌍 + 경유별로 다시 만듦',
       '2026-12-03 사용자 결정(review-261202 R-6·R-9): 같은 쌍이라도 길이 갈리면 패턴을 나누고 수도권 쪽 끝을 앞에 둔다. '
       '근거 = 현재 판(KTX·일반열차 2026-11-01 개정, ITX-청춘 2026-09-01)의 열차 운행.',
       ops, '--apply' in sys.argv)
