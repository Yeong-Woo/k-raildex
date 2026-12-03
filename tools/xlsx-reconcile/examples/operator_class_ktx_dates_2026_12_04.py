"""운영기관 설립일·정식 명칭, 열차 등급 시작일, KTX 운행 노선 첫 운행일 — 2026-12-04(todo-261204 3절 결정).

결정: 설립일 = 법인 설립일, 정식 명칭 = 법인 등기 명칭, 등급 시작일 = 그 이름으로 처음 운행한 날, KTX = 그 운행 노선의 첫 운행일.
근거는 2026-12-04 조사에서 실제로 연 공식 자료(DART 감사보고서 주석·운영기관 누리집 연혁·알리오·클린아이·코레일 보도자료)만. 빈 칸만 채운다.
넣지 않은 것(보고): 김포골드라인에스알에스 설립일(공시 없음), 서울시메트로9호선 정식 명칭(주식회사 표기 미확인),
우이신설경전철운영 정식 명칭(2026-03-27 상호변경 등기 — (주)우진메트로우이신설, 이름 자체가 바뀜 → 질문), 대구교통공사 명칭 변경일,
KTX 동해선(서울~포항) 첫 운행일(2015-03-31 "일부열차 운행 계획"과 2015-04-02 개통이 갈림), 전동열차 시작일(불분명).
사용: python3 operator_class_ktx_dates_2026_12_04.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
DAY = '2026-12-04'
COMMON = {'retrieved_at': DAY, 'checked_at': DAY, 'review_status': 'unverified'}


def page(sid, group, publisher, title, url, refresh='yearly', note=None):
    return {**COMMON, 'id': sid, 'group_id': group, 'type': 'official_page', 'publisher': publisher, 'title': title, 'url': url,
            'license': '운영기관 누리집 (출처 표시)', 'license_class': 'restricted', 'attribution': f'{publisher} 누리집', 'refresh': refresh, 'note': note}


def dart(sid, company, rcp):
    return {**COMMON, 'id': sid, 'group_id': 'sg-operators', 'type': 'report', 'publisher': f'{company} (금융감독원 전자공시시스템)',
            'title': f'{company} 감사보고서(2025.12) — 주석 일반사항 (DART)', 'url': f'https://dart.fss.or.kr/dsaf001/main.do?rcpNo={rcp}',
            'license': '전자공시 공시서류 (출처 표시)', 'license_class': 'restricted', 'attribution': f'{company} 감사보고서, 금융감독원 전자공시시스템',
            'refresh': 'yearly', 'note': '주석 "일반사항"의 회사 설립일'}


S = {
    'korail_hist': page('src-korail-history', 'sg-korail', '한국철도공사', '공사연혁 (한국철도공사 누리집)',
                        'https://info.korail.com/info/contents.do?key=717'),
    'maum': {**COMMON, 'id': 'src-korail-press-2023-08-25-itx-maum', 'group_id': 'sg-korail', 'type': 'press_release', 'publisher': '한국철도공사',
             'title': "친환경 신형열차 'ITX-마음' 신고합니다! (한국철도공사 보도자료, 2023-08-25)",
             'url': 'https://info.korail.com/info/selectBbsNttView.do?key=911&bbsNo=199&nttNo=19552', 'published': {'value': '2023-08-25', 'precision': 'day'},
             'license': '한국철도공사 보도자료 (출처 표시)', 'license_class': 'restricted', 'attribution': '한국철도공사 2023-08-25', 'refresh': 'once',
             'note': '9월 1일부터 운행 — 경부선 4회, 호남선 4회, 전라선 4회, 태백선 2회'},
    'ktx18': {**COMMON, 'id': 'src-korail-press-2022-03-31-ktx-18th', 'group_id': 'sg-korail', 'type': 'press_release', 'publisher': '한국철도공사',
              'title': 'KTX 개통 18주년 (한국철도공사 보도자료, 2022-03-31)',
              'url': 'https://info.korail.com/info/selectBbsNttView.do?bbsNo=199&key=911&nttNo=15583', 'published': {'value': '2022-03-31', 'precision': 'day'},
              'license': '한국철도공사 보도자료 (출처 표시)', 'license_class': 'restricted', 'attribution': '한국철도공사 2022-03-31', 'refresh': 'once',
              'note': '"2004년 경부선(서울~부산)과 호남선(용산~목포) 운행을 시작으로"'},
    'airport': dart('src-dart-airport-railroad-2025', '공항철도 주식회사', '20260402002459'),
    'bglrt': dart('src-dart-busan-gimhae-lrt-2025', '부산-김해경전철 주식회사', '20260403003403'),
    'gtxa': dart('src-dart-gtx-a-operation-2025', '지티엑스에이운영 주식회사', '20260331000591'),
    'neo': dart('src-dart-neotrans-2025', '네오트랜스주식회사', '20260331000794'),
    'sillim': dart('src-dart-sillim-lrt-2025', '남서울경전철 주식회사', '20260330000662'),
    'everline': dart('src-dart-yongin-everline-operation-2025', '용인에버라인운영 주식회사', '20260402003869'),
    'yongin': dart('src-dart-yongin-lrt-2025', '용인경량전철주식회사', '20260331001740'),
    'humetro': page('src-humetro-purpose', 'sg-operators', '부산교통공사', '설립목적 (부산교통공사 누리집)',
                    'http://www2.humetro.busan.kr/homepage/manage/page/subLocation.do?menu_no=1001060201', note='"설립일 2006년 1월 1일", 「부산교통공사 설치 조례」'),
    'daegu': page('src-cleaneye-daegu-transit', 'sg-mois', '행정안전부 클린아이 잡플러스', '대구교통공사 기관정보 (클린아이 잡플러스)',
                  'https://job.cleaneye.go.kr/user/ypCareersData.do?empyear=2025&ypEntId=2007100229&entSeq=000009', note='"설립일 1995년 11월 20일"'),
    'namyangju': page('src-cleaneye-namyangju-urban', 'sg-mois', '행정안전부 클린아이 잡플러스', '남양주도시공사 기관정보 (클린아이 잡플러스)',
                      'https://job.cleaneye.go.kr/user/ypCareersData.do?empyear=2025&ypEntId=2008000001&entSeq=000045'),
    'djtc': page('src-djtc-history', 'sg-operators', '대전교통공사', '주요발자취 (대전교통공사 누리집)', 'https://www.djtc.kr/kor/page.do?menuIdx=386',
                 note='"2005 01.01. 도시철도공사 설립 / 설립등기", 2022-01-01 대전교통공사 출범'),
    'grtc': page('src-grtc-history', 'sg-operators', '광주교통공사', '공사연혁 (광주교통공사 누리집)', 'https://www.grtc.co.kr/subway/historyView',
                 note='"2002 … 광주광역시도시철도공사 창립 11월"(월까지), "2023 광주교통공사 출범 9월"'),
    'ictr': page('src-ictr-summary', 'sg-operators', '인천교통공사', '개요 (인천교통공사 누리집)', 'https://www.ictr.or.kr/main/introduction/status/summary.jsp',
                 note='"설립일 : 1998년 4월 15일"'),
    'seoul': page('src-seoulmetro-history', 'sg-operators', '서울교통공사', '개요 및 연혁 (서울교통공사 누리집)',
                  'http://www.seoulmetro.co.kr/kr/page.do?menuIdx=512', note="\"'17.05.31. 서울교통공사 출범\""),
    'metro9': page('src-metro9-history', 'sg-operators', '서울시메트로9호선', '회사소개 연혁 (서울시메트로9호선 누리집)', 'https://www.metro9.co.kr/kor/sub05_01.do',
                   note='"2004. 12 사업시행법인(서울시메트로9호선)설립"'),
    'ulrt': page('src-ulrt-history', 'sg-operators', '의정부경량전철', '회사 연혁 (의정부경량전철 누리집)',
                 'https://www.ulrt.co.kr/doc/contents/company/uline_history.php', note='2018 "10.25 의정부경량전철㈜ 법인 설립"'),
    'uiline': page('src-ui-line-history', 'sg-operators', '우이신설경전철 운영사', '운영사 연혁 (우이신설선 누리집)',
                   'https://www.ui-line.com/html/comIntro/comIntro01/comIntro_01_03.php', note='연혁 그림 company_management04.png — 2016-12-01 설립, 2026-03-27 상호변경 등기'),
    'alio': page('src-alio-organ-info', 'sg-other-public', '기획재정부 공공기관 경영정보 공개시스템(알리오)', '공공기관 기관정보 (알리오)',
                 'https://www.alio.go.kr/', note='기관정보의 설립일(fdate)·기관명 — 인천국제공항공사 C0105 19990201, 주식회사 에스알 C1044 20131227'),
}

# (id, 설립일, 정밀도, 정식 명칭 또는 None, 출처 키, 메모)
OPS = [
    ('op-airport-railroad', '2001-03-23', 'day', '공항철도 주식회사', 'airport', None),
    ('op-busan-gimhae-lrt', '2003-01-13', 'day', '부산-김해경전철 주식회사', 'bglrt', None),
    ('op-busan-transit', '2006-01-01', 'day', '부산교통공사', 'humetro', '전신 부산교통공단(1988)'),
    ('op-daegu-transit', '1995-11-20', 'day', '대구교통공사', 'daegu', '대구광역시지하철공사 → 대구도시철도공사 → 대구교통공사(조례 개정 2022.7.29)'),
    ('op-daejeon-transit', '2005-01-01', 'day', '대전교통공사', 'djtc', '대전광역시도시철도공사로 설립, 2022-01-01 대전교통공사 출범'),
    ('op-gtx-a-operation', '2023-10-25', 'day', '지티엑스에이운영 주식회사', 'gtxa', None),
    ('op-gwangju-transit', '2002-11', 'month', '광주교통공사', 'grtc', '광주광역시도시철도공사로 창립, 2023-09 광주교통공사 출범'),
    ('op-incheon-airport', '1999-02-01', 'day', '인천국제공항공사', 'alio', '「인천국제공항공사법」(법률 제5689호) 시행일, 수도권신공항건설공단 승계'),
    ('op-incheon-transit', '1998-04-15', 'day', '인천교통공사', 'ictr', '2011-12-28 인천메트로와 합병'),
    ('op-korail', '2005-01-01', 'day', '한국철도공사', 'korail_hist', '전신 철도청(1963-09-01)'),
    ('op-namyangju-urban', '2007-11-15', 'day', '남양주도시공사', 'namyangju', None),
    ('op-neotrans', '2005-05-30', 'day', '네오트랜스주식회사', 'neo', None),
    ('op-seoul-metro', '2017-05-31', 'day', '서울교통공사', 'seoul', '서울메트로·서울도시철도공사 통합'),
    ('op-seoul-metro9', '2004-12', 'month', None, 'metro9', None),
    ('op-sillim', '2010-12-02', 'day', '남서울경전철 주식회사', 'sillim', None),
    ('op-sr', '2013-12-27', 'day', '주식회사 에스알', 'alio', '수서고속철도㈜로 설립, 2014-06 회사명 SR'),
    ('op-ui-sinseol', '2016-12-01', 'day', None, 'uiline', None),
    ('op-u-line', '2018-10-25', 'day', '의정부경량전철주식회사', 'ulrt', None),
    ('op-yongin-everline-operation', '2023-04-11', 'day', None, 'everline', None),
    ('op-yongin-lrt', '2013-03-08', 'day', None, 'yongin', None),
]
CLASSES = [
    ('tc-itx-cheongchun', '2012-02-28', 'korail_hist', '"경춘선 준고속열차 ITX-청춘 운행개시"'),
    ('tc-itx-maum', '2023-09-01', 'maum', '"9월 1일부터 운행"'),
    ('tc-itx-saemaeul', '2014-05-12', 'korail_hist', '"ITX-새마을 운행 시작"'),
    ('tc-mugunghwa', '1984-01-01', 'korail_hist', '"열차명 개칭(…우등→무궁화호…)"'),
    ('tc-nuriro', '2009-06-01', 'korail_hist', '"간선형 전기동차 누리로 서울~온양온천·신창 구간 첫 영업운행"'),
]
KTX = [
    ('svc-ktx-gyeongbu', '2004-04-01', 'day', 'korail_hist', '"경부고속철도 1단계 개통" — 경로 변화: 2010-11-01 2단계(동대구~부산), 2015-08-01 대전·대구 도심구간'),
    ('svc-ktx-honam', '2004', 'year', 'ktx18', '"2004년 … 호남선(용산~목포) 운행을 시작" — 날짜는 보도자료에 없음. 2015-04-02 호남고속철도 개통'),
    ('svc-ktx-jeolla', '2011-10-05', 'day', 'korail_hist', '"전라선 용산~여수엑스포 간 KTX 운행 개시"'),
    ('svc-ktx-gyeongjeon', '2010-12-15', 'day', 'korail_hist', '"경전선 복선전철 개통 및 KTX 운행(삼랑진~마산 간)" — 2012-12-05 마산~진주'),
    ('svc-ktx-donghae-bujeon', '2025-12-30', 'day', 'korail_hist', '"강릉~부전 KTX-이음 6회" 운행개시'),
]

srcs_of = lambda r: [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in r['sources']]
ops = [{'op': 'create', 'entity_type': 'source', 'data': s} for s in S.values() if not get('source', s['id'])]
skipped = []
for oid, val, prec, full, key, note in OPS:
    cur = get('operator', oid)
    data, add = {}, []
    if cur.get('founded') is None:
        data['founded'] = {'value': val, 'precision': prec}
        add.append({'source_id': S[key]['id'], 'field': 'founded', 'locator': None, 'note': note})
    else:
        skipped.append((oid, 'founded', cur['founded']))
    if full and not cur.get('name_full'):
        data['name_full'] = full
        add.append({'source_id': S[key]['id'], 'field': 'name_full', 'locator': None, 'note': None})
    if data:
        ops.append({'op': 'update', 'entity_type': 'operator', 'id': oid, 'data': {**data, 'checked_at': DAY, 'sources': srcs_of(cur) + add}})
for cid, val, key, note in CLASSES:
    cur = get('train_class', cid)
    if cur.get('started') is not None:
        skipped.append((cid, 'started', cur['started']))
        continue
    ops.append({'op': 'update', 'entity_type': 'train_class', 'id': cid, 'data': {
        'started': {'value': val, 'precision': 'day'}, 'checked_at': DAY,
        'sources': srcs_of(cur) + [{'source_id': S[key]['id'], 'field': 'started', 'locator': None, 'note': note}]}})
for sid, val, prec, key, note in KTX:
    cur = get('service', sid)
    if cur.get('opened') is not None:
        skipped.append((sid, 'opened', cur['opened']))
        continue
    ops.append({'op': 'update', 'entity_type': 'service', 'id': sid, 'data': {
        'opened': {'value': val, 'precision': prec}, 'checked_at': DAY,
        'sources': srcs_of(cur) + [{'source_id': S[key]['id'], 'field': 'opened', 'locator': None, 'note': note}]}})
print('출처 새로', sum(1 for o in ops if o['op'] == 'create'), '| 개체 고침', sum(1 for o in ops if o['op'] == 'update'), '| 이미 값 있음', skipped)
submit('운영기관 설립일·정식 명칭, 열차 등급 시작일, KTX 운행 노선 첫 운행일',
       'todo-261204 3절(2026-12-04 결정): 법인 설립일·법인 등기 명칭·그 이름으로 처음 운행한 날·운행 노선의 첫 운행일을 공식 자료로 확인한 빈 칸만 채운다.',
       ops, APPLY)
