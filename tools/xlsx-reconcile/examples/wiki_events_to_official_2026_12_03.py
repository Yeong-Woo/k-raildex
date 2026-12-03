"""위키를 출처로 단 단계 이력을 국토교통부 보도자료로 바꾼다 — 2026-12-03 (todo-qa-261203 N2 후속, 위키·OSM = 참고 자료).

날짜는 그대로이고(보도자료와 같음) 출처·메모만 바꾼다. 공식 원문을 찾지 못한 것(GTX-B 예타 2019-08-21, 신안산선 착공식 2019-09-09)은 남긴다.
사용: python3 wiki_events_to_official_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
BASE = {'group_id': 'sg-molit-press', 'type': 'press_release', 'license': '공공누리 제1유형 (국토교통부 보도자료, 출처 표시)',
        'license_class': 'kogl_1', 'retrieved_at': '2026-12-03', 'checked_at': '2026-12-03', 'refresh': 'once', 'review_status': 'unverified'}


def src(sid, title, url, day, publisher='국토교통부'):
    return {**BASE, 'id': sid, 'title': f'{title} ({publisher} 보도자료, {day})',
            'publisher': publisher, 'url': url, 'attribution': f'{publisher} {day}', 'published': {'value': day, 'precision': 'day'}}


SOURCES = [
    src('src-molit-press-2018-12-11-gtx-c-pfs', '수도권광역급행철도 C노선(양주~수원) 예비타당성조사 통과',
        'https://www.korea.kr/news/policyNewsView.do?newsId=148856261', '2018-12-11', publisher='국토교통부(정책브리핑 korea.kr)'),
    src('src-molit-press-2024-01-25-gtx-c-groundbreaking', "GTX-C, '28년말 개통 목표로 첫 삽 뜬다",
        'https://www.molit.go.kr/USR/NEWS/m_71/dtl.jsp?lcmspage=1&id=95089350', '2024-01-25'),
    src('src-korea-photo-2024-03-07-gtx-b-groundbreaking', 'GTX-B노선 착공기념식',
        'https://www.korea.kr/multi/policyPhotoView.do?bbsKey=60986&pageIndex=1', '2024-03-07', publisher='대통령실(정책브리핑 korea.kr 사진)'),
    src('src-molit-press-2020-08-05-hanam-line-phase1', '하남선 상일동~풍산역 1단계 개통…대중교통 이용환경 크게 개선',
        'https://molit.go.kr/USR/NEWS/m_71/dtl.jsp?lcmspage=73&id=95084252', '2020-08-05'),
    src('src-molit-press-2021-03-22-hanam-line-full', '하남선 상일동역~하남검단산역 총 7.7km, 5개 역 완전 개통',
        'https://www.molit.go.kr/USR/NEWS/m_71/dtl.jsp?lcmspage=32&id=95085314', '2021-03-22'),
    src('src-molit-press-2018-06-14-sosa-wonsi-open', '부천·시흥·안산 출근길 빨라진다…소사~원시선 16일 개통',
        'https://www.korea.kr/briefing/policyBriefingView.do?newsId=148851515', '2018-06-14', publisher='국토교통부(정책브리핑 korea.kr)'),
]
SOURCES[2]['type'] = 'official_page'
SOURCES[2]['title'] = 'GTX-B노선 착공기념식 (정책브리핑 사진, 2024-03-07)'
SOURCES[2]['license'] = '정책브리핑 사진 (사실 확인용, 출처 표시)'
SOURCES[2]['license_class'] = 'restricted'
# (계획, 단계, 날짜) → (새 출처, 새 메모)
FIX = {
    ('plan-gtx-c', 'feasibility', '2018-12-11'): (0, '예비타당성조사 통과 — 양주 덕정~수원 74.2km, 정거장 10(국토교통부 2018-12-11)'),
    ('plan-gtx-c', 'construction', '2024-01-25'): (1, '착공 기념식(의정부, 국토교통부 2024-01-25). 국가철도공단 광역철도 사업현황 "공사 중인 사업"(2019~2031)'),
    ('plan-gtx-b', 'construction', '2024-03-07'): (2, '착공기념식(인천 송도컨벤시아, 2024-03-07). 국가철도공단 광역철도 사업현황 "공사 중인 사업"(2021~2031)'),
    ('plan-hanam-line', 'opened', '2020-08-08'): (3, '1단계(상일동~하남풍산) 개통 — 8일부터 운행(국토교통부 2020-08-05)'),
    ('plan-hanam-line', 'opened', '2021-03-27'): (4, '2단계(하남풍산~하남검단산) 개통 — 전 구간 7.7km·5개 역(국토교통부 2021-03-22)'),
    ('plan-sosa-wonsi-line', 'opened', '2018-06-16'): (5, '소사~원시 개통 — 16일부터 영업 운행, 개통식은 2018-06-15(국토교통부 2018-06-14)'),
}
ops = [{'op': 'create', 'entity_type': 'source', 'data': s} for s in SOURCES if not get('source', s['id'])]
for pid in sorted({k[0] for k in FIX}):
    cur = get('plan', pid)
    evs, n = [], 0
    for e in cur['stage_events']:
        key = (pid, e['stage'], e['date']['value'])
        if key in FIX and e['source_id'] in ('src-namuwiki', 'src-wikipedia-ko'):
            i, note = FIX[key]
            e = {**e, 'source_id': SOURCES[i]['id'], 'note': note}
            n += 1
        evs.append(e)
    assert n == sum(1 for k in FIX if k[0] == pid), (pid, n)
    ops.append({'op': 'update', 'entity_type': 'plan', 'id': pid, 'data': {'stage_events': evs, 'checked_at': '2026-12-03'}})
submit('위키 출처 단계 이력 6건 → 국토교통부 보도자료', '위키·OSM 은 참고 자료(2026-12-03). 날짜는 그대로, 출처·메모만 바꾼다.', ops, APPLY)
