"""코레일 열차운행정보 API 의 7자리 역 코드(stn_cd)를 역 그룹의 외부 코드로 등록 — 2026-12-03 (사용자 결정).

체계 korail_run_stn_cd(시드). 전산 역코드(korail_stn_cd)와 같은 체계라는 근거가 없어 따로 둔다(docs/review/korail-run-api-check-2026-12-03.md).
- 입력: [[코드, 역명], …] JSON(운행정보 travelerTrainRunInfo2 를 하루치 받아 뽑은 것).
- 역 그룹 찾기: 현재 KTX·일반열차·관광열차·ITX-청춘 판의 정차 기록에서 같은 이름으로 서는 역 그룹 — 하나로 정해질 때만 붙인다.
  (이름만으로 찾지 않는다 — "용산"처럼 같은 이름의 역 그룹이 둘이면 열차가 실제로 서는 쪽)
사용: python3 korail_run_stn_cd_2026_12_03.py <codes.json> [--apply]
"""
import json
import re
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

SRC, SYSTEM = 'src-korail-run-api', 'korail_run_stn_cd'
norm = lambda n: re.sub(r'^S(?=[가-힣])', '', re.sub(r'\(.*?\)|\s', '', n)).replace('EXPO', '엑스포')
rows = subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-AtF', '\t', '-c',
                       "select distinct s.raw_name, st.name_ko, st.id from v_trip_current c join train_trip t on t.id=c.trip_id "
                       "join timetable_edition e on e.id=t.edition_id join train_trip_stop s on s.trip_id=t.id "
                       "join line_station x on x.id=s.line_station_id join station st on st.id=x.station_id "
                       "where e.scope in ('korail_ktx','korail_intercity','korail_tourist') or t.service_id='svc-gyeongchun'"],
                      capture_output=True, text=True, check=True).stdout
by_name = {}
for l in rows.splitlines():
    raw, name, sid = l.split('\t')
    for k in {norm(raw), norm(name)}:
        by_name.setdefault(k, set()).add(sid)

# 같은 이름의 역 그룹이 둘 다 열차가 서는 곳 — 자료의 괄호(시·도)로 가른다
FIXED = {'3900343': 'stn-pangyo-chungnam', '3900959': 'stn-pangyo'}
ops, skipped = [], []
if not get('source', SRC):
    ops.append({'op': 'create', 'entity_type': 'source', 'data': {
        'id': SRC, 'group_id': 'sg-korail', 'type': 'dataset_api', 'publisher': '한국철도공사',
        'title': '한국철도공사 열차운행정보(공공데이터포털 오픈 API B551457/run/v2)',
        'url': 'https://www.data.go.kr/data/15125762/openapi.do',
        'license': '공공데이터포털 이용허락범위 제한 없음(확인 필요)', 'license_class': 'unknown',
        'retrieved_at': '2026-12-03', 'checked_at': '2026-12-03', 'refresh': 'on_event',
        'note': '여객열차 운행계획(travelerTrainRunPlan2)·운행정보(travelerTrainRunInfo2). 2026-12-03 KTX·일반열차 판 대조에 씀. 역 코드 stn_cd = "39" + 다섯 자리',
    }})
for code, name in json.load(open(sys.argv[1], encoding='utf-8')):
    ids = {FIXED[code]} if code in FIXED else by_name.get(norm(name), set())
    if len(ids) != 1:
        skipped.append(f'{code} {name}: 역 그룹 후보 {sorted(ids) or "없음"}')
        continue
    sid = next(iter(ids))
    cur = get('station', sid)
    refs = [{k: x.get(k) for k in ('system', 'code', 'label', 'is_primary', 'source_id', 'note') if x.get(k) is not None}
            for x in cur.get('external_refs', [])]
    if any(x['system'] == SYSTEM and x['code'] == code for x in refs):
        continue
    ops.append({'op': 'update', 'entity_type': 'station', 'id': sid,
                'data': {'external_refs': refs + [{'system': SYSTEM, 'code': code, 'label': name, 'source_id': SRC}]}})
print('붙이지 못한 코드:', len(skipped))
for x in skipped:
    print('  ', x)
submit('코레일 열차운행정보 역 코드(7자리)를 역 그룹 외부 코드로 등록',
       '2026-12-03 사용자 결정: 열차운행정보 API 의 stn_cd 를 새 체계 korail_run_stn_cd 로 등록 — 다음 대조 때 이름 대신 코드로 맞춘다. '
       '역 그룹은 현재 판 열차가 그 이름으로 서는 곳(하나로 정해질 때만).', ops, '--apply' in sys.argv)
