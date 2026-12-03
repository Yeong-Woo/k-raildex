"""양산선 개통 묶음을 검수 대기(draft)로 미리 만든다 — 2026-12-04(todo-261204 4절 W-6 결정: 전부 넣고 발표 값은 빈칸).

승인하지 않는다. 개통 발표(고시·운영기관·양산시)가 나오면 관리 앱 변경 묶음 화면에서 아래 빈칸을 채운 뒤 승인한다:
  - 철도 노선 line-yangsan 개통일(opened)·운영기관(operators)·그 출처
  - 정거장 7곳의 개통일(opened)·역번호(station_code)
  - 계획 plan-yangsan-line 단계 이력 "개통"(날짜·출처가 있어야 넣을 수 있어 이 묶음에는 없다 — 발표 출처로 추가)
  - 새 운행 노선 svc-yangsan 의 출처(지금은 계획 고시 출처만)
사용: python3 yangsan_opening_draft_2026_12_04.py [--apply]   — --apply 여도 승인하지 않고 검수 대기로만 둔다
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
LINE = 'line-yangsan'
STOPS = ['ls-yangsan--nopo', 'ls-yangsan--sasong', 'ls-yangsan--naesong', 'ls-yangsan--city-hall', 'ls-yangsan--jungang',
         'ls-yangsan--singi', 'ls-yangsan--bukjeong']
GOSI = 'src-gosi-molit-2015-137-yangsan'

ops = [{'op': 'update', 'entity_type': 'line', 'id': LINE, 'data': {'status': 'operating'}}]
ops += [{'op': 'update', 'entity_type': 'line_station', 'id': ls, 'data': {'status': 'operating'}} for ls in STOPS]
if not get('service', 'svc-yangsan'):
    ops.append({'op': 'create', 'entity_type': 'service', 'data': {
        'id': 'svc-yangsan', 'name_ko': '양산선', 'kind': 'metro', 'status': 'operating', 'train_class_id': 'tc-metro',
        'description': '노포~북정 도시철도 양산선(경전철). 개통 발표 뒤 승인 — 개통일·운영기관·역번호는 발표로 채운다',
        'lines': [LINE], 'checked_at': '2026-12-04',
        'stop_patterns': [{'code': 'local', 'name_ko': '완행', 'type': 'local', 'stops': STOPS}],
        'sources': [{'source_id': GOSI, 'field': None, 'locator': None, 'note': '노선·정거장(기본계획 고시) — 개통 출처는 발표 뒤 추가'}],
    }})
submit('양산선 개통(검수 대기 — 개통 발표 뒤 빈칸을 채워 승인)',
       'todo-261204 4절 W-6(2026-12-04 결정): 개통 묶음을 미리 만들어 둔다. 빈칸: 개통일·운영기관·역번호·단계 이력 "개통"·운행 노선 개통 출처. '
       '발표 확인은 사용자가 물을 때(관보 색인·감시 키워드 양산선).', ops, APPLY, approve=False)
