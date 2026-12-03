"""레일포털(KRIC) 역 단위 API 보관 — 코드표의 역마다 부른다(2026-12-03 사용자 지시).

코드표 = docs/raw-open-api/KRIC_운영기관_역사_코드정보_<날짜>.xlsx (운영기관·선·역 코드 1,300여 행).
받는 것:
  kric-station-transfer-info   역사별 환승정보             역마다 1번
  kric-station-timetable       역사별 운행시각표           역 × 요일(7 토요일·8 평일·9 휴일)
  kric-subway-timetable        열차별 운행시각표           역 × 요일 — 기본으로는 받지 않음(--only 로만, review-261203-2 Q174:
                               역사별·급행판과 같은 내용이라 2026-12-03 다음 분기부터 뺌)
  kric-subway-timetable-exp    열차별 운행시각표(급행)     역 × 요일
저장: docs/raw-open-api/results/<받은 날>/kric/<API id>.json (rows 의 각 행에 부른 매개변수 `_params`).
호출이 1만 번을 넘어 오래 걸린다 — 끊겨도 이어 받는다: 진행 기록 `<API id>.progress.jsonl`(한 줄 = 호출 하나)을 쌓고, 다시 돌리면 한 것은 건너뛴다.
끝날 때(또는 멈출 때) 진행 기록을 합쳐 JSON 을 만들고 README 를 다시 쓴다. 키는 관리 API 서버에만 있다.

사용: python3 tools/api-snapshot/kric_by_station.py [--date YYYY-MM-DD] [--only <id>[,<id>]] [--limit N]
"""
import datetime as dt
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from kric_codes import code_file, read_codes  # noqa: E402
from snapshot import ROOT, call, get, write_readme  # noqa: E402  (snapshot 은 __main__ 일 때만 돈다)

DAYS = ('8', '7', '9')
TARGETS = {
    'kric-station-transfer-info': False,
    'kric-station-timetable': True,
    'kric-subway-timetable': True,
    'kric-subway-timetable-exp': True,
}
# 기본으로는 받지 않는 것(--only 로 고르면 받는다)
OPTIONAL = {'kric-subway-timetable'}
# 자료 없음은 오류가 아니다(03). 그 밖의 코드는 멈출 사유일 수 있어 연달아 나오면 그 API 를 멈춘다
NO_DATA = {'03'}
STOP_AFTER_ERRORS = 15


def main():
    day = sys.argv[sys.argv.index('--date') + 1] if '--date' in sys.argv else dt.date.today().isoformat()
    only = set(sys.argv[sys.argv.index('--only') + 1].split(',')) if '--only' in sys.argv else None
    limit = int(sys.argv[sys.argv.index('--limit') + 1]) if '--limit' in sys.argv else None
    # 코드표에는 같은 역이 두 번 적힌 행이 있다(운영기관·선·역 코드가 같은 행) — 한 번만 부른다
    seen, codes = set(), []
    for c in read_codes():
        k = (c['RAIL_OPR_ISTT_CD'], c['LN_CD'], c['STIN_CD'])
        if k not in seen:
            seen.add(k)
            codes.append(c)
    out = os.path.join(ROOT, day, 'kric')
    os.makedirs(out, exist_ok=True)
    summary = []
    for eid, by_day in TARGETS.items():
        if (only and eid not in only) or (not only and eid in OPTIONAL):
            continue
        ep = get(f'/endpoints/{eid}')
        prog = os.path.join(out, eid + '.progress.jsonl')
        done = {}
        if os.path.exists(prog):
            for line in open(prog, encoding='utf-8'):
                r = json.loads(line)
                done[r['key']] = r
        jobs = [(c, d) for c in codes for d in (DAYS if by_day else (None,))]
        n_call, errors_in_row, stopped = 0, 0, None
        with open(prog, 'a', encoding='utf-8') as f:
            for c, d in jobs:
                key = '|'.join([c['RAIL_OPR_ISTT_CD'], c['LN_CD'], c['STIN_CD']] + ([d] if d else []))
                if key in done and not done[key].get('error'):
                    continue
                if limit is not None and n_call >= limit:
                    stopped = f'--limit {limit}'
                    break
                params = {'railOprIsttCd': c['RAIL_OPR_ISTT_CD'], 'lnCd': c['LN_CD'], 'stinCd': c['STIN_CD'], **({'dayCd': d} if d else {})}
                r = call(eid, params)
                n_call += 1
                code = str(r.get('result_code') or '')
                ok = bool(r.get('ok')) or code in NO_DATA
                rec = {'key': key, 'params': params, 'stin_nm': c['STIN_NM'], 'code': code, 'rows': (r.get('rows') or []) if ok else []}
                if not ok:
                    rec['error'] = f"{code} {r.get('result_message') or ''}".strip()[:160]
                    errors_in_row += 1
                else:
                    errors_in_row = 0
                done[key] = rec
                f.write(json.dumps(rec, ensure_ascii=False) + '\n')
                f.flush()
                if n_call % 200 == 0:
                    print(f'  {eid} {len([1 for x in done.values() if not x.get("error")])}/{len(jobs)}', flush=True)
                if errors_in_row >= STOP_AFTER_ERRORS:
                    stopped = f'오류가 {STOP_AFTER_ERRORS}번 이어짐: {rec["error"]}'
                    break
                time.sleep(0.12)
        good = [x for x in done.values() if not x.get('error')]
        rows = [{'_params': x['params'], '_stin_nm': x['stin_nm'], **row} for x in good for row in x['rows']]
        bad = [x for x in done.values() if x.get('error')]
        complete = len(good) == len(jobs)
        with open(os.path.join(out, eid + '.json'), 'w', encoding='utf-8') as f:
            json.dump({'endpoint_id': eid, 'name_ko': ep['name_ko'], 'provider': 'kric', 'base_url': ep['base_url'], 'doc_url': ep.get('doc_url'),
                       'fetched_at': dt.datetime.now().astimezone().isoformat(timespec='seconds'), 'code_table': os.path.basename(code_file()),
                       'complete': complete, 'calls_total': len(jobs), 'calls_done': len(good), 'calls_no_data': len([x for x in good if not x['rows']]),
                       'errors': [{'key': x['key'], 'error': x['error']} for x in bad][:200], 'row_count': len(rows), 'rows': rows}, f, ensure_ascii=False)
        line = (eid, ep['name_ko'], len(rows), len(good), len(jobs), len([x for x in good if not x['rows']]), len(bad), stopped)
        summary.append(line)
        print(f'{eid:30} 행 {len(rows):>8}  호출 {len(good)}/{len(jobs)}  자료 없음 {line[5]}  오류 {len(bad)}  {stopped or ""}', flush=True)
    write_readme(day)


if __name__ == '__main__':
    main()
