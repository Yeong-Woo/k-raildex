"""엑셀 대조 공용 함수 — 이름 정규화, 정거장 대응, 관리 API 변경 묶음 제출.

라운드별 스크립트(예: examples/korail_2026_12_01.py)가 import 해서 쓴다:
    sys.path.insert(0, 'tools/xlsx-reconcile'); from reconcile_lib import *
"""
from __future__ import annotations

import csv
import json
import re
import urllib.error
import urllib.request
from collections import defaultdict

ADMIN = 'http://127.0.0.1:5101/v1/admin/'

# 자료에 흔한 "값 없음" 표기 — 빈 칸으로 본다
JUNK = {'', '-', '--', '해당없음', '해당 없음', '없음', '삭제', '(삭제)', '삭제요청', 'x', 'X', 'N/A', 'null'}
HANGUL = re.compile(r'[가-힣]')

LS_COLS = ('id line_id line_name station_id station_name ls_name station_code ls_en stn_en stn_hanja status opened '
           'operator lat lng same_as road jibun refs').split()


def clean(v: str | None) -> str | None:
    v = (v or '').strip()
    return None if v in JUNK else v


def norm(n: str | None) -> str:
    """역 이름 비교용: 공백·가운뎃점·마침표·끝 "역"·괄호(부역명) 제거"""
    n = (n or '').strip().replace(' ', '').replace('·', '').replace('.', '')
    n = re.sub(r'역$', '', n)
    n = re.sub(r'\(.*?\)', '', n)
    return re.sub(r'역$', '', n)


def read_tsv(path: str) -> list[list[str]]:
    return list(csv.reader(open(path, newline=''), delimiter='\t'))


def load_stops(path: str) -> list[dict]:
    """db_extract.sh 의 db_ls.tsv → 정거장 dict 목록(refs: {system: [code…]}, std4: 표준데이터 4자리 역사 코드)"""
    out = []
    for r in read_tsv(path):
        d = dict(zip(LS_COLS, r))
        refs: dict[str, list[str]] = defaultdict(list)
        for x in (d['refs'] or '').split():
            k, v = x.split('=', 1)
            refs[k].append(v)
        d['refs'] = refs
        d['std4'] = {v.split('@')[0] for k in ('kric_station_std', 'korail_metro_station') for v in refs.get(k, [])}
        d['keys'] = {v for k in ('kric_station_std', 'korail_metro_station') for v in refs.get(k, [])}
        out.append(d)
    return out


class StopIndex:
    """이름·자료 키로 정거장을 찾는다. pick() 은 (후보 목록, 근거)를 돌려준다 — 후보가 1개일 때만 정거장 단위로 쓴다."""

    def __init__(self, stops: list[dict], operator: str | None = None, line_hints: dict[str, list[str]] | None = None):
        self.stops = stops
        self.operator = operator
        self.line_hints = line_hints or {}
        self.by_name: dict[str, list[dict]] = defaultdict(list)
        self.by_key: dict[str, list[dict]] = defaultdict(list)
        for d in stops:
            for n in {norm(d['station_name']), norm(d['ls_name'])}:
                if n:
                    self.by_name[n].append(d)
            for k in d['keys']:
                self.by_key[k].append(d)

    def pick(self, name: str, *, number: str | None = None, key: str | None = None, hint: str | None = None):
        if key and len(self.by_key.get(key, [])) == 1:
            return self.by_key[key], 'key'
        c = self.by_name.get(norm(name), [])
        if self.operator:
            c = [d for d in c if d['operator'] == self.operator] or c
        if len(c) > 1:   # 운영 중 여객 본선을 먼저(옛 선형·협궤·기지선·연결선·고속선 뒤로)
            op = [d for d in c if d['status'] == 'operating'
                  and not re.search(r'-(old|narrow|departure)$|depot|connecting|hsr', d['line_id'])]
            c = op or c
        if len(c) > 1 and number:
            m = [d for d in c if d['station_code'].upper() == number.upper()]
            if len(m) == 1:
                return m, 'number'
        if len(c) > 1 and key:
            m = [d for d in c if key.split('@')[0] in d['std4']]
            if len(m) == 1:
                return m, 'key4'
        if len(c) > 1 and hint in self.line_hints:
            m = [d for d in c if d['line_id'].removeprefix('line-') in self.line_hints[hint]]
            if len(m) == 1:
                return m, 'hint'
            c = m or c
        return c, 'name' if len(c) == 1 else ('none' if not c else 'ambiguous')


def api(method: str, path: str, body=None):
    r = urllib.request.Request(ADMIN + path, method=method,
                               data=json.dumps(body).encode() if body is not None else None,
                               headers={'content-type': 'application/json'})
    try:
        return json.load(urllib.request.urlopen(r))
    except urllib.error.HTTPError as e:
        if e.code == 404 and method == 'GET':
            return None
        print(e.code, e.read().decode()[:3000])
        raise


def get(entity_type: str, id_: str) -> dict | None:
    r = api('GET', f'{entity_type}/{id_}')
    return r['data'] if r and 'data' in r else r


NAME_KEYS = ('name', 'kind', 'lang', 'valid_from', 'valid_to', 'source_id', 'note')
REF_KEYS = ('system', 'code', 'label', 'is_primary', 'source_id', 'note')


def names_of(rec: dict) -> list[dict]:
    """읽은 개체의 별칭을 갱신용 모양으로(배열 칸은 통째로 바뀌므로 기존 항목을 함께 보낸다)"""
    return [{k: n.get(k) for k in NAME_KEYS if k in n} for n in rec.get('names', [])]


def refs_of(rec: dict) -> list[dict]:
    return [{k: r.get(k) for k in REF_KEYS if k in r} for r in rec.get('external_refs', [])]


def submit(title: str, rationale: str, ops: list[dict], apply: bool, approve: bool = True) -> str | None:
    """변경 묶음을 만들고 승인한다(도메인 적용기 — 검증 통과해야 반영). apply=False 면 개수만 출력.
    approve=False 면 묶음만 만들어 검수 대기로 둔다(언론 근거뿐인 값 등 — 사용자가 관리 앱에서 승인)."""
    print(f'{title}: op {len(ops)}')
    if not apply or not ops:
        return None
    cs = api('POST', 'changesets', {'title': title, 'rationale': rationale, 'ops': ops})
    cid = (cs.get('data') or cs)['id']
    if not approve:
        print('  ', cid, '검수 대기(승인하지 않음)')
        return cid
    r = api('POST', f'changesets/{cid}/approve', {})
    r = r.get('data') or r
    print('  ', cid, r.get('status'), len(r.get('results', [])))
    return cid
