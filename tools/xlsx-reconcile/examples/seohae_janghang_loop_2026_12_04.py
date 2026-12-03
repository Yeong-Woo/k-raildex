"""새 운행 노선 "서해·장항선 순환" + 순환 정차 패턴 2개 + 열차번호대 연결 — 2026-12-04(todo-261204 2절 결정).

- 열차 1241~1246(2026-11-01 일반열차 시간표, ITX-마음): 홍성 → 합덕 → 인주 → 안중 → (평택선) → 평택 → 천안 → 아산 → … → 삽교 → 홍성 과 그 반대.
  시간표의 방향(홀수 상행·짝수 하행)을 패턴 방향으로 쓴다. 정차 정거장은 시간표 판 tte-korail-korail-intercity-20261101 그대로.
- 이름 "서해·장항선 순환"은 공식 명칭이 아니다(사용자 결정 이름 — 기사·시간표에 공식 명칭 없음). 코레일 자료에서 공식 표기를 찾으면 바꾼다.
- 출처: 시간표(주) + 당진신문 2024-10-26 기사(보조, 한국철도공사 운영계획·ITX-마음·상하행 각 3회).
- 열차번호대 tnr-itx-maum-pyeongtaek-loop 의 운행 노선을 새 운행 노선 하나로 바꾼다 → 수집기가 다시 넣을 때 주 운행 노선이 된다(build.ts 규칙).
사용: python3 seohae_janghang_loop_2026_12_04.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SVC = 'svc-seohae-janghang-loop'
TT = 'src-korail-timetable-general-2026-11-01'
NEWS = {
    'id': 'src-news-idjnews-seohae-2024-10-26', 'group_id': 'sg-media', 'type': 'news', 'publisher': '당진신문',
    'title': '베일 벗은 서해선..서화성까지 51분, 평택역까지 40분 (당진신문, 2024-10-26)',
    'url': 'https://www.idjnews.kr/news/articleView.html?idxno=206518', 'published': {'value': '2024-10-26', 'precision': 'day'},
    'license': '언론 기사 (인용·출처 표시)', 'license_class': 'restricted', 'attribution': '당진신문 2024-10-26',
    'retrieved_at': '2026-12-04', 'checked_at': '2026-12-04', 'refresh': 'once', 'review_status': 'unverified',
    'note': '한국철도공사 열차 운영계획 — 홍성~합덕~인주~안중~평택~천안~…~홍성 순환열차, ITX-마음, 상·하행 각 3회. 공식 명칭은 기사에 없음("순환열차")',
}
UP = ['ls-seohae-hongseong-seohwaseong--hongseong', 'ls-seohae-hongseong-seohwaseong--hapdeok', 'ls-seohae-hongseong-seohwaseong--inju',
      'ls-seohae-hongseong-seohwaseong--anjung', 'ls-gyeongbu--pyeongtaek', 'ls-gyeongbu--cheonan', 'ls-janghang--asan',
      'ls-janghang--onyangoncheon', 'ls-janghang--sillyewon', 'ls-janghang--yesan', 'ls-janghang--sapgyo', 'ls-janghang--hongseong']
DOWN = ['ls-janghang--hongseong', 'ls-janghang--sapgyo', 'ls-janghang--yesan', 'ls-janghang--sillyewon', 'ls-janghang--onyangoncheon',
        'ls-janghang--asan', 'ls-janghang--cheonan', 'ls-gyeongbu--pyeongtaek', 'ls-seohae-hongseong-seohwaseong--anjung',
        'ls-seohae-hongseong-seohwaseong--inju', 'ls-seohae-hongseong-seohwaseong--hapdeok', 'ls-seohae-hongseong-seohwaseong--hongseong']

ops = []
if not get('source', NEWS['id']):
    ops.append({'op': 'create', 'entity_type': 'source', 'data': NEWS})
if not get('service', SVC):
    ops.append({'op': 'create', 'entity_type': 'service', 'data': {
        'id': SVC, 'name_ko': '서해·장항선 순환', 'kind': 'intercity', 'status': 'operating', 'train_class_id': 'tc-itx-maum',
        'description': '홍성에서 서해선(합덕·인주·안중)·평택선·경부선(평택·천안)·장항선(아산~삽교)을 돌아 홍성으로 오는 순환 열차(ITX-마음). '
                       '이름은 도감이 붙인 것 — 공식 명칭 미확인',
        'checked_at': '2026-12-04',
        'lines': ['line-seohae-hongseong-seohwaseong', 'line-pyeongtaek', 'line-gyeongbu', 'line-janghang'],
        'stop_patterns': [
            {'code': 'loop-up', 'name_ko': '순환(홍성→안중→천안→홍성)', 'type': 'limited', 'is_loop': True, 'direction': 'up', 'stops': UP,
             'note': '열차 1241·1243·1245(2026-11-01 시간표)'},
            {'code': 'loop-down', 'name_ko': '순환(홍성→천안→안중→홍성)', 'type': 'limited', 'is_loop': True, 'direction': 'down', 'stops': DOWN,
             'note': '열차 1242·1244·1246(2026-11-01 시간표)'},
        ],
        'sources': [
            {'source_id': TT, 'field': None, 'locator': '열차 1241~1246', 'note': '정차 정거장·방향 = 시간표 그대로'},
            {'source_id': NEWS['id'], 'field': None, 'locator': None, 'note': '순환 운행(한국철도공사 운영계획) — 보조'},
        ],
    }})
tnr = get('train_number_range', 'tnr-itx-maum-pyeongtaek-loop')
if tnr['service_ids'] != [SVC]:
    ops.append({'op': 'update', 'entity_type': 'train_number_range', 'id': 'tnr-itx-maum-pyeongtaek-loop', 'data': {'service_ids': [SVC]}})
submit('새 운행 노선 서해·장항선 순환(순환 정차 패턴)', 'todo-261204 2절(2026-12-04 결정): "순환" 정차 패턴을 추가하고 서해선 순환 열차를 새 운행 노선으로.', ops, APPLY)
