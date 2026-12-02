"""주소 자료 대조(2026-12-02 할 일 목록 "받아 둔 파일에서 반영할 수 있는 데이터") — 빈 칸만 채우고, 다른 값은 보고만.

자료(공공데이터포털 파일 데이터, docs/raw-open-data — 커밋하지 않음):
  - 국가철도공단_코레일_지하철_주소데이터_20261103.CSV  (철도운영기관명·선명·역명·지번주소·도로명주소, 1,150행 — 선명 없는 행 = 일반 철도역)
  - 국가철도공단_부산교통공사_주소데이터_20261105.CSV   (같은 열)
  - 국가철도공단_대구교통공사_주소데이터_20260907.CSV   (도로명주소·전화번호 — 지번 없음)
규칙: 정거장(line_station)의 address_road·address_jibun 이 비어 있고, 좌표를 다른 정거장에서 빌리지 않는(coord_same_as 없음) 경우만 채운다.
      이름이 같은 역 그룹이 둘 이상이면(운영기관·선명으로도 못 가르면) 건너뛴다. 이미 값이 있고 자료와 다르면 보고서(차이 목록)에만 남긴다.
사용: sh tools/xlsx-reconcile/db_extract.sh <작업>; python3 address_files_2026_12_02.py <작업> <raw 폴더> [--apply]
"""
import csv
import io
import re
import sys
from collections import defaultdict
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import clean, get, load_stops, norm, submit

WORK, RAW = sys.argv[1], sys.argv[2]
APPLY = '--apply' in sys.argv
stops = load_stops(f'{WORK}/db_ls.tsv')
by_name = defaultdict(list)
for d in stops:
    for n in {norm(d['station_name']), norm(d['ls_name'])}:
        if n:
            by_name[n].append(d)

OPS = {'한국철도공사': 'op-korail', '부산교통공사': 'op-busan-transit', '대구교통공사': 'op-daegu-transit'}
HINT = {
    ('op-korail', '1호선'): 'gyeongbu gyeongin gyeongwon janghang byeongjeom-depot siheung-connecting',
    ('op-korail', '수인분당'): 'suin bundang', ('op-korail', '경의중앙'): 'gyeongui jungang yongsan gyeongwon',
    ('op-korail', '경춘'): 'gyeongchun jungang gyeongwon', ('op-korail', '동해'): 'donghae', ('op-korail', '4호선'): 'ansan gwacheon jinjeop',
    ('op-korail', '경강'): 'gyeonggang', ('op-korail', '3호선'): 'ilsan', ('op-korail', '서해'): 'seohae',
    ('op-korail', '대경선'): 'daegyeong gyeongbu',
}
for n in '1234':
    HINT[('op-busan-transit', f'{n}호선')] = f'busan-{n}'
    HINT[('op-daegu-transit', f'{n}호선')] = f'daegu-{n}'

FILES = [
    ('src-kr-korail-metro-address-2026-11-03', '국가철도공단_코레일_지하철_주소데이터_20261103.CSV', '국가철도공단_코레일_지하철 주소데이터(2026-11-03)', '2026-11-03', 15041113),
    ('src-kr-busan-transit-address-2026-11-05', '국가철도공단_부산교통공사_주소데이터_20261105.CSV', '국가철도공단_부산교통공사 주소데이터(2026-11-05)', '2026-11-05', 15041101),
    ('src-kr-daegu-transit-address-2026-09-07', '국가철도공단_대구교통공사_주소데이터_20260907.CSV', '국가철도공단_대구교통공사 주소데이터(2026-09-07)', '2026-09-07', 15041102),
]
key = lambda a: re.sub(r'\(.*?\)|\s|지하', '', a or '')   # 비교용: 공백·괄호(동 이름)·"지하" 무시

report = []
for src, fn, title, as_of, data_no in FILES:
    rows = list(csv.DictReader(io.StringIO(open(f'{RAW}/{fn}', 'rb').read().decode('cp949'))))
    fills = defaultdict(dict)
    stat = defaultdict(int)
    diffs, amb, miss = [], [], []
    for r in rows:
        op = OPS.get((r.get('철도운영기관명') or '').strip())
        name = (r.get('역명') or '').strip()
        line = (r.get('선명') or '').strip()
        road, jibun = clean(r.get('도로명주소')), clean(r.get('지번주소'))
        c = [d for d in by_name.get(norm(name), []) if d['operator'] == op]
        hint = HINT.get((op, line))
        if hint and len({d['station_id'] for d in c}) > 1 or hint and line:
            h = [d for d in c if d['line_id'].removeprefix('line-') in hint.split()]
            c = h or c
        groups = {d['station_id'] for d in c}
        if not c:
            miss.append(f'{line} {name}'.strip())
            continue
        if len(groups) > 1:
            amb.append(f'{line} {name}'.strip() + ' → ' + ', '.join(sorted(groups)))
            continue
        for d in c:
            if d['same_as']:
                stat['좌표를 빌리는 정거장(건너뜀)'] += 1
                continue
            for field, val, cur in (('address_road', road, d['road']), ('address_jibun', jibun, d['jibun'])):
                if not val:
                    continue
                if not cur:
                    fills[d['id']][field] = val
                    stat[f'{field} 채움'] += 1
                elif key(cur) == key(val):
                    stat[f'{field} 같음'] += 1
                else:
                    stat[f'{field} 다름'] += 1
                    diffs.append(f"{d['id']} {field}: 도감 \"{cur}\" / 자료 \"{val}\"")
    ops = []
    if fills and not get('source', src):
        ops.append({'op': 'create', 'entity_type': 'source', 'data': {
            'id': src, 'group_id': 'sg-kric', 'type': 'dataset_file', 'publisher': '국가철도공단', 'title': title,
            'url': f'https://www.data.go.kr/data/{data_no}/fileData.do', 'license': '미확인 — 공공데이터포털 파일 데이터(사용자가 받은 파일)',
            'license_class': 'unknown', 'data_as_of': as_of, 'retrieved_at': '2026-12-02', 'checked_at': '2026-12-02', 'refresh': 'on_event'}})
    for lsid, data in sorted(fills.items()):
        cur = get('line_station', lsid)
        srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur.get('sources', [])]
        for f in data:
            if not any(x['source_id'] == src and x['field'] == f for x in srcs):
                srcs.append({'source_id': src, 'field': f, 'locator': None, 'note': None})
        ops.append({'op': 'update', 'entity_type': 'line_station', 'id': lsid, 'data': {**data, 'sources': srcs}})
    print(f'\n== {fn}: 행 {len(rows)} · ' + ' · '.join(f'{k} {v}' for k, v in sorted(stat.items())) +
          f' · 정거장 못 찾음 {len(miss)} · 이름 겹침 {len(amb)}')
    report.append((fn, dict(stat), diffs, amb, miss))
    submit(f'정거장 주소(빈 칸만) — {title}', '2026-12-02 할 일 목록: 받아 둔 주소 자료에서 비어 있는 도로명·지번 주소만 채운다. '
           '이미 값이 있고 자료와 다른 것은 반영하지 않고 검토 항목으로 남긴다.', ops, APPLY)

with open(f'{WORK}/address_report.md', 'w', encoding='utf-8') as f:
    for fn, stat, diffs, amb, miss in report:
        f.write(f'## {fn}\n\n- 집계: {stat}\n- 도감 값과 다른 주소 {len(diffs)}건\n')
        f.writelines(f'  - {x}\n' for x in diffs)
        f.write(f'- 이름이 겹쳐 건너뛴 행 {len(amb)}건\n')
        f.writelines(f'  - {x}\n' for x in amb)
        f.write(f'- 도감에서 못 찾은 역명 {len(miss)}건: {", ".join(miss)}\n\n')
print('보고서', f'{WORK}/address_report.md')
