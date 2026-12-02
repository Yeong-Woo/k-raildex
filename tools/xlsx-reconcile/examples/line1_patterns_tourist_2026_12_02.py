"""수도권 전철 1호선 완행 정차 패턴을 경부선 방향·경인선 방향으로 나누고, 관광열차 운행 노선 5개를 하나로 묶는다 — 2026-12-02 사용자 지시.

1) 1호선 `local`(연천→신창, 경부선·경인선 정거장이 번갈아 섞인 102곳) →
   - `local-gyeongbu` 완행(경부선 방향): 연천 … 구로 … 천안 … 신창
   - `local-gyeongin` 완행(경인선 방향): 연천 … 구로 … 인천
   - `local-seodongtan` 완행(서동탄 방향): 연천 … 병점 → 서동탄
   - `local-gwangmyeong` 광명 셔틀: 영등포 … 금천구청 → 광명
   기존 패턴의 정거장을 철도 노선으로 갈라 만든다(순서는 기존 패턴 그대로 — 새 정거장을 만들지 않음). 급행·특급 패턴은 그대로.
2) 관광열차: 새 운행 노선 `svc-tourist`(관광열차)에 다섯 운행 노선의 정차 패턴(6개)을 옮기고, 다섯 개는 merge_service 로 합친다
   (열차 운행·출처·소속 노선을 옮기고 옛 id 는 지운다 — ST-28·ST-30).
사용: python3 line1_patterns_tourist_2026_12_02.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
line_of = lambda ls_id: get('line_station', ls_id)['line_id']

# ---------------------------------------------------------------- 1) 1호선
sv = get('service', 'svc-sudogwon-1')
pats = sv['stop_patterns']
local = next((p for p in pats if p['code'] == 'local'), None)
if local is None:
    print('1호선: 완행 패턴이 이미 나뉘어 있음 — 건너뜀')
else:
    stops = local['stops']
    lines = {x: line_of(x) for x in stops}
    guro = next(i for i, x in enumerate(stops) if x.endswith('--guro'))
    common = stops[:guro + 1]
    rest = stops[guro + 1:]
    gyeongin = [x for x in rest if lines[x] == 'line-gyeongin']
    main = [x for x in rest if lines[x] in ('line-gyeongbu', 'line-janghang')]
    depot = [x for x in rest if lines[x] == 'line-byeongjeom-depot']       # 병점(기지선 쪽)·서동탄
    gwangmyeong = [x for x in rest if lines[x] == 'line-siheung-connecting']
    other = [x for x in rest if x not in gyeongin + main + depot + gwangmyeong]
    assert not other, other
    BYEONGJEOM = 'ls-gyeongbu--byeongjeom'
    assert get('line_station', BYEONGJEOM)
    # 경부선 본선의 병점: 기존 패턴은 기지선 쪽 병점 정거장만 갖고 있다 — 세류 다음 자리에 경부선 병점을 넣는다
    seryu = next(i for i, x in enumerate(main) if x.endswith('--seryu'))
    main_full = main[:seryu + 1] + [BYEONGJEOM] + main[seryu + 1:]
    to_byeongjeom = main_full[:seryu + 2]
    seodongtan = [x for x in depot if x.endswith('--seodongtan')]
    ydp = next(i for i, x in enumerate(common) if x.endswith('--yeongdeungpo'))
    geumcheon = next(i for i, x in enumerate(main) if x.endswith('--geumcheon-gu-office'))
    new = [
        {'code': 'local-gyeongbu', 'name_ko': '완행(경부선 방향)', 'type': 'local', 'stops': common + main_full,
         'note': '연천·광운대 ~ 구로 ~ 천안·신창. 2026-12-02 완행 패턴을 방향별로 나눔'},
        {'code': 'local-gyeongin', 'name_ko': '완행(경인선 방향)', 'type': 'local', 'stops': common + gyeongin,
         'note': '연천·동두천 ~ 구로 ~ 인천. 2026-12-02 완행 패턴을 방향별로 나눔'},
        {'code': 'local-seodongtan', 'name_ko': '완행(서동탄 방향)', 'type': 'local', 'stops': common + to_byeongjeom + seodongtan,
         'note': '경부선 방향에서 병점 다음 서동탄으로 갈라진다(병점기지선)'},
        {'code': 'local-gwangmyeong', 'name_ko': '광명 셔틀', 'type': 'local',
         'stops': common[ydp:] + main[:geumcheon + 1] + gwangmyeong, 'note': '영등포 ~ 금천구청 ~ 광명(시흥연결선)'},
    ]
    for p in new:
        print(f"{p['code']}: {len(p['stops'])}곳 {p['stops'][0]} → {p['stops'][-1]}")
    keep = [{k: p.get(k) for k in ('code', 'name_ko', 'name_en', 'type', 'note', 'stops')} for p in pats if p['code'] != 'local']
    ops = [{'op': 'update', 'entity_type': 'service', 'id': 'svc-sudogwon-1', 'data': {'stop_patterns': new + keep}}]
    submit('수도권 전철 1호선 완행 정차 패턴을 경부선·경인선 방향으로 나눔',
           '2026-12-02 사용자 지시. 기존 완행 패턴은 구로 뒤에서 경부선·경인선 정거장이 번갈아 섞여 있었다. '
           '기존 패턴의 정거장을 철도 노선으로 갈라 방향별 패턴 넷(경부선·경인선·서동탄·광명)으로 만든다.', ops, APPLY)

# ---------------------------------------------------------------- 2) 관광열차
OLD = ['svc-tourist-a-train', 'svc-tourist-donghae-santa', 'svc-tourist-g-train', 'svc-tourist-s-train', 'svc-tourist-v-train']
olds = [get('service', i) for i in OLD]
olds = [o for o in olds if o and not o.get('deleted_at')]
if olds and not get('service', 'svc-tourist'):
    tp, tl, src = [], [], []
    for o in olds:
        for p in o['stop_patterns']:
            tp.append({'code': p['code'].replace('svc-tourist-', ''), 'name_ko': p['name_ko'], 'name_en': p.get('name_en'),
                       'type': p['type'], 'note': p.get('note'), 'stops': p['stops']})
        tl += [l for l in o.get('lines', []) if l not in tl]
        for x in o.get('sources', []):
            k = {f: x.get(f) for f in ('source_id', 'field', 'locator', 'note')}
            if k not in src:
                src.append(k)
    base = olds[0]
    create = {'id': 'svc-tourist', 'name_ko': '관광열차', 'kind': 'tourist', 'status': 'operating', 'lines': tl,
              'stop_patterns': tp, 'checked_at': '2026-12-02', 'sources': src,
              'editor_note': '한국철도공사 관광열차(정선아리랑·동해산타·서해금빛·남도해양·백두대간협곡)를 하나로 묶은 운행 노선. 열차마다 정차 패턴 하나(2026-12-02)'}
    for f in ('operators',):
        if base.get(f):
            create[f] = base[f]
    print('관광열차 패턴', [p['code'] for p in tp], '노선', len(tl))
    ops = [{'op': 'create', 'entity_type': 'service', 'data': create}]
    ops += [{'op': 'merge_service', 'entity_type': 'service', 'id': o['id'], 'into_id': 'svc-tourist'} for o in olds]
    submit('관광열차 운행 노선 5개를 "관광열차" 하나로 묶음(열차마다 정차 패턴)',
           '2026-12-02 사용자 지시: 관광열차는 운행 노선 하나로 묶고 각 관광열차는 그 안의 정차 패턴으로 둔다.', ops, APPLY)
