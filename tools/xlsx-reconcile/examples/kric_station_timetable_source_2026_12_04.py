"""레일포털 역사별 운행시각표 출처 만들기 — 2026-12-04(todo-261204 3절: 시간표가 없는 노선의 열차 단위 판).

출처 레코드를 만들고(관리 API), 외부 API 목록(ingest.api_endpoint kric-station-timetable)의 source_id 를 잇는다(기계적 쓰기 — ingest 스키마).
이용 조건은 같은 레일포털 오픈API 의 역사별 정보 출처(src-kric-api-station-info)와 같게 적는다.
사용: python3 kric_station_timetable_source_2026_12_04.py [--apply]
"""
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SID = 'src-kric-api-station-timetable'
ops = [] if get('source', SID) else [{'op': 'create', 'entity_type': 'source', 'data': {
    'id': SID, 'group_id': 'sg-kric', 'type': 'dataset_api',
    'title': '역사별 운행시각표 (레일포털 오픈API convenientInfo/stationTimetable)',
    'publisher': '국가철도공단 (철도산업정보센터, 제공 전국도시철도운영기관)',
    'url': 'https://openapi.kric.go.kr/openapi/convenientInfo/stationTimetable',
    'license': '저작권표시 (레일포털 오픈API 이용약관, 출처 표시)', 'license_class': 'unknown',
    'attribution': '국가철도공단 철도산업정보센터, 역사별 운행시각표 (레일포털 오픈API)',
    'retrieved_at': '2026-12-03', 'checked_at': '2026-12-04', 'refresh': 'quarterly', 'dataset_key': 'kric_station_timetable',
    'review_status': 'unverified',
    'note': '2026-12-03 운영기관·선·역·요일마다 호출해 받음(tools/api-snapshot/kric_by_station.py, 호출 3,324 · 행 674,769). '
            '응답: railOprIsttCd, lnCd, stinCd, trnNo, dayCd(8 평일·7 토·9 휴일), arvTm, dptTm(HHMMSS), orgStinCd, tmnStinCd. '
            '열차 단위 시간표는 수집기 train-timetable --format kric_station 이 열차번호로 다시 묶는다'}}]
submit('레일포털 역사별 운행시각표 출처', 'todo-261204 3절(2026-12-04 결정): 시간표가 없는 노선의 판 출처.', ops, APPLY)
if APPLY:
    subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-c',
                    f"UPDATE ingest.api_endpoint SET source_id = '{SID}' WHERE id = 'kric-station-timetable' AND source_id IS NULL"], check=True)
