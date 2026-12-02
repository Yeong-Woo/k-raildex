"""정차 패턴이 비어 있는 운행 노선(KTX 동해선 2개 · 일반열차 노선축 16개)을 현재 열차 시간표에서 채운다 — 2026-12-02.

- 기점·종점 쌍(방향 무시)마다 정차 패턴 하나: 그 쌍을 다니는 열차들의 정차역 합집합을 달리는 순서대로.
  (노선축 운행 노선은 가지가 여러 갈래라 한 줄 목록을 만들 수 없다)
- 쌍 안의 열차가 서로 다른 길로 다녀 한 줄로 늘어놓을 수 없으면 만들지 않고 보고만 한다(추측으로 순서를 정하지 않음).
- 이미 정차 패턴이 있는 운행 노선은 건드리지 않는다(빈 칸만 채움).
- 정차역의 철도 노선이 운행 노선의 소속 노선에 없으면 그 노선을 소속 노선에 더한다(V-H05 — 열차가 실제로 서는 노선).
입력: DB 의 현재 운행(v_trip_current) — docker exec psql 로 읽는다.
사용: python3 stop_patterns_from_trips_2026_12_02.py [--apply]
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
EMPTY = [r[0] for r in psql(
    "select s.id from service s where s.deleted_at is null and s.kind in ('high_speed','intercity') "
    "and not exists (select 1 from stop_pattern p where p.service_id=s.id) order by 1")]
TRIPS = collections.defaultdict(list)
for svc, _tid, seq in psql(
        "select t.service_id, t.id, string_agg(s.line_station_id, ',' order by s.seq) from v_trip_current c "
        "join train_trip t on t.id=c.trip_id join train_trip_stop s on s.trip_id=t.id and s.stops and s.line_station_id is not null "
        "where t.service_id is not null group by 1,2"):
    TRIPS[svc].append(seq.split(','))

stn = lambda s: list(dict.fromkeys(LS[x][0] for x in s))


def order_of(seqs):
    """가장 긴 열차를 뼈대로 나머지 열차의 정거장을 끼워 넣는다. (정거장 id 순서, 한 줄인가)"""
    count = collections.Counter(x for s in seqs for x in s)
    sts = sorted((stn(s) for s in seqs), key=len, reverse=True)
    order = list(sts[0])
    for s in sts[1:]:
        pos = {x: order.index(x) for x in s if x in order}
        known = [x for x in s if x in pos]
        if len(known) >= 2 and sum(1 for a, b in zip(known, known[1:]) if pos[a] > pos[b]) > len(known) / 2:
            s = s[::-1]
        if not known:
            return None, False
        for i, x in enumerate(s):
            if x in order:
                continue
            prev = next((y for y in reversed(s[:i]) if y in order), None)
            if prev is not None:
                order.insert(order.index(prev) + 1, x)
            else:
                order.insert(order.index(next(y for y in s[i + 1:] if y in order)), x)
    mono = True
    for s in sts:
        p = [order.index(x) for x in s]
        if not (all(a < b for a, b in zip(p, p[1:])) or all(a > b for a, b in zip(p, p[1:]))):
            mono = False
    best = {}
    for x, n in count.items():
        st = LS[x][0]
        if st not in best or n > count[best[st]]:
            best[st] = x
    return [best[st] for st in order], mono


ops, skipped = [], []
for svc in EMPTY:
    seqs = TRIPS.get(svc)
    if not seqs:
        continue
    groups = collections.defaultdict(list)
    for s in seqs:
        groups[tuple(sorted([LS[s[0]][0], LS[s[-1]][0]]))].append(s)
    pats = []
    for key, g in sorted(groups.items(), key=lambda kv: (-len(kv[1]), kv[0])):
        o, mono = order_of(g)
        if not o or not mono or len(o) < 2:
            skipped.append(f'{svc} {LS[g[0][0]][1]}–{LS[g[0][-1]][1]} 열차 {len(g)}')
            continue
        a, b = LS[o[0]][1], LS[o[-1]][1]
        pats.append({'code': f'{LS[o[0]][0][4:]}--{LS[o[-1]][0][4:]}', 'name_ko': f'{a}–{b}', 'type': 'limited',
                     'note': f'2026-12-02 열차 시간표에서 계산(이 구간 열차 {len(g)}편의 정차역 합집합)', 'stops': o})
    if not pats:
        continue
    print(f'{svc}: 패턴 {len(pats)} — ' + ', '.join(f"{p['name_ko']}({len(p['stops'])})" for p in pats))
    sv = get('service', svc)
    assert not sv.get('stop_patterns')
    # 정차역의 철도 노선이 운행 노선의 소속 노선에 없으면(V-H05) 그 노선을 소속 노선 끝에 더한다 — 열차가 실제로 서는 노선이다
    lines = list(sv.get('lines', []))
    missing = [ln for ln in dict.fromkeys(LS[x][2] for p_ in pats for x in p_['stops']) if ln not in lines]
    data = {'stop_patterns': pats}
    if missing:
        data['lines'] = lines + missing
        print(f'   소속 노선 추가: {", ".join(missing)}')
    ops.append({'op': 'update', 'entity_type': 'service', 'id': svc, 'data': data})
print('만들지 않은 쌍(한 줄로 늘어놓을 수 없음):', len(skipped))
for x in skipped:
    print('  ', x)
submit('정차 패턴이 비어 있던 운행 노선(KTX 동해선·일반열차 노선축)을 열차 시간표에서 채움',
       '2026-12-02 사용자 지시: 받아 둔 시간표에서 정차 패턴을 뽑아 채울 수 있는 운행 노선은 채운다. '
       '기점·종점 쌍마다 그 구간 열차들의 정차역 합집합(달리는 순서). 근거 = 현재 판(KTX·일반열차 2026-11-01 개정, ITX-청춘 2026-09-01)의 열차 운행.',
       ops, '--apply' in sys.argv)
