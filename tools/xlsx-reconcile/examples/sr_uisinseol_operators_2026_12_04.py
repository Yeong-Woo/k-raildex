"""SR 통합 설명·출처, 우이신설선 운영사 상호 변경 — 2026-12-04 사용자 결정.

- SR(op-sr): 상태 "합병됨"(merged_into = 코레일)·종료일(2026-09-01)은 그대로. 통합의 형태는 영업양수·주식취득이고 SR 법인 해산은 미확인이라는 것을
  설명(provenance_note)에 적고, 공식 발표 3건을 출처로(공정거래위원회·국토교통부 합동보도자료 2026-08-02, 국토교통부 정책뉴스 2026-08-31,
  한국철도공사 보도자료 2026-08-31).
- 우이신설선 운영사(op-ui-sinseol): 같은 법인의 상호 변경(2026-03-27 등기) → 이름 "우진메트로우이신설", 정식 명칭 "주식회사 우진메트로우이신설",
  옛 이름 "우이신설경전철운영㈜"은 이름 이력(former, ~2026-03-26). 출처 = 운영사 연혁(src-ui-line-history). 시행사 변경(우이신설도시철도㈜)은 메모만.
사용: python3 sr_uisinseol_operators_2026_12_04.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, names_of, submit

DAY = '2026-12-04'
B = {'retrieved_at': DAY, 'checked_at': DAY, 'refresh': 'once', 'review_status': 'unverified'}
SRC = [
    {**B, 'id': 'src-korea-press-2026-08-02-korail-sr-merger-approval', 'group_id': 'sg-molit-press', 'type': 'press_release',
     'publisher': '공정거래위원회·국토교통부', 'title': '코레일 -SR 기업결합 승인 (공정거래위원회·국토교통부 합동보도자료, 2026-08-02)',
     'url': 'https://www.korea.kr/briefing/policyBriefingView.do?newsId=156773049', 'published': {'value': '2026-08-02', 'precision': 'day'},
     'license': '공공누리 제1유형 (정책브리핑, 출처 표시)', 'license_class': 'kogl_1', 'attribution': '공정거래위원회·국토교통부 2026-08-02',
     'note': '형태: 코레일이 (주)SR 의 영업을 양수하고 주식을 취득 — 본문에 "합병"이라는 말은 없음'},
    {**B, 'id': 'src-korea-news-2026-08-31-ktx-srt-integrated', 'group_id': 'sg-molit-press', 'type': 'press_release', 'publisher': '국토교통부',
     'title': '내달 1일부터 KTX·SRT 통합 운행 (국토교통부, 정책뉴스 2026-08-31)', 'url': 'https://www.korea.kr/news/policyNewsView.do?newsId=148970889',
     'published': {'value': '2026-08-31', 'precision': 'day'}, 'license': '공공누리 제1유형 (정책브리핑, 출처 표시)', 'license_class': 'kogl_1',
     'attribution': '국토교통부 2026-08-31', 'note': '기관 통합을 마치고 9월 1일부터 운행, SR 업무는 코레일 통합사업관리부문(최대 3년)이 승계'},
    {**B, 'id': 'src-korail-press-2026-08-31-korail-sr-one', 'group_id': 'sg-korail', 'type': 'press_release', 'publisher': '한국철도공사',
     'title': '코레일-에스알 9월 1일 하나로 (한국철도공사 보도자료, 2026-08-31)',
     'url': 'https://info.korail.com/info/selectBbsNttView.do?bbsNo=199&key=911&nttNo=27228', 'published': {'value': '2026-08-31', 'precision': 'day'},
     'license': '한국철도공사 보도자료 (출처 표시)', 'license_class': 'restricted', 'attribution': '한국철도공사 2026-08-31',
     'note': '9월 1일 기관통합·통합운행 시작, 사업양수도 인가 등 절차 완료'},
]
ops = [{'op': 'create', 'entity_type': 'source', 'data': s} for s in SRC if not get('source', s['id'])]
srcs = lambda r: [{k: x.get(k) for k in ('source_id', 'field', 'locator', 'note')} for x in r['sources']]

sr = get('operator', 'op-sr')
have = {s['source_id'] for s in srcs(sr)}
ops.append({'op': 'update', 'entity_type': 'operator', 'id': 'op-sr', 'data': {
    'provenance_note': (sr.get('provenance_note') or '') + ' / 2026-12-04: "합병됨"은 운영기관으로서 열차를 더 운행하지 않는다는 뜻(코레일로 통합). '
                       '통합 형태는 영업양수·주식취득(공정거래위원회·국토교통부 2026-08-02), 2026-09-01 통합 운행. SR 법인의 해산·합병 여부는 공식 출처 미확인.',
    'checked_at': DAY,
    'sources': srcs(sr) + [{'source_id': s['id'], 'field': f, 'locator': None, 'note': None}
                           for s, f in zip(SRC, ('status', 'ended', 'ended')) if s['id'] not in have]}})

ui = get('operator', 'op-ui-sinseol')
names = [n for n in names_of(ui) if n['name'] != '우이신설경전철운영㈜']
names.append({'name': '우이신설경전철운영㈜', 'kind': 'former', 'lang': 'ko', 'valid_from': None,
              'valid_to': {'value': '2026-03-26', 'precision': 'day'}, 'source_id': 'src-ui-line-history',
              'note': '2026-03-27 법인 상호변경 등기 전 이름(운영사 연혁)'})
ops.append({'op': 'update', 'entity_type': 'operator', 'id': 'op-ui-sinseol', 'data': {
    'name_ko': '우진메트로우이신설', 'name_full': '주식회사 우진메트로우이신설', 'names': names, 'checked_at': DAY,
    'editor_note': ((ui.get('editor_note') or '') + ' 2026-03-27 상호 변경(같은 법인). 시행사도 새 회사 우이신설도시철도㈜로 바뀜(운영사 연혁) — 시행사는 따로 등록하지 않음.').strip(),
    'sources': srcs(ui) + [{'source_id': 'src-ui-line-history', 'field': f, 'locator': '연혁 그림 company_management04.png', 'note': '2026-03-27 상호변경 등기'}
                           for f in ('name_ko', 'name_full') if not any(x['source_id'] == 'src-ui-line-history' and x['field'] == f for x in srcs(ui))]}})
submit('SR 통합 설명·출처, 우이신설선 운영사 상호 변경', '2026-12-04 사용자 결정(notes 질문 후보 2건).', ops, '--apply' in sys.argv)
