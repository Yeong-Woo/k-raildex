"""제5차 국가철도망 구축계획(안) 공청회 추가검토 사업 35개를 반영 항목으로 넣는다 — 2026-12-04(docs/research/nrp5-projects.md (8)절).

출처: src-molit-nrp5-public-hearing(고시 전 계획안). 분류 추가검토(review) — 추진방향 없음. 원문 칸: 노선명·사업구간·사업내용.
  - 4차 추가검토와 같은 사업 8개는 그 계획 사업에 잇는다(교외선·인천신항선·보령선·의성영덕선·통일로선·창원산단선·문경안동선·창원마산선).
    5차 이름이 다르면 계획 사업 별칭으로 더한다
  - 대장홍대선 청라 연장 = 4차 서울2호선 청라 연장의 대안(새 사업 + 승계 간선), 대장홍대선과 관련
  - 나머지 26개는 새 계획 사업. 기존 사업의 연장은 본선 사업과 관련(related)
사용: python3 nrp5_hearing_review_2026_12_04.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, names_of, submit

APPLY = '--apply' in sys.argv
SRC = 'src-molit-nrp5-public-hearing'
PROGRAM = 'pp-national-rail-5'
TODAY = '2026-12-04'
DESC = '제5차 국가철도망 구축계획(안) 공청회 자료의 추가검토 사업({sec}, {ct}). 연장·사업비는 원문 표 확보 전 미확인.'
REL_NOTE = '본선(앞 사업)의 연장 — 별도 사업(사용자 결정 2026-12-04)'

# (노선명, 사업구간, 사업내용, 계획 사업 id, 새 사업이면 (이름, 관련 사업 id), 앞 회차 항목(승계), 메모, 별칭으로 더할 이름)
ROWS = [
    ('신천신림선', '시흥~신림', '복선전철', 'plan-sincheon-sillim-line', ('신천신림선', None), None, '공청회 목록 표기 "신림과천선"(사용자 확인 2026-12-04 — 신천신림선)', None),
    ('위례~과천선 안양 연장', '과천청사~광명', '복선전철', 'plan-wirye-gwacheon-anyang-ext', ('위례과천선 안양 연장', 'plan-wiryegwacheonseon-bokjeong-jeongbugwacheoncheongsa'), None, None, None),
    ('대장홍대선 청라 연장', '대장~청라', '복선전철', 'plan-daejang-hongdae-cheongna-ext', ('대장홍대선 청라 연장', 'plan-daejanghongdaeseon-bucheondaejang-hongdaeipgu'),
     'pi-national-rail-4-seoul2hoseon-cheongra-yeonjang-hongdaeipgu-kkachisan-cheongra-1',
     '4차 서울2호선 청라 연장(신정지선을 거쳐 2호선 직결)의 대안 — 대장홍대선 직결(사용자 설명 2026-12-04)', None),
    ('교외선', '의정부~능곡', '단선전철', 'plan-gyooeseon-uijeongbu-neunggok', None, None, None, None),
    ('경인구로선 평창동 연장', '목동~평창', '복선전철', 'plan-gyeongin-guro-pyeongchang-ext', ('경인구로선 평창동 연장', None), None, None, None),
    ('경강선 연장', '경기광주~남사', '복선전철', 'plan-gyeonggang-gyeonggigwangju-namsa-ext', ('경강선 연장(경기광주~남사)', None), None,
     '4차 추가검토 경강선 연장(삼동~안성)과 무관한 새 사업(사용자 결정 2026-12-04)', None),
    ('숭의송우선', '숭의~송우', '복선전철', 'plan-sungui-songu-line', ('숭의송우선', None), None, None, None),
    ('신분당선 군포안산의왕 연장', '광교~반월', '복선전철', 'plan-sinbundang-gunpo-ansan-uiwang-ext', ('신분당선 군포·안산·의왕 연장', 'plan-sinbundangseon-jeongja-gwanggyo-jeongja-suwon'), None, None, None),
    ('통일로선', '지축~금촌', '복선전철', 'plan-jorigeumchonseon-tongilroseon-samsong-geumchon', None, None, '4차 조리금촌선(통일로선) 삼송~금촌과 같은 사업 — 시점 삼송 → 지축(사용자 결정 2026-12-04)', None),
    ('신안산선 대부도 연장', '한양대~대부도', '복선전철', 'plan-sinansan-daebudo-ext', ('신안산선 대부도 연장', 'plan-sinansan-line'), None, None, None),
    ('위례문산선', '위례~문산', '복선전철', 'plan-wirye-munsan-line', ('위례문산선', None), None, None, None),
    ('호남고속, 경전선 연결선', '임성리 일원', '복선전철', 'plan-honam-hsr-gyeongjeon-connector', ('호남고속선·경전선 연결선', None), None, None, None),
    ('대구권 광역철도 포항 연장', '동대구~포항', '복선전철(기존선)', 'plan-daegu-wide-area-rail-pohang-ext', ('대구권 광역철도 포항 연장', 'plan-daegu-wide-area-rail'), None, None, None),
    ('충청권 광역급행철도 증평 연장', '청주공항~증평', '복선전철(기존선)', 'plan-ctx-jeungpyeong-ext', ('충청권 광역급행철도 증평 연장', 'plan-daejeon-sejong-chungbuk-gwangyeokcheoldo-banseok-jochiwon-cheongjugonghang'), None, None, None),
    ('충청권 광역철도 영동 연장', '옥천~영동', '복선전철(기존선)', 'plan-chungcheong-wide-area-rail-yeongdong-ext', ('충청권 광역철도 영동 연장', 'plan-chungcheong-wide-area-rail-okcheon'), None, None, None),
    ('울산~경주 광역철도', '북울산역~경주역', '단선 비전철', 'plan-ulsan-gyeongju-wide-area-rail', ('울산~경주 광역철도', None), None, None, None),
    ('나주연결선', '경전선~호남선', '단선전철', 'plan-naju-connector', ('나주연결선', None), None, None, None),
    ('대구권 광역철도 청도 연장', '경산~청도', '복선전철(기존선)', 'plan-daegu-wide-area-rail-cheongdo-ext', ('대구권 광역철도 청도 연장', 'plan-daegu-wide-area-rail'), None, None, None),
    ('한반도 KTX', '남서울~여수', '단선전철', 'plan-hanbando-ktx', ('한반도 KTX', None), None, None, None),
    ('청주공항~신탄진선', '청주공항~신탄진', '복선전철', 'plan-cheongju-airport-sintanjin-line', ('청주공항~신탄진선', None), None, None, None),
    ('인천신항선', '인천신항~월곶', '단선전철', 'plan-incheonsinhangseon-wolgot-incheonsinhang', None, None, '4차 인천신항선과 같은 구간 — 사업내용 단선철도 → 단선전철', None),
    ('위례과천선 송파연장', '문정법조타운~몽촌토성', '복선전철', 'plan-wirye-gwacheon-songpa-ext', ('위례과천선 송파 연장', 'plan-wiryegwacheonseon-bokjeong-jeongbugwacheoncheongsa'), None, None, None),
    ('대전남해선', '대전~남해', '단선전철', 'plan-daejeon-namhae-line', ('대전남해선', None), None, None, None),
    ('안동영덕(영해)선', '안동~영해(영덕)', '단선전철', 'plan-andong-yeongdeok-yeonghae-line', ('안동~영덕(영해)선', None), None, None, None),
    ('KTX 파주연장', '행신차량기지~능곡', '복선전철', 'plan-ktx-paju-ext', ('KTX 파주 연장', None), None, None, None),
    ('동서횡단철도', '청주공항~포항', '단선전철', 'plan-cheongju-airport-pohang-east-west-rail', ('동서횡단철도(청주공항~포항)', None), None,
     '5차 신규 중부권 동서횡단철도(4차 서산~울진)와 구간이 다른 별개 사업', None),
    ('창원산단선', '대합산단~창원중앙', '단선전철', 'plan-changwonsaneopseon-changnyeong-daehapsandan-changwon', None, None, '4차 창원산업선과 같은 사업(사용자 결정 2026-12-04)', '창원산단선'),
    ('보령선', '보령~조치원', '단선전철', 'plan-boryeongseon-boryeong-jochiwon', None, None, None, None),
    ('경기남부동서횡단선', '전곡항~부발', '단선전철', 'plan-gyeonggi-south-east-west-line', ('경기남부동서횡단선', None), None, None, None),
    ('울산전주고속선', '울산~전주', '단선전철', 'plan-ulsan-jeonju-line', ('울산전주고속선', None), None, None, None),
    ('문경안동선', '문경~안동', '단선전철', 'plan-jeomchonandongseon-jeomchon-sindocheong-andong', None, None, '4차 점촌안동선과 같은 사업 — 시점 점촌 → 문경(사용자 결정 2026-12-04)', None),
    ('의성영덕선', '의성~영덕', '단선전철', 'plan-uiseongyeongdeokseon-uiseong-yeongdeok', None, None, None, None),
    ('창원마산선', '마산~마산가포신항', '단선전철', 'plan-masansinhangseon-masan-masansinhang', None, None, '4차 마산신항선과 같은 사업(사용자 결정 2026-12-04)', '창원마산선'),
    ('서울 서부선 안양 연장', '관악~안양', '복선전철', 'plan-seoul-seobu-anyang-ext', ('서울 서부선 안양 연장', 'plan-seoul-seobu-line'), None, None, None),
    ('서울3호선 양주 연장', '고양~양주', '복선전철', 'plan-seoul-3-yangju-ext', ('서울 3호선 양주 연장', None), None, None, None),
]
assert len(ROWS) == 35, len(ROWS)

ops, missing = [], []
for k, (ln, sec, ct, plan_id, new, pred, note, alias) in enumerate(ROWS):
    if new:
        name, related = new
        if not get('plan', plan_id):
            data = {'id': plan_id, 'name_ko': name, 'scope': 'line', 'checked_at': TODAY,
                    'description': DESC.format(sec=sec, ct=ct),
                    'sources': [{'source_id': SRC, 'field': None, 'locator': None, 'note': f'공청회 추가검토 목록 "{ln}"'}]}
            if related:
                data['relations'] = [{'target_plan_id': related, 'relation': 'related', 'source_id': SRC,
                                      'note': note if pred else REL_NOTE}]
            ops.append({'op': 'create', 'entity_type': 'plan', 'data': data})
    else:
        cur = get('plan', plan_id)
        if not cur:
            missing.append(plan_id)
            continue
        if alias and alias not in [n['name'] for n in cur.get('names', [])] and alias != cur['name_ko']:
            ops.append({'op': 'update', 'entity_type': 'plan', 'id': plan_id, 'expected_version': cur['version'],
                        'data': {'names': [*names_of(cur), {'name': alias, 'kind': 'alias', 'source_id': SRC,
                                                             'note': '제5차 국가철도망(안) 공청회 추가검토 목록 표기'}]}})
    iid = f"pi-national-rail-5-{plan_id.removeprefix('plan-')}"
    if get('plan_item', iid):
        continue
    item = {'id': iid, 'program_id': PROGRAM, 'line_name': ln, 'section': sec, 'content': ct, 'class': 'review',
            'direction_no': None, 'ord': 101 + k, 'source_id': SRC, 'note': note, 'checked_at': TODAY,
            'plans': [{'plan_id': plan_id, 'part': None}]}
    if pred:
        item['predecessors'] = [{'from_item_id': pred, 'note': note}]
    ops.append({'op': 'create', 'entity_type': 'plan_item', 'data': item})

if missing:
    sys.exit(f'없는 계획 사업: {missing}')
print('새 계획 사업', sum(1 for o in ops if o['entity_type'] == 'plan' and o['op'] == 'create'),
      '· 별칭', sum(1 for o in ops if o['entity_type'] == 'plan' and o['op'] == 'update'),
      '· 새 항목', sum(1 for o in ops if o['entity_type'] == 'plan_item'))
submit('제5차 국가철도망 구축계획(안) 공청회 — 추가검토 35',
       '국토교통부 제5차 국가철도망 구축계획 공청회 자료(src-molit-nrp5-public-hearing, 고시 전 계획안)의 추가검토 사업 35개. '
       'docs/research/nrp5-projects.md (8)절 사용자 결정. 연장·사업비는 원문 표 확보 전 비움.',
       ops, APPLY, approve=False)
