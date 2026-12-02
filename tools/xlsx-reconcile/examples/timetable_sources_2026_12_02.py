"""시간표 원천 출처 등록(2026-12-02 할 일 목록 "시간표 적재") — 사용자가 받아 둔 파일·시험한 API.

사용: python3 timetable_sources_2026_12_02.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

LIC = '미확인 — 공공데이터포털 파일 데이터(사용자가 받은 파일)'
BASE = {'type': 'dataset_file', 'license': LIC, 'license_class': 'unknown', 'retrieved_at': '2026-12-02',
        'checked_at': '2026-12-02', 'refresh': 'on_event'}
SOURCES = [
    {'id': 'src-neotrans-train-ops-2026-09-30', 'group_id': 'sg-operators', 'title': '신분당선_도시철도운행정보(2026-09-30)',
     'publisher': '네오트랜스(주)', 'data_as_of': '2026-09-30',
     'note': '표준데이터 운행정보와 같은 틀(노선번호 I11D1). 열차 866(평일 332·토요일 267·공휴일 267)'},
    {'id': 'src-incheon-transit-line1-timetable-2025-04-12', 'group_id': 'sg-operators',
     'title': '인천교통공사_1호선 열차운행시각표(평일·휴일 × 상선·하선, 2025-04-12)', 'publisher': '인천교통공사',
     'data_as_of': '2025-04-12', 'url': 'https://www.data.go.kr/data/15051203/fileData.do',
     'note': '파일 4개. 행 = 열차(열차번호 1001~), 열 = 정거장 33곳, 초 단위. 토요일 구분 없음(평일·휴일)'},
    {'id': 'src-daegu-transit-timetable-2026-10-22', 'group_id': 'sg-operators',
     'title': '대구교통공사_1·2·3호선 열차시각표(상선·하선, 2026-10-22)', 'publisher': '대구교통공사',
     'data_as_of': '2026-10-22', 'url': 'https://www.data.go.kr/data/15138731/fileData.do',
     'note': '파일 6개(호선 × 상·하선). 행 = 정거장(도착·출발), 열 = 열차번호, 요일 구분 열'},
    {'id': 'src-busan-transit-train-time-api', 'group_id': 'sg-operators',
     'title': '부산교통공사_부산도시철도 열차시각표 조회(오픈 API getTrainTime)', 'publisher': '부산교통공사',
     'type': 'dataset_api', 'url': 'https://apis.data.go.kr/B551542/trainTime/getTrainTime', 'refresh': 'monthly',
     'license': '미확인 — 공공데이터포털 오픈 API',
     'note': '역별 도착 시각 + 열차번호(약 10.7만 행). 관리 앱 외부 API 카탈로그 busan-metro-train-time'},
]
ops = []
for s in SOURCES:
    if get('source', s['id']):
        continue
    ops.append({'op': 'create', 'entity_type': 'source', 'data': {**BASE, **s}})
submit('시간표 원천 출처 등록(신분당선·인천 1호선·대구·부산)', '2026-12-02 할 일 목록 시간표 적재: 받아 둔 파일과 시험한 API 를 출처로 등록한다.', ops, '--apply' in sys.argv)
