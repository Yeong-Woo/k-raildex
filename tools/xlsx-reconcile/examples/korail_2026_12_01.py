"""2026-12-01 라운드: 코레일 엑셀 4종 대조·반영(README 의 예).

  A 역사정보(2024-12-31, 시트 "1.역사정보") · B 한국철도공사_도시광역철도_노선정보_20260228
  C 한국철도공사_도시광역철도_역사정보(2026-02-28) — "역번호" 열이 한 행씩 밀려 있어 코드는 쓰지 않음
  D 역명 다국어 표기 목록(원 파일명 미확인, "역코드" 열 = 역번호, 수인선은 2020년 이전 번호)

사용: python3 tools/xlsx-reconcile/examples/korail_2026_12_01.py <작업 폴더> [--apply]
  작업 폴더: xlsx/<파일>.s0.tsv(xlsx_to_tsv.py) + db_ls.tsv·db_names.tsv(db_extract.sh)
  --apply 없이 돌리면 보고서(report.md)와 op 개수만 — 반영 전 반드시 보고서를 읽는다.
"""
import os
import re
import sys
from collections import defaultdict

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from reconcile_lib import (HANGUL, StopIndex, clean, get, load_stops, names_of, norm, read_tsv,  # noqa: E402
                           refs_of, submit)

W = sys.argv[1]
APPLY = '--apply' in sys.argv
TODAY = '2026-12-01'
SRC_A = 'src-korail-metro-station-info-2024-12-31'
SRC_B = 'src-korail-metro-line-info-2026-02-28'
SRC_D = 'src-korail-metro-station-names'
RAT = '2026-12-01 사용자 지시: 첨부 엑셀 4종(코레일) 대조 — 빈 칸·없는 항목만 더하고 다른 값은 docs/review/notes.md 에 보고'

# 코레일 운행 노선 이름 → 그 운행 노선이 지나는 철도 노선(정거장 후보 좁히기)
HINTS = {k: v for ks, v in (
    (('1호선',), ['gyeongbu', 'gyeongin', 'gyeongwon', 'janghang']), (('3호선',), ['ilsan']),
    (('4호선',), ['ansan', 'gwacheon', 'jinjeop']), (('수인선', '수인'), ['suin']), (('분당선', '분당'), ['bundang']),
    (('경의중앙선', '경의중앙', '경의·중앙선'), ['gyeongui', 'jungang', 'gyeongwon', 'yongsan']),
    (('경춘선', '경춘'), ['gyeongchun']), (('경강선', '경강'), ['gyeonggang']), (('동해선', '동해'), ['donghae']),
    (('서해선',), ['seohae']), (('대경선',), ['daegyeong'])) for k in ks}

SOURCES = [
    {'id': SRC_A, 'title': '한국철도공사 도시·광역철도 역사정보(2024-12-31 기준)', 'publisher': '한국철도공사',
     'type': 'dataset_file', 'license': '미확인 — 사용자가 올린 엑셀(원 파일명 미확인)', 'license_class': 'unknown',
     'data_as_of': '2024-12-31', 'retrieved_at': TODAY, 'refresh': 'once', 'checked_at': TODAY,
     'note': '시트 "1.역사정보" 301행(코레일). 열: 운영노선·역 번호(대부분 역번호, 일부 4자리 역사 코드·앞자리 0)·역명 한글/영어/로마자/'
             '일본어/중국어 간체·번체·부역명·환승·유실물·안전발판·스크린도어·승강장 유형·좌표·주소·전화·신설일자·폐지일자·상하행 거리. '
             '신설일자는 역사 신축일·전철 개통일·영업 개시일이 섞여 있어 쓰지 않음. 외국어 표기는 오기가 많아 D 와 같은 값만 씀(2026-12-01 대조).'},
    {'id': SRC_B, 'title': '한국철도공사_도시광역철도_노선정보_20260228', 'publisher': '한국철도공사', 'type': 'dataset_file',
     'license': '미확인 — 사용자가 올린 엑셀(공공데이터포털 파일 이름 형식)', 'license_class': 'unknown',
     'data_as_of': '2026-02-28', 'retrieved_at': TODAY, 'refresh': 'once', 'checked_at': TODAY,
     'dataset_key': 'korail_metro_line_info',
     'note': '13행. 열 "노선번호"는 실제로 노선코드(I4101 등 — 도감 노선번호는 국토교통부 고시 번호). 정거장구성 = "4자리 역사 코드-역명" 목록. '
             '노선연장(m)·개통일자는 광역전철 운행 구간 값이라 철도 노선 칸에 쓰지 않음.'},
    {'id': SRC_D, 'title': '한국철도공사 광역철도 역명 다국어 표기 목록(엑셀, 원 파일명 미확인)', 'publisher': '한국철도공사',
     'type': 'dataset_file', 'license': '미확인 — 사용자가 올린 엑셀', 'license_class': 'unknown',
     'retrieved_at': TODAY, 'refresh': 'once', 'checked_at': TODAY,
     'note': '275행(코레일). 열 "역코드"는 실제로 역번호(소요산 100). 수인선 번호가 2020년 이전 체계(달월 K251)라 기준일이 오래된 자료로 봄 — '
             '역번호는 쓰지 않음. 영어·로마자·일본어·중국어 간체·번체·약어·신설·폐지일자·행정구역코드.'},
]


def sheet(prefix: str) -> list[dict]:
    f = next(p for p in sorted(os.listdir(W + '/xlsx')) if p.startswith(prefix) and p.endswith('.tsv'))
    rows = read_tsv(f'{W}/xlsx/{f}')
    return [dict(zip(rows[0], r)) for r in rows[1:] if any(r)]


stops = load_stops(W + '/db_ls.tsv')
idx = StopIndex(stops, operator='op-korail', line_hints=HINTS)
A, Bl, D = sheet('4be25bf8'), sheet('1fbda064'), sheet('89946c44')
report: dict[str, list[str]] = defaultdict(list)


def one(rows, f):
    for r in rows:
        c, how = f(r)
        if len(c) == 1:
            yield r, c[0]
        else:
            report[f'대응 못 함({how})'].append(f"{r.get('역명(한글)') or r.get('역명')} {[d['id'] for d in c][:4]}")


mA = list(one(A, lambda r: idx.pick(r['역명(한글)'], number=r['역 번호'].strip(), hint=r['운영노선'])))
mD = list(one(D, lambda r: idx.pick(r['역명'], number=r['역코드'].strip(), hint=r['선명'])))
B = [{'code4': m.group(1), 'name': m.group(2).strip(), 'linecode': r['노선번호'], 'linename': r['노선명']}
     for r in Bl for m in re.finditer(r'(\d{4})-([^,"]+)', r['정거장구성'])]
mB = list(one(B, lambda r: idx.pick(r['name'], key=f"{r['code4']}@{r['linecode']}", hint=r['linename'])))

# ---------------------------------------------------------------- 보고만(값이 다름 — 도감 값을 바꾸지 않는다)
for src, rows, col in (('A', mA, '역 번호'), ('D', mD, '역코드')):
    for r, d in rows:
        v = r[col].strip()
        if v and d['station_code'] and v.upper() != d['station_code'].upper() and v not in d['std4']:
            report[f'{src} 역번호 다름'].append(f"{d['id']} 도감 {d['station_code']} / 자료 {v}")
        elif v and not d['station_code']:
            report[f'{src} 역번호 도감 빈칸'].append(f"{d['id']} ← {v}")
for r, d in mA:
    en = clean(r['역명(영어)'])
    if en and en.replace(' ', '').lower() not in {d['stn_en'].replace(' ', '').lower(), d['ls_en'].replace(' ', '').lower()}:
        report['A 영문 다름'].append(f"{d['station_id']} 도감 {d['stn_en']!r} / 자료 {en!r}")
    hj = clean(r['역명(중국어번체)'])
    if hj and not d['stn_hanja'] and not HANGUL.search(hj):
        report['A 한자 도감 빈칸(번체 칸 — 간체 섞임, 확인 뒤 수기)'].append(f"{d['station_id']} ← {hj}")

# ---------------------------------------------------------------- 역 그룹: 외국어 표기(A·D 같은 값) + 부역명(A)
cand: dict = defaultdict(lambda: defaultdict(set))
for src, rows, cols in (('A', mA, {'ja': '역명(일본어)', 'zh-Hans': '역명(중국어간체)', 'zh-Hant': '역명(중국어번체)'}),
                        ('D', mD, {'ja': '일본어', 'zh-Hans': '중국어간체', 'zh-Hant': '중국어번체'})):
    for r, d in rows:
        if norm(r.get('역명(한글)') or r.get('역명')) != norm(d['station_name']):
            report['이름이 바뀐 역(외국어 표기 건너뜀)'].append(f"{d['station_id']} 도감 {d['station_name']} / 자료 {r.get('역명(한글)') or r.get('역명')}")
            continue
        for lang, col in cols.items():
            v = clean(r.get(col))
            v = re.sub(r'(驛|站|驿|駅)$', '', v) if v else v
            if v and not HANGUL.search(v):
                cand[(d['station_id'], lang)][src].add(v)
trans: dict = defaultdict(dict)
for (sid, lang), by in cand.items():
    a, dd = by.get('A', set()), by.get('D', set())
    if len(a) == 1 and a == dd:
        trans[sid][lang] = next(iter(a))
    else:
        report['외국어 표기 미반영(A·D 다름 또는 한쪽만)'].append(f"{sid} {lang} A {sorted(a)} / D {sorted(dd)}")
subs: dict = defaultdict(set)
for r, d in mA:
    sv = clean(r['역명(부역명)'])
    m = re.fullmatch(r'(.+?)역?\((.+)\)역?', sv or '')
    if m and norm(m.group(1)) == norm(d['station_name']):
        sv = m.group(2)
    if sv and not re.search(r'[()]', sv) and norm(sv) != norm(d['station_name']):
        subs[d['station_id']].add(sv)
    elif sv:
        report['부역명 형식 이상(건너뜀)'].append(f"{d['station_id']} {sv}")

# ---------------------------------------------------------------- 정거장 키·노선코드(B)
ls_keys: dict = defaultdict(set)
line_hits: dict = defaultdict(lambda: defaultdict(int))
for r, d in mB:
    ls_keys[d['id']].add((f"{r['code4']}@{r['linecode']}", r['name']))
    line_hits[d['line_id']][(r['linecode'], r['linename'])] += 1

# ---------------------------------------------------------------- 보고서
with open(W + '/report.md', 'w') as f:
    for k in sorted(report):
        f.write(f'## {k}: {len(report[k])}\n')
        for x in report[k]:
            f.write(f'- {x}\n')
print('보고서', W + '/report.md', {k: len(v) for k, v in sorted(report.items())})

# ---------------------------------------------------------------- 반영
submit('코레일 엑셀 4종 출처 등록', RAT,
       [{'op': 'create', 'entity_type': 'source', 'data': {**s, 'group_id': 'sg-korail'}}
        for s in SOURCES if get('source', s['id']) is None], APPLY)

ops = []
for sid in sorted(set(trans) | set(subs)):
    names = names_of(get('station', sid))
    add = [{'name': v, 'kind': 'translation', 'lang': lang, 'source_id': SRC_A,
            'note': '한국철도공사 자료 두 가지(역사정보 2024-12-31·역명 다국어 표기 목록)가 같은 값'}
           for lang, v in sorted(trans.get(sid, {}).items())
           if not any(n['kind'] == 'translation' and n.get('lang') == lang for n in names)]
    if not any(n['kind'] == 'sub' for n in names):
        add += [{'name': v, 'kind': 'sub', 'lang': 'ko', 'source_id': SRC_A, 'note': '한국철도공사 지정 부역명(2024-12-31 기준)'}
                for v in sorted(subs.get(sid, []))]
    if add:
        ops.append({'op': 'update', 'entity_type': 'station', 'id': sid, 'data': {'names': names + add}})
submit('역 그룹 외국어 표기·부역명(코레일 자료)', RAT + '. 외국어 표기는 두 자료가 같은 값만, 부역명은 역사정보(2024-12-31) 값', ops, APPLY)

ops = []
for lsid, keys in sorted(ls_keys.items()):
    refs = refs_of(get('line_station', lsid))
    have = {(x['system'], x['code']) for x in refs}
    add = [{'system': 'korail_metro_station', 'code': k, 'label': n, 'source_id': SRC_B}
           for k, n in sorted(keys) if ('korail_metro_station', k) not in have]
    if add:
        ops.append({'op': 'update', 'entity_type': 'line_station', 'id': lsid, 'data': {'external_refs': refs + add}})
submit('정거장 한국철도공사 정거장 키(도시광역철도 노선정보)',
       RAT + '. 정거장구성의 "4자리 역사 코드-역명"을 노선코드와 묶어 키로 — 다음 대조 때 이름 대신 키로 맞춘다', ops, APPLY)

ops = []
for lid, hits in sorted(line_hits.items()):
    items = [(c, nm, n) for (c, nm), n in sorted(hits.items()) if n >= 3]   # 정거장 3곳 이상일 때만 그 노선의 노선코드로
    if not items:
        continue
    refs = refs_of(get('line', lid))
    have = {(x['system'], x['code']) for x in refs}
    add = [{'system': 'korail_metro_line_info', 'code': c, 'label': nm, 'source_id': SRC_B,
            'note': f'그 노선코드 정거장구성 중 {n}곳이 이 노선 정거장'}
           for c, nm, n in items if ('korail_metro_line_info', c) not in have]
    if add:
        ops.append({'op': 'update', 'entity_type': 'line', 'id': lid, 'data': {'external_refs': refs + add}})
submit('노선 노선코드(한국철도공사 도시광역철도 노선정보)', RAT + '. 노선코드(I4101 등)는 노선번호(국토교통부 고시)와 다르다(0073)', ops, APPLY)
