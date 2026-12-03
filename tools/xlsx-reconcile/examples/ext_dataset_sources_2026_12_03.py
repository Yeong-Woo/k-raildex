"""외부 기준 자료 데이터셋의 출처 만들기·잇기 — 2026-12-03.

ext.dataset.source_id 가 빈 역·거리 자료 가운데, 같은 공공데이터포털 자료 번호의 출처가 이미 있는 것은 그 출처를 잇고,
없는 것은 출처를 새로 만든다(국가철도공단 파일 데이터 — 이용허락범위 제한 없음, 공공데이터포털 목록에 적힌 조건).
출처 만들기는 관리 API(변경 묶음), ext.dataset 잇기는 기계적 쓰기 경로(ext 스키마, docker exec psql).
사용: python3 ext_dataset_sources_2026_12_03.py [--apply]
"""
import subprocess
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
LINK = {'odcloud-kr-korail-metro-address': 'src-kr-korail-station-address',
        'odcloud-kr-busan-address': 'src-kr-station-address-15041101',
        'odcloud-kr-korail-station-distance': 'src-kr-korail-station-distance'}
NEW = {  # 데이터셋 → (출처 id, 자료 번호, 제목)
    'odcloud-kr-daegu-address': ('src-kr-daegu-transit-address', '15041102', '국가철도공단_대구교통공사_주소데이터'),
    'odcloud-kr-seoul1-location': ('src-kr-seoul1-location', '15041300', '국가철도공단_수도권1호선_역위치'),
    'odcloud-kr-seoul5-location': ('src-kr-seoul5-location', '15041304', '국가철도공단_수도권5호선_역위치'),
    'odcloud-kr-seoul9-location': ('src-kr-seoul9-location', '15041335', '국가철도공단_수도권9호선_역위치'),
    'odcloud-kr-busan1-location': ('src-kr-busan1-location', '15041165', '국가철도공단_부산1호선_역위치'),
    'odcloud-kr-sinbundang-location': ('src-kr-sinbundang-location', '15041337', '국가철도공단_신분당선_역위치'),
    'odcloud-kr-sinbundang-distance': ('src-kr-sinbundang-distance', '15041074', '국가철도공단_신분당선_역간거리'),
    'odcloud-kr-seoul-metro-station-distance': ('src-kr-seoul-metro-station-distance', '15081860', '국가철도공단_서울교통공사_역간거리'),
}
ops = []
for ds, (sid, no, title) in NEW.items():
    if get('source', sid):
        continue
    ops.append({'op': 'create', 'entity_type': 'source', 'data': {
        'id': sid, 'group_id': 'sg-kr', 'type': 'dataset_api', 'publisher': '국가철도공단', 'title': f'{title} (공공데이터포털 {no})',
        'url': f'https://www.data.go.kr/data/{no}/fileData.do', 'license': '이용허락범위 제한 없음', 'license_class': 'open',
        'attribution': f'국가철도공단, {title.split("_", 1)[1]} (공공데이터포털)', 'retrieved_at': '2026-12-03', 'checked_at': '2026-12-03',
        'refresh': 'quarterly', 'review_status': 'unverified',
        'note': '공공데이터포털 파일 데이터 API(odcloud)로 받음 — 분기마다 외부 기준 자료(ext)로 다시 받는다'}})
submit('외부 기준 자료 데이터셋 출처 8건', '외부 기준 자료(ext) 대조로 값을 고칠 때 붙일 출처(2026-12-03).', ops, APPLY)
if APPLY:
    pairs = {**LINK, **{ds: v[0] for ds, v in NEW.items()}}
    sql = ''.join(f"UPDATE ext.dataset SET source_id = '{s}' WHERE id = '{d}' AND source_id IS NULL;" for d, s in pairs.items())
    print(subprocess.run(['docker', 'exec', '-i', 'k-raildex-dev-db-1', 'psql', '-U', 'raildex', '-d', 'raildex', '-At', '-c', sql],
                         capture_output=True, text=True).stdout.strip().replace('\n', ' '))
