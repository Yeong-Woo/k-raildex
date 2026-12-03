"""품질 검증(QA 2026-12-03)에서 근거가 분명한 데이터 정정 — todo-qa-261203 B7.

바로 반영(공식 출처·기존 결정·표기 정리):
  D-1  대구 2호선 개통일 2012-09-19(사월~영남대 연장일) → 2005-10-18(문양~사월). 건설교통부 보도자료(2005-10-18).
  D-5  대전 1호선 역번호 1~22 → 101~122. 전국도시철도역사정보표준데이터(2026-06-30)의 역번호(이미 붙어 있는 자료 키와 같은 값).
  D-7  한자 칸의 중국어 간체 3건 비움(2026-11-29 결정 — 중국어 표기는 이미 외국어 표기 zh-Hans 에 있다).
  D-11 호남고속선의 고막원·임성리 정거장 상태 operating → under_construction(2단계 미개통 — 국가철도공단 고속철도 사업현황).
  D-13 공개되는 메모·설명에서 내부 식별자·옛 파일 이름·등록 작업 기록을 걷어 냄(사실은 그대로).
  W-1  역 그룹 영문 이름 끝의 " Station" 떼기(다른 역 그룹의 표기 형식에 맞춤).
검수 대기(위키 근거뿐):
  D-5  경원선 왕십리 역번호 K210(분당선과 중복) → K116. 위키 세 곳이 일치하고 응봉 K115·청량리 K117 사이 번호지만 공식 자료를 찾지 못함.
사용: python3 qa_clear_fixes_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SRC_KEYS = ('source_id', 'field', 'locator', 'note')


def srcs_of(rec):
    return [{k: x.get(k) for k in SRC_KEYS} for x in rec.get('sources', [])]


ops = []

# ---------------------------------------------------------------- D-1 대구 2호선 개통일
MOCT = {'id': 'src-moct-press-2005-10-18-daegu-2-open', 'group_id': 'sg-molit-press', 'type': 'press_release',
        'title': '대구지하철 2호선(문양-사월) 개통 (건설교통부 보도자료, 2005-10-18)',
        'publisher': '건설교통부 생활교통본부 도시철도팀',
        'url': 'https://epts.kdi.re.kr/archive/frwdHist/view2?EPIC_NUM=76696',
        'license': '공공저작물 (출처 표시)', 'license_class': 'unknown',
        'attribution': '건설교통부 보도자료 2005-10-18 (KDI 경제정책 시계열서비스 수록)',
        'published': {'value': '2005-10-18', 'precision': 'day'}, 'retrieved_at': '2026-12-03', 'checked_at': '2026-12-03',
        'refresh': 'once', 'review_status': 'unverified',
        'note': '건설교통부는 10월 18일 대구지하철 2호선 전 구간(문양역~사월역, 29.0km, 26개 역)을 개통. 1996-12-19 착공'}
if not get('source', MOCT['id']):
    ops.append({'op': 'create', 'entity_type': 'source', 'data': MOCT})
for et, eid in (('service', 'svc-daegu-2'), ('line', 'line-daegu-2')):
    cur = get(et, eid)
    assert cur['opened'] == {'value': '2012-09-19', 'precision': 'day'}, cur['opened']
    ops.append({'op': 'update', 'entity_type': et, 'id': eid, 'data': {
        'opened': {'value': '2005-10-18', 'precision': 'day'},
        'sources': srcs_of(cur) + [{'source_id': MOCT['id'], 'field': 'opened', 'locator': None,
                                    'note': '문양~사월 개통. 2012-09-19 는 사월~영남대 연장 개통일'}]}})

# ---------------------------------------------------------------- D-5 대전 1호선 역번호(표준데이터)
STD = 'src-kric-station-std'
DJ = ['panam', 'sinheung-daejeon', 'dae-dong', 'daejeon', 'jungangno-daejeon', 'jung-gu-office', 'seodaejeon-negeori', 'oryong',
      'yongmun-daejeon', 'tanbang', 'city-hall-daejeon', 'government-complex-daejeon', 'galma', 'wolpyeong', 'gapcheon',
      'yuseong-spa', 'guam-daejeon', 'national-cemetery', 'world-cup-stadium-daejeon', 'noeun', 'jijok', 'banseok']
for i, slug in enumerate(DJ, start=1):
    cur = get('line_station', f'ls-daejeon-1--{slug}')
    key = [r['code'] for r in cur['external_refs'] if r['system'] == 'kric_station_std']
    assert cur['station_code'] == str(i) and key == [f'{100 + i}@S3001'], (slug, cur['station_code'], key)
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': cur['id'], 'data': {
        'station_code': str(100 + i),
        'sources': srcs_of(cur) + [{'source_id': STD, 'field': 'station_code',
                                    'locator': f'역번호 {100 + i} · 노선번호 S3001', 'note': None}]}})

# ---------------------------------------------------------------- D-7 한자 칸의 중국어 간체
for sid, han in (('stn-seoul', '首尔'), ('stn-seoul-national-univ-venture-town', '首尔大学创投城'),
                 ('stn-seoul-regional-office-of-millitary-manpower', '首尔地方兵务厅')):
    cur = get('station', sid)
    assert cur['name_hanja'] == han, (sid, cur['name_hanja'])
    ops.append({'op': 'update', 'entity_type': 'station', 'id': sid, 'data': {'name_hanja': None}})

# ---------------------------------------------------------------- W-1 영문 이름의 " Station"
for sid in ('stn-daegu', 'stn-gwangjusongjeong', 'stn-administration-complex', 'stn-busan', 'stn-dongdaegu', 'stn-seoul',
            'stn-paradise-city', 'stn-incheon-airport-terminal-1', 'stn-long-term-parking', 'stn-water-park', 'stn-yongyu'):
    cur = get('station', sid)
    en = cur['name_en']
    assert en.endswith(' Station'), (sid, en)
    op = next((o for o in ops if o.get('id') == sid), None)
    if op:
        op['data']['name_en'] = en[:-len(' Station')]
    else:
        ops.append({'op': 'update', 'entity_type': 'station', 'id': sid, 'data': {'name_en': en[:-len(' Station')]}})

# ---------------------------------------------------------------- D-11 호남고속선 2단계 정거장 상태
for lsid in ('ls-honam-hsr--gomagwon', 'ls-honam-hsr--imseong-ri'):
    cur = get('line_station', lsid)
    assert cur['status'] == 'operating', (lsid, cur['status'])
    ops.append({'op': 'update', 'entity_type': 'line_station', 'id': lsid, 'data': {
        'status': 'under_construction',
        'sources': srcs_of(cur) + [{'source_id': 'src-kr-project-status-hsr', 'field': 'status', 'locator': None,
                                    'note': '호남고속철도 2단계(고막원~임성리) 시행 중 — 호남고속선 정거장으로는 미개통(호남선 정거장은 영업 중)'}]}})

# ---------------------------------------------------------------- D-13 공개 문구의 내부 식별자·옛 파일 이름
SRT_NOTE = '통합 전 체계. SRT 는 2026-09-01 코레일·SR 통합으로 운행 종료. 같은 번호대를 이후 수서발 KTX 가 사용'
# (종류, id, 칸, 지금 글에 들어 있어야 하는 조각, 새 글 — None 은 비움)
TEXTS = [
    ('train_number_range', 'tnr-arex-local', 'note', 'tnr-arex-local-irregular',
     '범위 2001~2202 → 2001~2282 로 확장(운행정보 A2203~A2282 78편 서울↔인천공항2터미널). 2352 등 변칙 착발은 따로 둔 번호대. 출고 짝수 F2002~F2150, 입고 홀수 G2031~G2199(나무위키)'),
    ('train_number_range', 'tnr-everline', 'note', 'tnr-prefix-y',
     '약호 EVER → Y, 범위 101~512 → 101~494 로 정정(운행정보 2026-06 Y101~Y494 394편). 코레일 회송 약호 Y(객화차 연결 출고)와 문자가 같으나 운영자가 다름. 주말·공휴일 101~434(나무위키)'),
    ('train_number_range', 'tnr-gimpo-goldline', 'note', 'tnr-gimpo-goldline-yangchon',
     "범위 1~518 → 2004~2515 로 정정. 운행정보 2026-06 2004~2515 344편이 전부 구래↔김포공항(천의 자리 2 = 구래 착발; 나무위키 설명 '양촌 2###, 구래 3###'과 반대). 양촌 착발은 3001~3517(따로 둔 번호대). 약호 GMP 는 나무위키 표기(운행정보 파일에는 약호 없음, 미확인)"),
    ('train_number_range', 'tnr-itx-cheongchun-weekday', 'note', 'services.yaml',
     'ITX-청춘은 수도권 전철 경춘선(광역전철)과 다른 일반열차다'),
    ('train_number_range', 'tnr-k-bundang-express', 'note', 'tnr-k-bundang-express-6400',
     '2026-06 운행정보에 열차 없음 — 분당선 급행은 K6401~K6414 로 운행(6400 번호대 참조). 폐지·번호 이동 여부 미확인'),
    ('train_number_range', 'tnr-k-bundang-express-6400', 'note', 'round-6',
     '나무위키 기준으로는 6400 대 = 수인선 구간 일반이나, 2026-06 운행정보에서 이 번호대는 분당선 급행 K6401~K6414 14편(왕십리·청량리↔고색, 평일)만 쓴다. 수인선 구간 일반은 K6700·K6900 대'),
    ('train_number_range', 'tnr-k-suin-express', 'note', 'tnr-k-suin-express-6800',
     '2026-06 운행정보에 열차 없음 — 수인선 구간 급행은 K6801~K6810 으로 운행. 번호 이동 여부 미확인'),
    ('train_number_range', 'tnr-ktx-donghae-seoul', 'note', 'services.yaml', '과거 230번대는 광명 착발에 쓰였다'),
    ('train_number_range', 'tnr-ktx-donghae-suseo', 'note', 'svc-ktx-suseo-donghae', '통합 전 SRT 동해선 390번대(2023-09-01~2026-08-31)'),
    ('train_number_range', 'tnr-ktx-extra', 'note', 'tnr-intercity-extra', '비정기. 일반열차 임시 4XXX 와 번호 공간 공유'),
    ('train_number_range', 'tnr-ktx-gyeongbu-seoul-1', 'note', 'tc-ktx',
     '중간 결번 있음. 2026-11-01 개정 예고분 포함 표기. 열차 등급(KTX/KTX-산천/KTX-청룡)은 번호대로 구분되지 않아 KTX 하나로 묶음'),
    ('train_number_range', 'tnr-ktx-gyeongbu-suseo', 'note', 'svc-ktx-suseo-gyeongbu',
     '2026-09-01 코레일·SR 통합 후 수서발 KTX. 310~311·375·380 은 구포 경유. 통합 전 같은 번호대는 SRT 경부선'),
    ('train_number_range', 'tnr-ktx-honam-seodaejeon-yongsan', 'note', 'line-honam-hsr',
     '서대전·김제·장성 경유 열차(463~464 포함) 혼재. 호남선 재래선 경유라 호남고속선과 무관한 구간이 있음'),
    ('train_number_range', 'tnr-ktx-honam-suseo', 'note', 'svc-ktx-suseo-honam', '통합 전 SRT 호남선 600번대(광주송정)·650번대(목포)'),
    ('train_number_range', 'tnr-nuriro-yeongdong', 'note', 'train-classes.yaml', None),
    ('train_number_range', 'tnr-s-2-sinjeong-dorimcheon', 'note', 'tnr-s-2-depot',
     '운행정보 2026-06 5902(까치산→도림천)·5907(도림천→까치산) 평일·토요일+공휴일 각 1편. 나무위키는 5901~5946 을 신정기지 회송으로 적어 같은 번호 공간 — 영업 여부는 운행정보 기준'),
    ('train_number_range', 'tnr-s-3', 'note', 'tnr-k-3',
     '범위 3001~3432 → 3001~3434(운행정보 S3434 평일). 운행정보 3701~3709(토·공휴일 대화↔삼송 등)는 코레일 소속 K3701~K3709 로 코레일 3호선 번호대에 든다. 주말·공휴일 3001~3361, 지축기지 F39XX/G39XX, 수서기지 F58XX~F59XX/G59XX 회송(나무위키)'),
    ('train_number_range', 'tnr-s-4-oido', 'note', 'tnr-k-4-gwacheon-ansan',
     '범위 4505~4799 → 4504~4799(운행정보 S4504 휴일 오이도→불암산 1편). 같은 숫자 K4501~K4504 는 코레일 소속 — 서울교통공사 파일은 약호를 적지 않아 4422·4426·4442·4446·4469·4487·4495·4501~4504 가 숫자만 보이나 코레일 파일에서는 K 약호(K4400 대 급행·일반 혼재, K4501~K4504). 시흥기지 F45XX~F47XX/G45XX~G47XX, 창동기지 F49XX/G49XX 회송(나무위키)'),
    ('train_number_range', 'tnr-saemaeul-gyeongjeon', 'note', 'tc-saemaeul', None),
    ('train_number_range', 'tnr-saemaeul-janghang', 'note', 'tc-saemaeul', '새마을호(개조 객차, 2018-05-01~) — ITX-새마을과 다른 등급'),
    ('train_number_range', 'tnr-srt-donghae', 'note', 'svc-srt-*', SRT_NOTE),
    ('train_number_range', 'tnr-srt-gyeongbu', 'note', 'svc-srt-*', SRT_NOTE),
    ('train_number_range', 'tnr-srt-gyeongjeon', 'note', 'svc-srt-*', SRT_NOTE),
    ('train_number_range', 'tnr-srt-honam-gwangju', 'note', 'svc-srt-*', SRT_NOTE),
    ('train_number_range', 'tnr-srt-honam-mokpo', 'note', 'svc-srt-*', SRT_NOTE),
    ('train_number_range', 'tnr-srt-jeolla', 'note', 'svc-srt-*', SRT_NOTE),
    ('train_number_range', 'tnr-srt-dongtan', 'note', 'svc-srt-honam',
     '2016~2023년 동탄 착발 열차 번호대(문서 변천사). 어느 운행 노선(경부·호남)에 속했는지는 문서에 없음 — 확인 필요'),
    ('train_number_range', 'tnr-tourist-trains', 'note', 'train-classes.yaml', None),
    ('train_number_range', 'tnr-u-line', 'note', 'tnr-prefix-u',
     '약호 ULRT → U, 범위 101~539 → 1~440 으로 정정(운행정보 2026-06 U001~U440 440편, 평일 439행·토+공휴일 354행, 0 채움 3자리 표기). 코레일 임시 전동열차 약호 U 와 문자가 같으나 운영자가 다름'),
    ('train_class', 'tc-tonggeun', 'description', 'tc-metro',
     '동차형 통일호를 이어받은 한국철도공사의 디젤동차 통근 등급(전동열차와 별개). 경원선 동두천~연천 구간은 2023-12-16 수도권 전철 1호선 연천 연장으로 대체되었고, 마지막 운행 구간 광주선 광주송정~광주 운행이 2023-12-18 끝나며 후속 등급 없이 폐지되었다.'),
    ('train_class', 'tc-srt', 'description', 'svc-ktx-suseo-*',
     '에스알(SR) 운영 수서발 고속열차 등급(2016-12-09~2026-08-31). 2026-09-01 코레일·SR 통합으로 KTX 로 통합되어 폐지. 수서발 열차는 KTX 등급으로 이어진다.'),
    ('train_class', 'tc-ktx', 'description', 'rolling-stock-numbers.yaml',
     '한국철도공사 고속열차 등급. 투입 차량은 KTX-1(100000호대)·KTX-산천(110000~140000호대)·KTX-청룡(EMU-320, 160000·180000호대). 2026-09-01 코레일·SR 통합으로 수서발 고속열차(구 SRT)도 이 등급으로 운행.'),
    ('rolling_stock_range', 'rsn-korail-200000', 'note', 'train-classes.yaml', None),
    ('rolling_stock_range', 'rsn-korail-120000', 'note', 'svc-srt-*',
     'SR 발주·SRT 운행분(2016-12-09 개통 ~ 2026-08-31). 코레일·SR 통합(2026-09-01)으로 코레일 편성번호 체계(1C3)에 편입'),
    ('rolling_stock_range', 'rsn-korail-368000', 'note', 'services.yaml',
     '차적 분류는 광역철도차량(3)이지만 열차 등급은 ITX-청춘(일반열차)이며 수도권 전철 경춘선 전동차가 아니다'),
    ('rolling_stock_range', 'rsn-korail-393000', 'note', 'services.yaml', None),
]
for et, eid, field, marker, new in TEXTS:
    cur = get(et, eid)
    assert marker in (cur[field] or ''), (eid, marker, cur[field])
    ops.append({'op': 'update', 'entity_type': et, 'id': eid, 'data': {field: new}})

submit('품질 검증 정정: 대구 2호선 개통일·대전 1호선 역번호·호남고속선 2단계 정거장 상태·표기 정리',
       'QA 2026-12-03(todo-qa-261203 B7): D-1(건설교통부 보도자료 2005-10-18)·D-5(표준데이터 역번호)·D-7(한자 칸의 간체 비움, 2026-11-29 결정)·'
       'D-11(국가철도공단 사업현황 — 2단계 미개통)·D-13(공개 문구의 내부 식별자·옛 파일 이름 제거)·W-1(영문 이름 형식).',
       ops, APPLY)

# ---------------------------------------------------------------- D-5 경원선 왕십리 K116 — 위키 근거뿐이라 검수 대기
cur = get('line_station', 'ls-gyeongwon--wangsimni')
assert cur['station_code'] == 'K210', cur['station_code']
submit('경원선 왕십리 역번호 K210 → K116(위키 근거, 검수 대기)',
       'QA D-5(2026-12-03): 분당선 왕십리와 같은 K210 이 들어 있다. 위키백과·리브레위키·나무위키 모두 경의·중앙선 K116(응봉 K115·청량리 K117 사이). '
       '공식 자료(코레일 노선도 등)를 찾지 못해 승인하지 않고 올린다.',
       [{'op': 'update', 'entity_type': 'line_station', 'id': cur['id'], 'data': {
           'station_code': 'K116',
           'sources': srcs_of(cur) + [{'source_id': 'src-wikipedia-ko', 'field': 'station_code', 'locator': '왕십리역',
                                       'note': '경의·중앙선 K116, 수인·분당선 K210(리브레위키·나무위키도 같음)'}]}}],
       APPLY, approve=False)
