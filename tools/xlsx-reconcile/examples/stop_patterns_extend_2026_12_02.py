"""정차 패턴 보완 — 2026-12-02. 열차 시간표에는 서는데 운행 노선의 정차 패턴에 없는 정거장을 넣는다(한 줄로 이어지는 경우만).

- 대상: 대경선(북삼) · 인천 1호선(아라·신검단중앙·검단호수공원) · 서해선(원종) · KTX 중부내륙선(살미·수안보온천·연풍·문경) ·
  KTX 중앙선(부전 연장 구간 등). 기존 패턴(첫 번째 패턴)을 뼈대로, 열차의 정차 순서에 맞춰 빠진 정거장을 끼워 넣는다.
- 2호선 정차 패턴의 신촌이 경의선 신촌(서대문구) 정거장으로 잘못 걸려 있던 것을 2호선 신촌으로 바로잡는다.
- 수서 출발 KTX(수서·동탄·평택지제)처럼 가지가 갈리는 경우는 넣지 않는다(검토 항목 R-6).
사용: python3 stop_patterns_extend_2026_12_02.py [--apply]
"""
import collections
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

TARGETS = ['svc-daegu-daegyeong', 'svc-sudogwon-incheon-1', 'svc-sudogwon-seohae', 'svc-ktx-jungbunaeryuk', 'svc-ktx-jungang']


def psql(sql: str) -> list[list[str]]:
    out = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-Atc', sql],
                         capture_output=True, text=True, check=True).stdout
    return [l.split('|') for l in out.splitlines() if l]


LS = {i: (st, nm, ln) for i, st, nm, ln in psql(
    "select x.id, x.station_id, coalesce(x.name_ko, s.name_ko), x.line_id from line_station x join station s on s.id=x.station_id where x.deleted_at is null")}
SEQ = {i: int(q) for i, q in psql("select id, seq from line_station where deleted_at is null")}
TRIPS = collections.defaultdict(list)
for svc, _t, seq in psql(
        "select t.service_id, t.id, string_agg(s.line_station_id, ',' order by s.seq) from v_trip_current c "
        "join train_trip t on t.id=c.trip_id join train_trip_stop s on s.trip_id=t.id and s.stops and s.line_station_id is not null "
        f"where t.service_id in ({','.join(repr(x) for x in TARGETS)}) group by 1,2"):
    TRIPS[svc].append(seq.split(','))

clean = lambda p: {k: p.get(k) for k in ('code', 'name_ko', 'name_en', 'type', 'note', 'stops')}
ops = []
for svc in TARGETS:
    sv = get('service', svc)
    pats = [clean(p) for p in sv['stop_patterns']]
    order = list(pats[0]['stops'])
    st_of = lambda x: LS[x][0]
    have = {st_of(x) for x in order}
    count = collections.Counter(x for s in TRIPS[svc] for x in s)
    # 열차를 기존 패턴 방향으로 맞춘 뒤, 정거장 쌍의 앞뒤 관계(같은 열차 안에서 a 가 b 보다 먼저)를 센다
    before = collections.Counter()
    best = {}
    for s in TRIPS[svc]:
        pos = {st_of(x): i for i, x in enumerate(order)}
        known = [x for x in s if st_of(x) in pos]
        if len(known) >= 2 and sum(1 for a, b in zip(known, known[1:]) if pos[st_of(a)] > pos[st_of(b)]) > len(known) / 2:
            s = s[::-1]
        sts = list(dict.fromkeys(st_of(x) for x in s))
        for a in range(len(sts)):
            for b in range(a + 1, len(sts)):
                before[(sts[a], sts[b])] += 1
        for x in s:
            if st_of(x) not in best or count[x] > count[best[st_of(x)]]:
                best[st_of(x)] = x
    # 빠진 정거장을 많이 서는 순서로 하나씩, 앞뒤 관계를 가장 덜 어기는 자리에 넣는다
    missing_st = sorted((st for st in best if st not in have), key=lambda st: -count[best[st]])
    added = []
    for st in missing_st:
        cur = [st_of(x) for x in order]
        cost = []
        for k in range(len(cur) + 1):
            bad = sum(before[(st, y)] for y in cur[:k]) + sum(before[(y, st)] for y in cur[k:])
            cost.append(bad)
        if not any(before[(st, y)] or before[(y, st)] for y in cur):
            continue
        k = min(range(len(cost)), key=lambda q: (cost[q], q))
        order.insert(k, best[st])
        have.add(st)
        added.append(LS[best[st]][1])
    # 같은 열차에 함께 나온 적이 없어 앞뒤를 알 수 없는 이웃 쌍은 철도 노선의 정거장 순서(seq)로 정한다
    sign = collections.Counter()
    for x, y in zip(order, order[1:]):
        if LS[x][2] == LS[y][2]:
            sign[LS[x][2]] += 1 if SEQ[y] > SEQ[x] else -1
    for _ in range(len(order)):
        swapped = False
        for k in range(len(order) - 1):
            x, y = order[k], order[k + 1]
            a_, b_ = st_of(x), st_of(y)
            if LS[x][2] != LS[y][2] or before[(a_, b_)] or before[(b_, a_)] or not sign[LS[x][2]]:
                continue
            if (SEQ[y] - SEQ[x]) * sign[LS[x][2]] < 0:
                order[k], order[k + 1] = y, x
                swapped = True
        if not swapped:
            break
    if not added:
        continue
    print(f"{svc} [{pats[0]['code']}] + {', '.join(added)} → {' '.join(LS[x][1] for x in order)}")
    pats[0]['stops'] = order
    data = {'stop_patterns': pats}
    missing = [ln for ln in dict.fromkeys(LS[x][2] for x in order) if ln not in sv.get('lines', [])]
    if missing:
        data['lines'] = list(sv['lines']) + missing
        print('   소속 노선 추가:', missing)
    ops.append({'op': 'update', 'entity_type': 'service', 'id': svc, 'data': data})

# 2호선 신촌
sv = get('service', 'svc-sudogwon-2')
pats = [clean(p) for p in sv['stop_patterns']]
fixed = 0
for p in pats:
    if 'ls-gyeongui--sinchon-seodaemun' in p['stops']:
        p['stops'] = ['ls-seoul-2--sinchon-mapo' if x == 'ls-gyeongui--sinchon-seodaemun' else x for x in p['stops']]
        fixed += 1
if fixed:
    print('2호선 신촌 정거장 바로잡음(패턴', fixed, ')')
    ops.append({'op': 'update', 'entity_type': 'service', 'id': 'svc-sudogwon-2', 'data': {'stop_patterns': pats}})
submit('정차 패턴 보완 — 열차 시간표에 서는 정거장 추가, 2호선 신촌 정거장 바로잡음',
       '2026-12-02 열차 시간표(현재 판)와 정차 패턴을 맞춰 봄: 연장 개통 구간 등 패턴에 빠진 정거장을 열차 정차 순서대로 넣는다. '
       '2호선 패턴의 신촌은 경의선 신촌 정거장으로 잘못 걸려 있었다(2호선 열차 1,253편은 2호선 신촌에 선다).', ops, '--apply' in sys.argv)
