"""2026-12-02 차량 형식(ST-40)·누리로 등급(ST-41) 등록. 출처 = 2026.11.1 KTX·일반열차 시간표.

사용: python3 tools/xlsx-reconcile/examples/rolling_stock_models_2026_12_02.py [--apply] [--nuriro]
  --nuriro: 누리로 등급(등급 구분 미확인 — 0079 배포 뒤에만)
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from reconcile_lib import get, submit  # noqa: E402

APPLY = '--apply' in sys.argv
TODAY = '2026-12-02'
KTX = 'src-korail-timetable-ktx-2026-11-01'
GEN = 'src-korail-timetable-general-2026-11-01'
RAT = '2026-12-02 사용자 결정 ST-40·ST-41(docs/design/service-timetable-redesign.md)'

MODELS = [
    ('rsm-ktx', 'KTX', [], '시간표 편성 표기 "KTX". 1세대(KTX-I) 차량을 가리키는지는 출처로 확인하지 않았다'),
    ('rsm-ktx-sancheon', 'KTX-산천', ['KTX산천', 'KTX_산천'], None),
    ('rsm-ktx-cheongryong', 'KTX-청룡', [], None),
    ('rsm-ktx-eum', 'KTX-이음', [], None),
]
ops = []
for rid, name, raws, note in MODELS:
    if get('rolling_stock_model', rid):
        continue
    ops.append({'op': 'create', 'entity_type': 'rolling_stock_model', 'data': {
        'id': rid, 'name_ko': name, 'operator_id': 'op-korail', 'status': 'active', 'checked_at': TODAY,
        'provenance_note': note,
        'sources': [{'source_id': KTX, 'field': None, 'locator': '각 시트 "편성" 열', 'note': None}],
        'names': [{'name': r, 'kind': 'source_raw', 'lang': 'ko', 'source_id': KTX, 'note': 'KTX 시간표 편성 열의 표기 변형'} for r in raws],
    }})
submit('차량 형식 등록(KTX 시간표 편성)', RAT + '. 도입일·최고 속도는 미확인(비움)', ops, APPLY)

if '--nuriro' in sys.argv and not get('train_class', 'tc-nuriro'):
    submit('누리로 등급 등록(등급 구분 미확인)', RAT + '. 공식 근거를 찾지 못해 등급 구분(tier)은 비움(0079)', [{
        'op': 'create', 'entity_type': 'train_class', 'data': {
            'id': 'tc-nuriro', 'name_ko': '누리로', 'tier': None, 'status': 'active', 'checked_at': TODAY,
            'provenance_note': '2026-12-02 검색 — 코레일 공식 등급 안내를 찾지 못함(제3자 요금표뿐). 등급 구분 미확인',
            'sources': [{'source_id': GEN, 'field': None, 'locator': '열차종별 "누리로"(48열차)', 'note': None}],
        }}], APPLY)
