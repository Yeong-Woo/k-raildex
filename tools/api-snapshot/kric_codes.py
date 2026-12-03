"""레일포털 「KRIC_운영기관_역사_코드정보」 엑셀(운영기관·선·역 코드표) 읽기 — 추가 라이브러리 없이(zip + XML).

파일: docs/raw-open-api/KRIC_운영기관_역사_코드정보_<날짜>.xlsx (가장 새 것). 올린 파일은 신뢰하지 않는 자료 — 값만 읽는다.
"""
import glob
import os
import re
import zipfile

RAW = os.path.join(os.path.dirname(__file__), '..', '..', 'docs', 'raw-open-api')
COLS = ('RAIL_OPR_ISTT_CD', 'RAIL_OPR_ISTT_NM', 'LN_CD', 'LN_NM', 'STIN_CD', 'STIN_NM')


def code_file():
    files = sorted(glob.glob(os.path.join(RAW, 'KRIC_운영기관_역사_코드정보_*.xlsx')))
    if not files:
        raise SystemExit('docs/raw-open-api/KRIC_운영기관_역사_코드정보_*.xlsx 가 없음')
    return files[-1]


def read_codes(path=None):
    """[{RAIL_OPR_ISTT_CD, RAIL_OPR_ISTT_NM, LN_CD, LN_NM, STIN_CD, STIN_NM}]"""
    z = zipfile.ZipFile(path or code_file())
    ss = [''.join(re.findall(r'<t[^>]*>([^<]*)</t>', x)) for x in re.findall(r'<si>(.*?)</si>', z.read('xl/sharedStrings.xml').decode(), re.S)]
    rows = []
    for r in re.findall(r'<row [^>]*>(.*?)</row>', z.read('xl/worksheets/sheet1.xml').decode(), re.S):
        cells = {}
        for col, attr, body in re.findall(r'<c r="([A-Z]+)\d+"([^>]*?)(?:/>|>(.*?)</c>)', r, re.S):
            v = re.search(r'<v>([^<]*)</v>', body or '')
            v = v.group(1) if v else ''
            cells[col] = ss[int(v)] if 't="s"' in attr and v else v
        rows.append([cells.get(c, '') for c in 'ABCDEF'])
    assert tuple(rows[0]) == COLS, rows[0]
    return [dict(zip(COLS, r)) for r in rows[1:] if r[0]]


if __name__ == '__main__':
    from collections import Counter
    rows = read_codes()
    print(os.path.basename(code_file()), '역', len(rows))
    pairs = Counter((r['RAIL_OPR_ISTT_CD'], r['RAIL_OPR_ISTT_NM'], r['LN_CD'], r['LN_NM']) for r in rows)
    for (o, on, l, ln), n in sorted(pairs.items()):
        print(f'  {o:3} {on:16} {l:4} {ln:14} {n}')
