"""외부 API 호출 결과 보관(분기에 한 번쯤) — 2026-12-03 사용자 지시.

등록된 외부 API(관리 앱 → 외부 API 카탈로그) 가운데 **목록 전체를 받을 수 있는 것**을 모두 받아
`docs/raw-open-api/results/<받은 날>/<제공처>/<API id>.json` 에 둔다(받을 때마다 새 날짜 폴더 — 옛 것은 남긴다).
- 대상: 공공데이터포털(TAGO 포함)·레일포털(KRIC)·서울 열린데이터 광장. 법제처·VWorld(검색형)는 대상이 아니다.
- 매개변수 없이 받는 목록형 + 코드 몇 개를 돌리면 전체가 되는 것(아래 SWEEP). 역·열차마다 불러야 하는 것(역별 시간표·환승·출구)은 받지 않는다.
- 호출은 관리 API(`/v1/admin/external/endpoints/:id/call`)를 거친다 — 키는 서버에만 있고 이 도구·결과물에는 들어가지 않는다.
- `docs/raw-open-api/` 는 git 에서 제외된 로컬 자료다.

사용: python3 tools/api-snapshot/snapshot.py [--plan] [--only <id>[,<id>…]] [--date YYYY-MM-DD]
  --plan  받지 않고 대상과 건수만 본다(쪽마다 1행씩 불러 전체 건수 확인)
"""
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from kric_codes import read_codes  # noqa: E402

API = os.environ.get('ADMIN_API', 'http://127.0.0.1:5101') + '/v1/admin/external'
ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'docs', 'raw-open-api', 'results')
PROVIDERS = ('data_go_kr', 'tago', 'kric', 'seoul_open')
PAGE_SIZE = 1000
MAX_PAGES = 600
TODAY = dt.date.today()


def get(path):
    return json.load(urllib.request.urlopen(API + path, timeout=60))


def call(eid, params):
    req = urllib.request.Request(f'{API}/endpoints/{eid}/call', data=json.dumps(params).encode(),
                                 headers={'content-type': 'application/json'}, method='POST')
    for attempt in range(3):
        try:
            return json.load(urllib.request.urlopen(req, timeout=120))
        except urllib.error.HTTPError as e:
            body = e.read().decode('utf-8', 'replace')[:300]
            return {'ok': False, 'result_message': f'HTTP {e.code} {body}', 'rows': [], 'page_info': None}
        except Exception as e:  # 시간 초과 등 — 잠깐 쉬고 다시
            err = str(e)
            time.sleep(2 * (attempt + 1))
    return {'ok': False, 'result_message': err, 'rows': [], 'page_info': None}


def fetch_all(ep, params, plan=False):
    """쪽을 끝까지 넘겨 행을 모은다. (rows, 전체 건수, 오류)"""
    pg = ep.get('paging') or {}
    p = dict(params)
    if pg.get('size_param'):
        p[pg['size_param']] = '1' if plan else str(min(PAGE_SIZE, int(p.get(pg['size_param'], PAGE_SIZE)) if plan else PAGE_SIZE))
    if pg.get('start_param'):   # 서울 열린데이터: 시작·끝 행
        p[pg['start_param']], p[pg['end_param']] = '1', '1' if plan else str(PAGE_SIZE)
    rows, total = [], None
    for _ in range(MAX_PAGES):
        r = call(ep['id'], p)
        if not r.get('ok'):
            return rows, total, f"{r.get('result_code') or ''} {r.get('result_message') or ''}".strip()[:200]
        if r.get('rows_truncated') or r.get('raw_truncated'):
            return rows, total, '응답이 잘림(쪽 크기를 줄일 것)'
        rows += r.get('rows') or []
        info = r.get('page_info') or {}
        total = info.get('total', total)
        if plan or not info.get('has_next') or not info.get('next_params'):
            break
        p = {**p, **info['next_params']}
        time.sleep(0.15)
    # 전체 건수를 주지 않는(0 으로 주는) API 는 받은 행 수로
    return rows, max(total or 0, len(rows)), None


def required(ep):
    pg = ep.get('paging') or {}
    skip = {pg.get('page_param'), pg.get('size_param'), pg.get('start_param'), pg.get('end_param')}
    return [x['name'] for x in ep.get('params', []) if x.get('required') and not x.get('fixed') and x['name'] not in skip]


def ymd(d):
    return d.strftime('%Y%m%d')


# 매개변수를 정해 줘야 하는 목록형: id → (ep, 앞서 받은 결과) → [(이름표, 매개변수)]
def sweep_kric_station_info(done):
    """레일포털 역 정보: 코드표(KRIC_운영기관_역사_코드정보)의 (운영기관, 선) 쌍마다 — 코드표가 없으면 노선 정보에서 본 쌍"""
    pairs = sorted({(r['RAIL_OPR_ISTT_CD'], r['LN_CD']) for r in KRIC_CODES}) or sorted(
        {(r.get('railOprIsttCd'), r.get('lnCd')) for r in done.get('kric-subway-route-info', []) if r.get('railOprIsttCd') and r.get('lnCd')})
    return [(f'{o}-{ln}', {'railOprIsttCd': o, 'lnCd': ln}) for o, ln in pairs]


def latest_day_with_data(eid, make, start, back):
    """start 부터 하루씩 거슬러 올라가 자료가 있는 첫 날(1행만 불러 확인). 없으면 start"""
    ep = {'id': eid, 'paging': None}
    for i in range(back):
        d = start - dt.timedelta(days=i)
        r = call(eid, {**make(d), 'numOfRows': '1'})
        rows = r.get('rows') or []
        if r.get('ok') and rows and ((r.get('page_info') or {}).get('total') or 0) > 0:
            return d
        time.sleep(0.1)
    return start


def run_day(d):
    return {'cond[run_ymd::GTE]': ymd(d), 'cond[run_ymd::LTE]': ymd(d)}


def sweep_day(eid, make, start, back):
    def f(done):
        d = latest_day_with_data(eid, make, start, back)
        return [(ymd(d), make(d))]
    return f


# 레일포털 노선 정보는 권역과 선 코드를 함께 줘야 한다(선 코드 없이는 "데이터 없음"). 선 코드는 코드표
# (docs/raw-open-api/KRIC_운영기관_역사_코드정보_*.xlsx)에서 얻고, 어느 권역인지는 코드표에 없어 권역마다 넣어 본다(자료가 있는 것만 남긴다)
KRIC_AREAS = ('01', '02', '03', '04', '05')
try:
    KRIC_CODES = read_codes()
except SystemExit:
    KRIC_CODES = []
KRIC_LINE_CODES = sorted({r['LN_CD'] for r in KRIC_CODES}) or ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A1', 'B1', 'D1', 'E1', 'G1', 'I1', 'I2',
                                                              'K1', 'K2', 'K4', 'K5', 'L1', 'M1', 'U1', 'UI', 'WS']

SWEEP = {
    'kric-subway-route-info': lambda done: [(f'{a}-{ln}', {'mreaWideCd': a, 'lnCd': ln}) for a in KRIC_AREAS for ln in KRIC_LINE_CODES],
    # 레일포털 역 정보: 노선 정보에서 나온 (운영기관, 선) 쌍마다
    'kric-station-info': sweep_kric_station_info,
    'seoul-open-subway-station': lambda done: [('all', {'service': 'SearchSTNBySubwayLineInfo'})],
    # TAGO 도시별 기차역: 도시 코드표의 코드마다
    'tago-train-city-stations': lambda done: [(str(r.get('citycode')), {'cityCode': str(r.get('citycode'))})
                                              for r in done.get('tago-train-city-codes', []) if r.get('citycode') is not None],
    # 코레일 운행 코드표: 코드 종류(명세의 type 값)
    'korail-run-codes': lambda done: [(t, {'cond[type::EQ]': t}) for t in RUN_CODE_TYPES],
    # 국토교통부 도시철도 노선: 운행일자 — 자료가 있는 가장 최근 날(받는 날부터 거슬러 60일)
    'molit-urban-railway-line': sweep_day('molit-urban-railway-line', lambda d: {'opr_ymd': ymd(d)}, TODAY, 60),
    # 코레일 열차운행 계획·실적: 날짜를 주지 않으면 전 기간이라 하루치만 — 자료가 있는 가장 최근 날
    'korail-run-plan': sweep_day('korail-run-plan', run_day, TODAY, 10),
    'korail-run-info': sweep_day('korail-run-info', run_day, TODAY - dt.timedelta(days=1), 10),
}
RUN_CODE_TYPES = ('mrnt_cd',)   # 아래에서 카탈로그 메모로 덮어쓴다
ORDER_FIRST = ('tago-train-city-codes', 'kric-subway-route-info')   # 다른 API 의 매개변수가 되는 것 먼저


def main():
    global RUN_CODE_TYPES
    plan = '--plan' in sys.argv
    only = set(sys.argv[sys.argv.index('--only') + 1].split(',')) if '--only' in sys.argv else None
    day = sys.argv[sys.argv.index('--date') + 1] if '--date' in sys.argv else TODAY.isoformat()
    eps = get('/endpoints?limit=500')
    eps = [e for e in eps.get('items', eps) if e['provider'] in PROVIDERS]
    # 코레일 코드 종류: 카탈로그 매개변수 설명에 적힌 값들
    for e in eps:
        if e['id'] == 'korail-run-codes':
            for prm in e['params']:
                if prm['name'] == 'cond[type::EQ]' and prm.get('options'):
                    RUN_CODE_TYPES = tuple(o['value'] if isinstance(o, dict) else o for o in prm['options'])
    eps.sort(key=lambda e: (e['id'] not in ORDER_FIRST, e['provider'], e['id']))
    out_dir = os.path.join(ROOT, day)
    done, report = {}, []
    for ep in eps:
        if only and ep['id'] not in only and ep['id'] not in ORDER_FIRST:
            continue
        if ep['id'] in SWEEP:
            runs = SWEEP[ep['id']](done)
        elif required(ep):
            report.append((ep, None, None, '받지 않음 — 역·열차 등을 지정해야 하는 API'))
            continue
        else:
            runs = [('all', {})]
        rows, total, errors, parts = [], 0, [], []
        for label, params in runs:
            r, t, err = fetch_all(ep, params, plan)
            for x in r:
                if len(runs) > 1:
                    x = {'_params': params, **x}
                rows.append(x)
            total += t or 0
            if ep['id'] == 'kric-subway-route-info' and not r and not err:
                continue   # 자료가 없는 (권역, 선) 후보
            parts.append({'label': label, 'params': params, 'rows': t if plan else len(r), **({'error': err} if err else {})})
            if err:
                errors.append(f'{label}: {err}')
        done[ep['id']] = rows
        if only and ep['id'] not in only:
            continue
        if not plan:
            d = os.path.join(out_dir, ep['provider'])
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, ep['id'] + '.json'), 'w', encoding='utf-8') as f:
                json.dump({'endpoint_id': ep['id'], 'name_ko': ep['name_ko'], 'provider': ep['provider'], 'base_url': ep['base_url'],
                           'doc_url': ep.get('doc_url'), 'source_id': ep.get('source_id'), 'fetched_at': dt.datetime.now().astimezone().isoformat(timespec='seconds'),
                           'calls': parts, 'row_count': len(rows), 'rows': rows}, f, ensure_ascii=False, indent=1)
        report.append((ep, total if plan else len(rows), len(runs), '; '.join(errors) or None))
        print(f"{ep['provider']:11} {ep['id']:45} {'건수' if plan else '행'} {total if plan else len(rows):>7}  호출 {len(runs):>3}  {'; '.join(errors)[:90]}", flush=True)
    if plan:
        return
    skipped = [(ep['provider'], ep['id'], ep['name_ko'], note) for ep, n, calls, note in report if n is None]
    write_readme(day, skipped if not only else None)
    print('저장:', os.path.normpath(out_dir))


def write_readme(day, skipped=None):
    """받은 날 폴더의 JSON 을 훑어 README 를 다시 쓴다"""
    import glob
    out_dir = os.path.join(ROOT, day)
    path = os.path.join(out_dir, 'README.md')
    keep = ''
    if skipped is None and os.path.exists(path):   # 받지 않은 API 표는 앞서 쓴 것을 남긴다
        old = open(path, encoding='utf-8').read()
        i = old.find('## 받지 않은 API')
        keep = old[i:].rstrip() + '\n' if i >= 0 else ''
    lines = [f'# 외부 API 호출 결과 — {day}', '',
             '`tools/api-snapshot/` 의 도구가 관리 API 를 거쳐 받은 것(`snapshot.py` = 목록 전체, `kric_by_station.py` = 레일포털 역 단위).',
             '파일 = `<제공처>/<API id>.json` — `rows` 가 응답의 행 전체. 여러 번 부른 것은 행마다 `_params`(부른 매개변수). 인증키는 들어 있지 않다.', '',
             '| 제공처 | API id | 이름 | 행 | 호출 | 받은 때 | 비고 |', '| --- | --- | --- | ---: | ---: | --- | --- |']
    import gzip
    files = sorted(glob.glob(os.path.join(out_dir, '*', '*.json')) + glob.glob(os.path.join(out_dir, '*', '*.json.gz')))
    for f in files:
        d = json.load(gzip.open(f, 'rt', encoding='utf-8') if f.endswith('.gz') else open(f, encoding='utf-8'))
        calls = d.get('calls_done') if 'calls_done' in d else len(d.get('calls') or [])
        note = []
        if 'calls_total' in d:
            note.append(f"역 단위 — 호출 {d['calls_done']}/{d['calls_total']}, 자료 없음 {d['calls_no_data']}" + ('' if d.get('complete') else ' (**덜 받음**)'))
            if d.get('errors'):
                note.append(f"오류 {len(d['errors'])}")
        else:
            errs = [c for c in d.get('calls') or [] if c.get('error')]
            if errs:
                note.append(f'오류 {len(errs)}')
        lines.append(f"| {d['provider']} | `{d['endpoint_id']}` | {d['name_ko']} | {d['row_count']} | {calls} | {d['fetched_at'][:16]} | {'; '.join(note)} |")
    lines.append('')
    if skipped:
        lines += ['## 받지 않은 API', '', '| 제공처 | API id | 이름 | 사유 |', '| --- | --- | --- | --- |']
        lines += [f'| {p} | `{i}` | {n} | {why} |' for p, i, n, why in sorted(skipped)]
        lines.append('')
    with open(path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + keep)


if __name__ == '__main__':
    main()
