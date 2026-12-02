"""망우선 상봉 정거장의 거리(km) 빈 칸 채움 — 2026-12-03 (review-261202 R-11 역간거리 대조).

국가철도공단 코레일 역간거리(2025-12-31) "경춘, 상봉, 0.6" = 상봉–망우 0.6km. 망우선의 시점은 망우(0.0)이므로 상봉 = 0.6.
(같은 파일의 "경춘, 광운대, 4.9"는 망우선 전체 길이와 같다 — 도감의 광운대 4.9 와 일치.)
대조 전체 결과: docs/review/distance-diff-2026-12-03.md. 사용: python3 mangu_sangbong_km_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

LSID, SRC = 'ls-mangu--sangbong', 'src-kr-korail-station-distance'
cur = get('line_station', LSID)
assert cur.get('km') is None, cur.get('km')
srcs = [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in cur.get('sources', [])]
srcs.append({'source_id': SRC, 'field': 'km', 'locator': '경춘 · 상봉 0.6(다음 역 망우까지)', 'note': '망우선 시점 망우(0.0)에서 0.6km'})
submit('망우선 상봉 정거장 거리(km) 채움',
       '2026-12-03 역간거리 자료 대조(review-261202 R-11): 국가철도공단 코레일 역간거리의 상봉–망우 0.6km. 빈 칸만 채움.',
       [{'op': 'update', 'entity_type': 'line_station', 'id': LSID, 'data': {'km': 0.6, 'sources': srcs}}], '--apply' in sys.argv)
