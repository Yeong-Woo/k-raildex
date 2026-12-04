"""제5차 국가철도망 구축계획(안) 공청회 사업을 반영 항목으로 넣는다 — 2026-12-04(docs/research/nrp5-projects.md, 사용자 결정 절).

출처: 국토교통부 「제5차 국가철도망 구축계획 공청회」(src-molit-nrp5-public-hearing) — 고시 전 계획안. 정식 고시가 나오면 출처를 바꾼다.
  - 상위 계획 pp-national-rail-5 에 7대 추진방향
  - 신규(주요추진과제) 49 · 이월 26 = 반영 항목 75. 기시행은 넣지 않는다(이름이 다 나오지 않음 — 사용자 결정)
  - 공청회 목록에는 사업구간·연장·사업비·구분이 없어 사업명(문서 표기)만 넣는다(title)
  - 4차 추가검토에서 올라온 사업·이월은 4차 계획 사업에 잇는다(계보는 같은 사업이라 계산)
  - 새 계획 사업 42(연장은 별도 사업 + 본선과 관련, GTX-D·E·F 는 노선마다, 고양신사선·경원선 연천~백마고지는 승계 간선)
사용: python3 nrp5_hearing_items_2026_12_04.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SRC = 'src-molit-nrp5-public-hearing'
PROGRAM = 'pp-national-rail-5'
TODAY = '2026-12-04'
DESC = '제5차 국가철도망 구축계획(안) 공청회 자료의 {kind}(추진방향 ({d}) {dn}). 사업구간·연장·사업비는 원문 표 확보 전 미확인.'

DIRECTIONS = [
    (1, '5극 3특 국토균형발전을 위한 지방권 철도망 확충'),
    (2, '3대 메가 프로젝트 혁신도시 등 주요 성장거점 철도망 확충'),
    (3, '수도권 주택공급 지원 및 출퇴근 교통편의 개선'),
    (4, '전국 주요 거점 간 고속연결 및 철도서비스 확대'),
    (5, '주요 철도축 병목 해소 및 지속가능한 철도망 구축'),
    (6, '산업, 물류거점 연계 및 철도수송 경쟁력 강화'),
    (7, '남북, 대륙철도 연결 및 산업지원기반 마련'),
]
DN = dict(DIRECTIONS)

# (추진방향, 분류, 사업명(공청회 표기), 계획 사업 id, 새 사업이면 (이름, 관련 사업 id 또는 None), 앞 회차 항목(승계 간선) 또는 None, 메모)
N, C = 'new', 'carried'
ROWS = [
    (1, N, 'CTX 서대전 연장', 'plan-ctx-seodaejeon-ext', ('CTX 서대전 연장', 'plan-daejeon-sejong-chungbuk-gwangyeokcheoldo-banseok-jochiwon-cheongjugonghang'), None, None),
    (1, N, '대구경북신공항 광역철도 안동연장', 'plan-daegu-gyeongbuk-airport-rail-andong-ext', ('대구경북신공항 광역철도 안동연장', 'plan-daegu-gyeongbuk-gwangyeokcheoldo-seodaegu-uiseong'), None, None),
    (1, N, '울산권 광역철도(북울산~아화)', 'plan-ulsan-wide-area-rail-bukulsan-ahwa', ('울산권 광역철도(북울산~아화)', None), None, None),
    (1, N, '광주~화순 광역철도', 'plan-gwangju-hwasun-wide-area-rail', ('광주~화순 광역철도', None), None, None),
    (1, N, '대구도시철도 1,2호선 순환선', 'plan-daegu-metro-1-2-circular', ('대구도시철도 1·2호선 순환선', None), None, None),
    (1, N, '대구도시철도 1호선 영천(도심)연장', 'plan-daegu-metro-1-yeongcheon-downtown-ext', ('대구도시철도 1호선 영천(도심)연장', 'plan-daegu1hoseon-yeongcheon-yeonjang-gyeongsan-hayangyeok-geumho'), None, None),
    (1, C, '충청권 광역철도 2단계', 'plan-chungcheonggwon-gwangyeokcheoldo-2dangye-sintanjin-jochiwon', None, None, '공청회 목록 "충청권 광역철도 2, 3단계" 한 줄'),
    (1, C, '충청권 광역철도 3단계', 'plan-chungcheonggwon-gwangyeokcheoldo-3dangye-ganggyeong-gyeryong', None, None, '공청회 목록 "충청권 광역철도 2, 3단계" 한 줄'),
    (1, C, '대구권광역철도 2단계', 'plan-daegugwon-gwangyeokcheoldo-2dangye-gimcheon-gumi', None, None, None),
    (1, C, '동남권 순환 광역철도', 'plan-dongnamgwonsunhwan-gwangyeokcheoldo-jinyeong-ulsanyeok', None, None, None),
    (1, N, '전주~김천', 'plan-jeonjugimcheonseon-jeonju-gimcheon-3', None, None, '4차 추가검토에서 신규로'),
    (1, N, '원주~춘천', 'plan-wonjuchuncheonseon-wonju-chuncheon', None, None, '4차 추가검토에서 신규로. 공청회 목록에 "원주~춘천"·"춘천~원주"가 함께 적혀 있어 1건으로 둠(사용자 결정 2026-12-04)'),
    (1, N, 'CTX-진해선', 'plan-ctx-jinhae-line', ('CTX-진해선', None), None, None),
    (1, N, '대전~전주', 'plan-daejeon-jeonju-rail', ('대전~전주 철도', None), None, None),
    (1, N, '충청내륙철도', 'plan-chungcheong-inland-rail', ('충청내륙철도', None), None, None),
    (1, N, '대구경북순환철도', 'plan-daegu-gyeongbuk-circular-rail', ('대구경북순환철도', None), None, None),
    (2, N, '광주신산업선', 'plan-gwangju-new-industry-line', ('광주신산업선', None), None, None),
    (2, N, '통합신공항 순환 광역철도', 'plan-tk-new-airport-circular-wide-area-rail', ('통합신공항 순환 광역철도', None), None, None),
    (2, N, '가덕도신공항~울산 광역철도', 'plan-gadeokdo-airport-ulsan-wide-area-rail', ('가덕도신공항~울산 광역철도', None), None, None),
    (2, N, '전북권 광역철도', 'plan-jeonbuk-wide-area-rail', ('전북권 광역철도', None), None, None),
    (2, N, '녹산~진해 광역철도', 'plan-noksan-jinhae-wide-area-rail', ('녹산~진해 광역철도', None), None, None),
    (2, N, '고속철도 세종연결선', 'plan-hsr-sejong-connector', ('고속철도 세종연결선', None), None, None),
    (2, N, '중부내륙선 감곡~혁신도시 지선', 'plan-jungbu-inland-gamgok-innocity-branch', ('중부내륙선 감곡~혁신도시 지선', None), None, None),
    (2, C, '광주~나주 광역철도', 'plan-gwangju-naju-gwangyeokcheoldo-sangmuyeok-najuyeok', None, None, None),
    (2, C, '동탄~청주공항 광역철도', 'plan-dongtan-cheongjugonghang-gwangyeokcheoldo-dongtan-cheongjugonghang', None, None, None),
    (3, N, '서울 6호선 남양주 연장', 'plan-seoul6hoseon-gurinamyangju-yeonjang-sinnae-namyangju', None, None, '4차 추가검토(서울6호선 구리남양주 연장)에서 신규로'),
    (3, N, '서울2호선 신정지선 김포연장', 'plan-seoul-2-sinjeong-branch-gimpo-ext', ('서울 2호선 신정지선 김포 연장', None), None, None),
    (3, N, '위례신사선 하남연장', 'plan-wirye-sinsa-hanam-ext', ('위례신사선 하남 연장', 'plan-seoul-wirye-sinsa-line'), None, None),
    (3, C, '고양신사선', 'plan-goyang-sinsa-line', ('고양신사선', None), 'pi-national-rail-4-sinbundangseon-seobukbu-yeonjang-yongsan-samsong',
     '신분당선 서북부연장의 대안 노선(사용자 설명 2026-12-04 — 예비타당성조사 결과는 출처 확보 뒤 단계 이력에)'),
    (3, C, '제2경인선', 'plan-je2gyeonginseon-cheonghak-noonsa', None, None, None),
    (3, C, '신구로선', 'plan-singuroseon-siheungdaeya-mokdong', None, None, None),
    (3, C, '위례삼동선', 'plan-wiryesamdongseon-wirye-samdong', None, None, None),
    (3, C, '일산선 연장', 'plan-ilsanseon-yeonjang-daehwa-geumreung', None, None, None),
    (3, C, '분당선 연장', 'plan-bundangseon-yeonjang-giheung-osan', None, None, None),
    (3, C, '신분당선(호매실~봉담)', 'plan-sinbundangseon-homaesil-bongdam', None, None, None),
    (3, C, '인천2호선 고양 연장', 'plan-incheon-2hoseon-goyang-yeonjang-incheon-seogu-goyang-ilsan-seogu', None, None, None),
    (3, C, '별내선 연장', 'plan-byeolnaeseon-yeonjang-byeolnaeyeok-byeolgaramyeok', None, None, None),
    (3, N, 'GTX-D', 'plan-gtx-d', ('수도권광역급행철도 D노선', 'plan-seobugwon-gwangyeokgeupaengcheoldo-janggiyeok-bucheonjonghabundongjangyeok'), None,
     '공청회 목록 "GTX-D, E, F" 한 줄을 노선마다 나눔(사용자 결정 2026-12-04)'),
    (3, N, 'GTX-E', 'plan-gtx-e', ('수도권광역급행철도 E노선', None), None, '공청회 목록 "GTX-D, E, F" 한 줄을 노선마다 나눔(사용자 결정 2026-12-04)'),
    (3, N, 'GTX-F', 'plan-gtx-f', ('수도권광역급행철도 F노선', None), None, '공청회 목록 "GTX-D, E, F" 한 줄을 노선마다 나눔(사용자 결정 2026-12-04)'),
    (3, N, '경기남부 광역철도', 'plan-gyeonggi-nambu-wide-area-rail', None, None, None),
    (3, N, '위례과천선 의왕연장', 'plan-wirye-gwacheon-uiwang-ext', ('위례과천선 의왕 연장', 'plan-wiryegwacheonseon-bokjeong-jeongbugwacheoncheongsa'), None, None),
    (3, N, '서울8호선 의정부 연장', 'plan-seoul-8-uijeongbu-ext', ('서울 8호선 의정부 연장', None), None, None),
    (3, N, '고양은평선 일산연장', 'plan-goyang-eunpyeong-ilsan-ext', ('고양은평선 일산 연장', 'plan-goyangeunpyeongseon-saejeol-goyangsicheong'), None, None),
    (3, N, '광명시흥선', 'plan-gwangmyeong-siheung-line', ('광명시흥선', None), None, None),
    (4, N, '태백영동선', 'plan-taebaegyeongdongseon-jecheon-samcheok', None, None, '4차 추가검토에서 신규로'),
    (4, N, '동대구~창원~가덕도신공항 고속화', 'plan-dongdaegu-changwon-gadeokdo-speedup', ('동대구~창원~가덕도신공항 고속화', None), None, None),
    (4, N, '호남일반선 고속화(논산~익산)', 'plan-honam-line-nonsan-iksan-speedup', ('호남선 고속화(논산~익산)', 'plan-honamseon-gasuwon-nonsan'), None, None),
    (4, C, '전라선 고속화', 'plan-jeollaseon-iksan-yeosu', None, None, None),
    (4, N, '중부권 동서횡단철도', 'plan-jungbugwon-dongseohoengdanseon-seosan-uljin', None, None, '4차 추가검토에서 신규로'),
    (4, N, '서해안선', 'plan-gunsanmokposeon-gunsan-mokpo', None, None, '4차 추가검토 군산목포선이 신규로 올라온 것(사용자 확인 2026-12-04)'),
    (4, N, '인천발 KTX 인천공항 연장', 'plan-incheon-ktx-airport-ext', ('인천발 KTX 인천공항 연장', 'plan-incheon-ktx-eocheon'), None, None),
    (4, N, '오송연결선', 'plan-osong-connector', ('오송연결선', None), None, None),
    (4, C, '광주~대구 철도', 'plan-gwangju-daegu-gwangjusongjeong-seodaegu', None, None, None),
    (4, C, '원주연결선', 'plan-wonjuyeongyeolseon-wonju-manjong', None, None, None),
    (4, C, '평택부발선', 'plan-pyeongtaekbubalseon-pyeongtaek-bubal', None, None, None),
    (5, N, '수서고속선 수서~평택 2복선화', 'plan-suseo-hsr-suseo-pyeongtaek-2nd-double', ('수서고속선 수서~평택 2복선화', None), None, None),
    (5, N, '경부일반선 의왕~천안 3복선화', 'plan-gyeongbu-line-uiwang-cheonan-3rd-track', ('경부선 의왕~천안 3복선화', None), None, None),
    (5, N, '경강선 삼동~부발 2복선화', 'plan-gyeonggang-samdong-bubal-2nd-double', ('경강선 삼동~부발 2복선화', None), None, None),
    (5, C, '경부고속선 광명~평택 2복선화', 'plan-gyeongbugosokseon-gwangmyeong-pyeongtaek', None, None, None),
    (5, C, '분당선(왕십리~청량리)', 'plan-bundangseon-wangsimni-cheongryangri', None, None, None),
    (5, N, '평창~정선선', 'plan-pyeongchang-jeongseon-line', ('평창~정선선', None), None, '공청회 목록 표기 "평창정선선"'),
    (5, C, '경북선 단선전철화', 'plan-gyeongbukseon-jeomchon-yeongju', None, None, None),
    (6, N, '경부선~포승평택선 연결선', 'plan-gyeongbu-poseung-pyeongtaek-connector', ('경부선~포승평택선 연결선', None), None, None),
    (6, N, '포승평택선~서해선 연결선', 'plan-poseung-pyeongtaek-seohae-connector', ('포승평택선~서해선 연결선', None), None, None),
    (6, N, '국가식품클러스터 인입선', 'plan-gukgasikpumkeulreoseuteosaneopseon-dongiksan-sinhojang-wanjusandan', None, None, '4차 추가검토에서 신규로'),
    (6, N, '청주공항~김천', 'plan-cheongju-airport-gimcheon', ('청주공항~김천 철도', None), None, None),
    (6, N, '김천~구미~신공항~의성', 'plan-gimcheon-gumi-new-airport-uiseong', ('김천~구미~신공항~의성 철도', None), None, None),
    (6, N, '사천우주항공선', 'plan-sacheon-aerospace-line', ('사천우주항공선', None), None, None),
    (6, N, '고흥우주선', 'plan-goheung-space-line', ('고흥우주선', None), None, None),
    (6, C, '대합산단산업선', 'plan-daehapsandansaneopseon-daegusandan-daehapsandan', None, None, None),
    (6, C, '동해신항선', 'plan-donghaesinhangseon-samcheokaebyeon-donghaesinhang', None, None, None),
    (6, C, '공항철도 급행화', 'plan-gonghangcheoldo-seouryeok-incheongukjegonghang', None, None, None),
    (7, N, '경원선 전철화(연천~백마고지)', 'plan-gyeongwon-yeoncheon-baengmagoji-electrification', ('경원선 전철화(연천~백마고지)', None),
     'pi-national-rail-4-gyeongwonseon-yeoncheon-woljeongri', '4차 추가검토 연천~월정리와 구간이 달라 새 사업 + 승계(사용자 결정 2026-12-04)'),
    (7, C, '오송 철도종합시험선로', 'plan-cheoldojonghapsiheomseon-osong-cheoldojonghapsiheomseollo', None, None, None),
]
assert len(ROWS) == 75, len(ROWS)

ops = []
missing = []
# 1. 추진방향
prog = get('plan_program', PROGRAM)
dirs = [{'no': n, 'name': nm, 'task_name': None, 'locator': None, 'note': None} for n, nm in DIRECTIONS]
if [(d['no'], d['name']) for d in prog.get('directions', [])] != [(n, nm) for n, nm in DIRECTIONS]:
    ops.append({'op': 'update', 'entity_type': 'plan_program', 'id': PROGRAM, 'data': {'directions': dirs},
                'expected_version': prog['version']})

# 2. 새 계획 사업 + 반영 항목
for ord_, (d, cls, title, plan_id, new, pred, note) in enumerate(ROWS, start=1):
    kind = '신규 사업(주요추진과제)' if cls == N else '이월 사업'
    if new:
        name, related = new
        if not get('plan', plan_id):
            data = {'id': plan_id, 'name_ko': name, 'scope': 'line', 'checked_at': TODAY,
                    'description': DESC.format(kind=kind, d=d, dn=DN[d]),
                    'sources': [{'source_id': SRC, 'field': None, 'locator': None, 'note': f'공청회 목록 "{title}"'}]}
            if related:
                data['relations'] = [{'target_plan_id': related, 'relation': 'related', 'source_id': SRC,
                                      'note': '본선(앞 사업)과 별도 사업(연장 등 — 사용자 결정 2026-12-04)'}]
            ops.append({'op': 'create', 'entity_type': 'plan', 'data': data})
    elif not get('plan', plan_id):
        missing.append(plan_id)
    item = {'program_id': PROGRAM, 'title': title, 'class': cls, 'direction_no': d, 'ord': ord_, 'source_id': SRC,
            'note': note}
    if pred:
        item['predecessors'] = [{'from_item_id': pred, 'note': note}]
    if plan_id == 'plan-gyeonggi-nambu-wide-area-rail':
        cur = get('plan_item', 'pi-national-rail-5-gyeonggi-nambu-wide-area-rail')
        upd = {k: v for k, v in item.items() if k != 'program_id' and cur.get(k) != v}
        ops.append({'op': 'update', 'entity_type': 'plan_item', 'id': cur['id'], 'data': upd, 'expected_version': cur['version']})
        continue
    iid = f"pi-national-rail-5-{plan_id.removeprefix('plan-')}"
    if get('plan_item', iid):
        continue
    ops.append({'op': 'create', 'entity_type': 'plan_item',
                'data': {'id': iid, 'checked_at': TODAY, 'plans': [{'plan_id': plan_id, 'part': None}], **item}})

if missing:
    sys.exit(f'없는 계획 사업: {missing}')
print('새 계획 사업', sum(1 for o in ops if o['entity_type'] == 'plan'), '· 새 항목', sum(1 for o in ops if o['entity_type'] == 'plan_item' and o['op'] == 'create'))
submit('제5차 국가철도망 구축계획(안) 공청회 — 추진방향 7·신규 49·이월 26(기시행 제외)',
       '국토교통부 제5차 국가철도망 구축계획 공청회 자료(src-molit-nrp5-public-hearing, 고시 전 계획안). docs/research/nrp5-projects.md 사용자 결정 절. '
       '사업구간·연장·사업비·구분은 원문 표 확보 전 비움. 기시행 사업은 넣지 않음.',
       ops, APPLY)
