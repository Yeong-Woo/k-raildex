"""2026-12-01 운행 노선 재편(ST-1·ST-22·ST-28~ST-30): 간선 등급별·수서발 운행 노선 → 노선축 운행 노선.

  일반열차 = 2026.11.1 일반열차 시간표 시트 15 + ITX-청춘(경춘선), KTX = 2026.11.1 KTX 시간표 시트 9.
  옛 운행 노선은 merge_service 로 합친다(철도 노선·출처·번호대 연결 등은 옮기고 정차 패턴은 버리며 리다이렉트 없음).
  운행 노선 대응표(service_source_route)도 함께: 시간표 시트·코레일 운행정보 노선코드·서울교통공사 호선 → 운행 노선.

사용: python3 tools/xlsx-reconcile/examples/service_restructure_2026_12_01.py [--apply]
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from reconcile_lib import get, refs_of, submit  # noqa: E402

APPLY = '--apply' in sys.argv
TODAY = '2026-12-01'
SRC_KTX = 'src-korail-timetable-ktx-2026-11-01'
SRC_GEN = 'src-korail-timetable-general-2026-11-01'
SRC_OPS = 'src-korail-metro-train-ops-2026-05-31'
SRC_SEOUL = 'src-seoul-metro-timetable-2026-09-14'
RAT = '2026-12-01 사용자 결정 ST-1·ST-22·ST-28~ST-30(docs/design/service-timetable-redesign.md): 간선 운행 노선 = KTX / 일반열차 × 노선축(코레일 시간표 시트)'

SOURCES = [
    {'id': SRC_KTX, 'title': 'KTX 시간표(2026. 11. 1. 개정) — 한국철도공사', 'publisher': '한국철도공사', 'type': 'dataset_file',
     'license': '미확인 — 사용자가 올린 엑셀(한국철도공사 열차운임/시간표 자료실 자료로 보임)', 'license_class': 'unknown',
     'published': {'value': '2026-11-01', 'precision': 'day'}, 'data_as_of': '2026-11-01', 'retrieved_at': TODAY,
     'refresh': 'on_event', 'dataset_key': 'korail_ktx_timetable', 'checked_at': TODAY,
     'note': '시트 9 = 노선축(경부선·경전선·동해선(서울~포항)·호남선·전라선·강릉선·중앙선·동해선(부전-강릉)·중부내륙선). 열차 행 × 정거장 열, 편성(차량 형식)·비고(운행 요일). 00:00:00 = 정차하지 않음. 수서발 포함(SR 통합)'},
    {'id': SRC_GEN, 'title': '일반열차 시간표(2026. 11. 1. 개정) — 한국철도공사', 'publisher': '한국철도공사', 'type': 'dataset_file',
     'license': '미확인 — 사용자가 올린 엑셀(한국철도공사 열차운임/시간표 자료실 자료로 보임)', 'license_class': 'unknown',
     'published': {'value': '2026-11-01', 'precision': 'day'}, 'data_as_of': '2026-11-01', 'retrieved_at': TODAY,
     'refresh': 'on_event', 'dataset_key': 'korail_intercity_timetable', 'checked_at': TODAY,
     'note': '시트 15 = 노선축(경부·호남·전라·장항·중앙·경전·충북·목포보성·동해·대구·영동·태백·경북·교외·서해선) + 보는방법. 정거장 행 × 열차 열, 열차종별(등급)·비고(운행 요일), 칸 글자 "충북선 경유". 열차 91개가 시트 둘 이상에 걸침'},
    {'id': SRC_OPS, 'title': '한국철도공사_도시광역철도운행정보(2026년 5월 말)', 'publisher': '한국철도공사', 'type': 'dataset_file',
     'license': '미확인 — 사용자가 올린 엑셀(공공데이터포털 파일 이름 형식)', 'license_class': 'unknown',
     'data_as_of': '2026-05-31', 'retrieved_at': TODAY, 'refresh': 'on_event', 'dataset_key': 'korail_metro_ops', 'checked_at': TODAY,
     'note': '18.4만 행, 열차 5,606(열차번호·요일구분). 열 "노선번호" = 노선코드(I4101 등) — 운행 노선이 아니라 코레일 노선 묶음(I4101 에 1호선·대경선 열차, I4106 일산선 = 3호선 오금~대화)'},
    {'id': SRC_SEOUL, 'title': '서울교통공사_서울 도시철도 열차운행시각표(2026-09-14, 공공데이터포털 15098251)', 'publisher': '서울교통공사',
     'type': 'dataset_file', 'url': 'https://www.data.go.kr/data/15098251/fileData.do', 'license': '이용허락범위 제한 없음',
     'license_class': 'open', 'data_as_of': '2026-09-14', 'retrieved_at': TODAY, 'refresh': 'on_event',
     'dataset_key': 'seoul_metro_timetable', 'checked_at': TODAY,
     'note': '파일 서울교통공사_도시철도열차운행시각표_20260914.csv(32.7MB, cp949). 1~9호선 42.3만 행, 열차(호선·주중주말·열차코드) 12,565. 1호선은 코레일 구간·K 열차 포함'},
]

# 새 운행 노선: id → (이름, 종류, 노선(만들 때), 출처, 대응표 [(dataset_key, source_code, label)], 합칠 옛 운행 노선)
GEN = 'korail_intercity_timetable'
KTX = 'korail_ktx_timetable'
NEW = {
    'svc-gyeongbu': ('경부선', ['svc-mugunghwa-gyeongbu', 'svc-itx-saemaeul-gyeongbu', 'svc-itx-maum-gyeongbu']),
    'svc-honam': ('호남선', ['svc-mugunghwa-honam', 'svc-itx-saemaeul-honam', 'svc-itx-maum-honam']),
    'svc-jeolla': ('전라선', ['svc-mugunghwa-jeolla', 'svc-itx-saemaeul-jeolla', 'svc-itx-maum-jeolla']),
    'svc-janghang': ('장항선', ['svc-mugunghwa-janghang', 'svc-saemaeul-janghang', 'svc-itx-maum-janghang']),
    'svc-jungang': ('중앙선', ['svc-mugunghwa-jungang', 'svc-itx-maum-jungang']),
    'svc-gyeongjeon': ('경전선', ['svc-mugunghwa-gyeongjeon', 'svc-saemaeul-gyeongjeon', 'svc-itx-saemaeul-gyeongjeon', 'svc-itx-maum-gyeongjeon']),
    'svc-chungbuk': ('충북선', ['svc-mugunghwa-chungbuk', 'svc-itx-maum-chungbuk']),
    'svc-mokpo-boseong': ('목포보성선', ['svc-mugunghwa-mokpo-boseong', 'svc-saemaeul-mokpo-boseong']),
    'svc-donghae': ('동해선', ['svc-mugunghwa-donghae', 'svc-itx-maum-donghae', 'svc-nuriro-donghae']),
    'svc-daegu': ('대구선', ['svc-mugunghwa-daegu', 'svc-itx-maum-daegu', 'svc-nuriro-daegu']),
    'svc-yeongdong': ('영동선', ['svc-mugunghwa-yeongdong', 'svc-itx-maum-yeongdong', 'svc-nuriro-yeongdong']),
    'svc-taebaek': ('태백선', ['svc-mugunghwa-taebaek', 'svc-itx-maum-taebaek']),
    'svc-gyeongbuk': ('경북선', ['svc-mugunghwa-gyeongbuk']),
    'svc-gyoeoe': ('교외선', ['svc-mugunghwa-gyoeoe']),
    'svc-seohae': ('서해선', ['svc-itx-maum-seohae', 'svc-itx-maum-pyeongtaek-loop']),
    'svc-gyeongchun': ('경춘선', ['svc-itx-cheongchun-gyeongchun']),
}
# KTX: 기존 운행 노선에 수서발을 합치고, 동해선 둘은 새로
KTX_SHEET = {
    'svc-ktx-gyeongbu': '경부선', 'svc-ktx-gyeongjeon': '경전선', 'svc-ktx-honam': '호남선', 'svc-ktx-jeolla': '전라선',
    'svc-ktx-gangneung': '강릉선', 'svc-ktx-jungang': '중앙선', 'svc-ktx-jungbunaeryuk': '중부내륙선',
    'svc-ktx-donghae': '동해선(서울~포항)', 'svc-ktx-donghae-bujeon': '동해선(부전-강릉)',
}
KTX_MERGE = {
    'svc-ktx-gyeongbu': ['svc-ktx-suseo-gyeongbu'], 'svc-ktx-gyeongjeon': ['svc-ktx-suseo-gyeongjeon'],
    'svc-ktx-honam': ['svc-ktx-suseo-honam'], 'svc-ktx-jeolla': ['svc-ktx-suseo-jeolla'],
    'svc-ktx-donghae': ['svc-ktx-suseo-donghae'],
}
KTX_NEW = {
    'svc-ktx-donghae': ('KTX 동해선(서울~포항)', ['line-gyeongbu', 'line-gyeongbu-hsr', 'line-donghae']),
    'svc-ktx-donghae-bujeon': ('KTX 동해선(부전-강릉)', ['line-donghae', 'line-samcheok', 'line-yeongdong']),
}
# 광역·도시 운행 노선 대응표: 코레일 운행정보 노선코드(후보 여럿 가능 — I4101 = 1호선·대경선) · 서울교통공사 호선
OPS = 'korail_metro_ops'
OPS_MAP = [
    ('I1101', '경인선', 'svc-sudogwon-1'), ('I4101', '경부선', 'svc-sudogwon-1'), ('I4101', '경부선', 'svc-daegu-daegyeong'),
    ('I4102', '경원선', 'svc-sudogwon-1'), ('I4103', '안산과천선', 'svc-sudogwon-4'), ('I4106', '일산선', 'svc-sudogwon-3'),
    ('I28K1', '수인분당선', 'svc-sudogwon-suinbundang'), ('I4108', '경의중앙선', 'svc-sudogwon-gyeonguijungang'),
    ('I41K2', '경춘선', 'svc-sudogwon-gyeongchun'), ('I41K5', '경강선', 'svc-sudogwon-gyeonggang'),
    ('I41WS', '서해선', 'svc-sudogwon-seohae'), ('I26K6', '동해선', 'svc-busan-donghae'), ('I27K7', '대경선', 'svc-daegu-daegyeong'),
]
SEOUL = 'seoul_metro_timetable'
SEOUL_MAP = [(str(n), f'{n}호선', f'svc-sudogwon-{n}') for n in range(1, 10)]


def src_link(sid, note=None):
    return {'source_id': sid, 'field': None, 'locator': None, 'note': note}


ops = []
for s in SOURCES:
    if get('source', s['id']) is None:
        ops.append({'op': 'create', 'entity_type': 'source', 'data': {**s, 'group_id': 'sg-korail' if 'korail' in s['id'] else 'sg-operators'}})
submit('운행 노선 재편 출처 등록(코레일 시간표·운행정보·서울교통공사 시각표)', RAT, ops, APPLY)

# 1) 새 운행 노선 만들기(일반 16 · KTX 동해선 2)
ops = []
for sid, (name, _) in NEW.items():
    if get('service', sid):
        continue
    is_cc = sid == 'svc-gyeongchun'
    ops.append({'op': 'create', 'entity_type': 'service', 'data': {
        'id': sid, 'name_ko': name, 'kind': 'intercity', 'status': 'operating', 'lines': [],
        'description': ('한국철도공사 일반열차 ITX-청춘(경춘선 축) — ITX-청춘 열차시각표 단위(ST-22)' if is_cc else
                        f'한국철도공사 일반열차(ITX-새마을·ITX-마음·새마을호·무궁화호 등) {name} 축 — 2026. 11. 1. 일반열차 시간표의 시트 단위(ST-1·ST-22). 등급은 열차마다'),
        'checked_at': TODAY,
        'sources': [src_link('src-korail-timetable-itx-cheongchun-2026-02-28' if is_cc else SRC_GEN, '운행 노선 = 시간표 단위(ST-22)')],
        'source_routes': ([] if is_cc else [{'dataset_key': GEN, 'source_code': name, 'label': f'시트 "{name}"'}]),
    }})
for sid, (name, lines) in KTX_NEW.items():
    if get('service', sid):
        continue
    ops.append({'op': 'create', 'entity_type': 'service', 'data': {
        'id': sid, 'name_ko': name, 'kind': 'high_speed', 'status': 'operating', 'lines': lines,
        'description': f'한국철도공사 KTX {KTX_SHEET[sid]} — 2026. 11. 1. KTX 시간표의 시트 단위(ST-22)',
        'checked_at': TODAY, 'sources': [src_link(SRC_KTX, '운행 노선 = 시간표 시트(ST-22)')],
    }})
submit('노선축 운행 노선 만들기(일반열차 16 · KTX 동해선 2)', RAT, ops, APPLY)

# 2) 옛 운행 노선 합치기(정차 패턴은 버림, 리다이렉트 없음)
ops = []
for into, olds in list(NEW.items()) + [(k, (None, v)) for k, v in KTX_MERGE.items()]:
    for old in olds[1]:
        if get('service', old):
            ops.append({'op': 'merge_service', 'entity_type': 'service', 'id': old, 'into_id': into,
                        'reason': f'운행 노선 재편(ST-28) → {into}'})
submit('등급별·수서발 운행 노선을 노선축 운행 노선으로 병합', RAT + '. 옛 운행 노선의 정차 패턴은 버리고(ST-30) 리다이렉트는 두지 않는다(ST-28)', ops, APPLY)

# 3) KTX 운행 노선 정리: 이름·설명·출처·대응표, 등급은 열차마다(간선 train_class_id 비움), KTX 경부선에서 동해선(포항) 노선 빼기
ops = []
for sid, sheet in KTX_SHEET.items():
    sv = get('service', sid)
    if not sv:
        continue
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in sv['sources']]
    if not any(x['source_id'] == SRC_KTX for x in srcs):
        srcs.append(src_link(SRC_KTX, '운행 노선 = 시간표 시트(ST-22)'))
    routes = [r for r in sv.get('source_routes', []) if r['dataset_key'] != KTX] + [{'dataset_key': KTX, 'source_code': sheet, 'label': f'시트 "{sheet}"'}]
    data = {'train_class_id': None, 'sources': srcs, 'source_routes': routes}
    # KTX 경부선의 동해선(포항) 노선은 정차 패턴(포항 포함)이 열차 자료로 대체될 때 뺀다(V-H05 — 2026-12-01 보류)
    ops.append({'op': 'update', 'entity_type': 'service', 'id': sid, 'data': data})
submit('KTX 노선축 운행 노선 정리(대응표·출처, 등급은 열차마다)', RAT + '. KTX 경부선의 포항 열차는 KTX 동해선(서울~포항) 시트로 나뉜다 — 노선 정리는 정차 패턴 대체 때', ops, APPLY)

# 4) 광역·도시 운행 노선 대응표(코레일 운행정보·서울교통공사 시각표)
ops = []
want = {}
for code, label, sid in OPS_MAP:
    want.setdefault(sid, []).append((OPS, code, label, SRC_OPS))
for code, label, sid in SEOUL_MAP:
    want.setdefault(sid, []).append((SEOUL, code, label, SRC_SEOUL))
for sid, items in want.items():
    sv = get('service', sid)
    if not sv:
        print('운행 노선 없음', sid)
        continue
    have = {(r['dataset_key'], r['source_code']) for r in sv.get('source_routes', [])}
    add = [{'dataset_key': d, 'source_code': c, 'label': lb} for d, c, lb, _ in items if (d, c) not in have]
    if not add:
        continue
    srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in sv['sources']]
    for _, _, _, s in items:
        if not any(x['source_id'] == s and x['field'] == 'source_routes' for x in srcs):
            srcs.append({'source_id': s, 'field': 'source_routes', 'locator': None, 'note': '운행 노선 대응표(ST-15)'})
    ops.append({'op': 'update', 'entity_type': 'service', 'id': sid,
                'data': {'source_routes': sv.get('source_routes', []) + add, 'sources': srcs}})
submit('광역·도시 운행 노선 대응표(코레일 운행정보 노선코드·서울교통공사 호선)', RAT + '. 대응표는 수집기가 열차 운행을 운행 노선에 배정할 때 쓴다(ST-15 — I4101 은 1호선·대경선 후보 둘)', ops, APPLY)
_ = refs_of
