"""받아 둔 공공데이터 파일(CSV)을 외부 기준 자료 스냅샷 형식으로 — 2026-12-04.

ext-load(--from-raw)는 `docs/raw-open-api/results/<날>/<제공처>/<데이터셋 id>.json`({메타…, rows: [...]})만 읽는다.
API 로 받지 않고 공공데이터포털에서 내려받은 파일을 같은 형식으로 바꿔 그 자리에 둔다(행은 그대로 — 칸 이름·값을 바꾸지 않는다).
글자 인코딩은 UTF-8 로 읽어 보고 깨지면 cp949.
사용: python3 tools/api-snapshot/file_to_snapshot.py <CSV> <데이터셋 id> <이름> [--source <src-id>] [--date YYYY-MM-DD] [--url <자료 쪽>]
"""
import csv
import datetime as dt
import json
import os
import sys

args = sys.argv[1:]
opt = {}
for k in ('--source', '--date', '--url'):
    if k in args:
        i = args.index(k)
        opt[k] = args[i + 1]
        del args[i:i + 2]
path, ds, name = args
raw = open(path, 'rb').read()
for enc in ('utf-8-sig', 'cp949'):
    try:
        text = raw.decode(enc)
        break
    except UnicodeDecodeError:
        continue
rows = list(csv.DictReader(text.splitlines(True)))
day = opt.get('--date') or dt.date.today().isoformat()
out_dir = os.path.join(os.path.dirname(__file__), '..', '..', 'docs', 'raw-open-api', 'results', day, 'data_go_kr')
os.makedirs(out_dir, exist_ok=True)
out = os.path.join(out_dir, f'{ds}.json')
snap = {
    'endpoint_id': ds, 'name_ko': name, 'provider': 'data_go_kr', 'doc_url': opt.get('--url'), 'source_id': opt.get('--source'),
    'fetched_at': dt.datetime.fromtimestamp(os.path.getmtime(path)).astimezone().isoformat(timespec='seconds'),
    'from_file': os.path.basename(path), 'encoding': enc, 'row_count': len(rows), 'rows': rows,
}
with open(out, 'w', encoding='utf-8') as f:
    json.dump(snap, f, ensure_ascii=False)
print(out, len(rows), '행', enc)
