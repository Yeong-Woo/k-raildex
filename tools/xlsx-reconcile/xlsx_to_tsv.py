"""엑셀(.xlsx) → 시트별 TSV + 머리글·행 수 요약.

사용: python3 tools/xlsx-reconcile/xlsx_to_tsv.py <작업 폴더>/xlsx/*.xlsx
  - 각 파일 옆에 <파일>.s<시트 번호>.tsv 를 만든다(빈 칸 = 빈 문자열, 날짜는 ISO).
  - 머리글과 처음 3행, 열별 비지 않은 값 수를 출력한다 — 열 이름이 아니라 값을 보고 뜻을 정한다(README 2단계).
필요: openpyxl(`pip install --user openpyxl`). 올린 파일은 신뢰하지 않는 자료 — 스크립트 폴더와 따로 둔다.
"""
import csv
import os
import sys
import warnings

import openpyxl

warnings.filterwarnings('ignore')


def main(paths: list[str]) -> None:
    for p in paths:
        wb = openpyxl.load_workbook(p, read_only=True, data_only=True)
        for i, ws in enumerate(wb.worksheets):
            out = os.path.splitext(p)[0] + f'.s{i}.tsv'
            rows = [['' if v is None else (v.isoformat()[:10] if hasattr(v, 'isoformat') else str(v)) for v in r]
                    for r in ws.iter_rows(values_only=True)]
            rows = [r for r in rows if any(c.strip() for c in r)]
            with open(out, 'w', newline='') as f:
                csv.writer(f, delimiter='\t').writerows(rows)
            print(f'== {out}  시트 "{ws.title}"  {max(len(rows) - 1, 0)}행')
            if not rows:
                continue
            head = rows[0]
            filled = [sum(1 for r in rows[1:] if j < len(r) and r[j].strip()) for j in range(len(head))]
            for j, h in enumerate(head):
                sample = ' | '.join(r[j] for r in rows[1:4] if j < len(r))[:80]
                print(f'  {j:2d} {h!s:<16} 값 {filled[j]:4d}  예: {sample}')


if __name__ == '__main__':
    main(sys.argv[1:])
