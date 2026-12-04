"""제4차 국가철도망 구축계획 반영 항목을 원문대로 정리한다 — 2026-12-04(docs/design/plan-program-page.md 7절, 0011 뒤).

원문: 국토교통부 「제4차 국가철도망 구축계획」(출처 src-molit-nrp4-plan, 쪽 = 원문 쪽 번호). 정리 표 docs/research/nrp4-projects.md.
  1. 4차 항목 70건 고침: 노선명·추진방향·분류(원문 "*" = 이월 15)·쪽·문서 순서·각주·출처(원문 계획서)·구간 표기(각주 번호 뗌)
  2. 4차 기시행 사업 55건 새로(기존 기시행 2건과 합쳐 57) — 같은 사업을 가리키는 앞 회차 항목의 계획 사업에 잇는다.
     구로차량기지 이전은 계획 사업이 없어 새로 만든다(plan-guro-depot-relocation, 범위 시설)
  3. 4차 대구산단~대합산단(원문 "*") ← 3차 서대구~대합산단 분할 간선(서대구~대구산단은 같은 사업이라 계산)
  4. 3차: 원문 "*"(2차 계획에 기포함) 13건 → 이월, "계획중 사업" → 신규(소분류 그대로 — 사용자 결정 2026-12-04),
     인덕원~수원(동탄) 중복 항목 하나로(1호선 연장 사업은 인입선으로 같은 항목에)
공식 원문으로 확인한 값이라 바로 반영한다(data-apply-rule). 사용: python3 nrp4_items_2026_12_04.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import get, submit

APPLY = '--apply' in sys.argv
SRC = 'src-molit-nrp4-plan'
PROGRAM = 'pp-national-rail-4'
TODAY = '2026-12-04'

# --- 원문 표(nrp4-projects.md 와 같은 순서) ---
# (ord, 구분, 노선명, 사업구간, 사업내용, 연장, 총사업비, 분류, 추진방향, 쪽, 각주)
H,C,W='high_speed','conventional','wide_area'
F1='전 열차 운행은 사업타당성 검토 및 운영비용 부담주체 결정 후 광역철도로 지정하여 추진(원문 각주)'
ROWS=[
(1,H,'경부고속선','수색∼서울∼광명','복선전철',26.6,22285,'carried',1,'p.48',None),
(2,H,'경부고속선','광명∼평택','2복선전철화',66.3,56942,'new',1,'p.48',None),
(3,W,'분당선','왕십리∼청량리','단선전철',1.0,820,'new',1,'p.48',None),
(4,C,'문경·경북선','문경∼점촌∼김천','단선전철',70.7,11437,'carried',1,'p.48','노선명 "문경·경북선" = 문경선과 경북선(참고 표 p.56 은 "문경ㆍ점촌선")'),
(5,C,'공항철도','서울역∼인천국제공항','급행화',63.9,4912,'new',1,'p.48',None),
(6,C,'경북선','점촌∼영주','단선전철화',55.2,2709,'carried',1,'p.48',None),
(7,H,'경부고속선','평택∼오송','2복선전철화',45.7,34477,'continued',1,'p.49',None),
(8,C,'여주원주선','여주∼원주','복선전철',22.0,9017,'continued',1,'p.49',None),
(9,C,'수서광주선','수서∼광주','복선전철',18.4,8709,'continued',1,'p.49',None),
(10,C,'경전선','진주∼광양','전철화',55.0,1685,'continued',1,'p.49',None),
(11,C,'경전선','광주송정∼순천','단선전철화',122.2,17703,'continued',1,'p.49',None),
(12,C,'장항선','신창∼대야','복선전철화',118.6,8229,'continued',1,'p.49',None),
(13,C,'동해선','포항∼동해','전철화',172.8,4875,'continued',1,'p.49',None),
(14,C,None,'구로차량기지 이전',None,None,9368,'continued',1,'p.49',None),
(15,H,'서해선∼경부고속선 연결선','화성향남∼경부고속선','복선전철(직결선)',7.1,5491,'new',2,'p.49','경부고속선 광명∼평택 및 서울∼금천구청 간 선로용량, 안전 등에 영향을 주지 않는 범위 내에서 사업추진(원문 각주)'),
(16,C,'광주∼대구','광주송정∼서대구','단선전철',198.8,45158,'new',2,'p.49',None),
(17,C,'평택부발선','평택∼부발','단선전철',62.2,22383,'carried',2,'p.49',None),
(18,C,'원주연결선','원주∼만종','복선전철(직결선)',6.6,6371,'new',2,'p.49',None),
(19,C,'동해선','삼척∼강릉','단선전철(고속화)',43.0,12744,'new',2,'p.49',None),
(20,C,'전라선','익산∼여수','복선전철(고속화)',89.2,30357,'new',2,'p.49',None),
(21,C,'호남선','가수원∼논산','복선전철(고속화)',17.8,7415,'carried',2,'p.49',None),
(22,H,'경부고속선','대구∼부산, 대전·대구 도심구간','복선전철',169.5,82368,'continued',2,'p.50',None),
(23,H,'호남고속선','광주∼목포(2단계)','복선전철',77.6,24752,'continued',2,'p.50',None),
(24,H,'화성고속연결선(인천발 KTX)','어천역∼경부고속선','복선전철',6.2,3936,'continued',2,'p.50',None),
(25,H,'평택고속연결선(수원발 KTX)','서정리역∼수도권고속선','복선전철',9.5,2702,'continued',2,'p.50',None),
(26,C,'경전선','부전∼마산','복선전철',32.7,15767,'continued',2,'p.50','부전∼마산 전동열차 운행은 사업타당성 검토 및 운영비용 부담주체 결정 후 광역철도로 지정하여 추진(원문 각주)'),
(27,C,'경전선','보성∼임성리','단선전철',82.5,16014,'continued',2,'p.50',None),
(28,C,'동해선','부전∼울산','복선전철',65.8,28338,'continued',2,'p.50',None),
(29,C,'동해선','울산∼포항','복선전철',76.5,26734,'continued',2,'p.50','태화강∼송정 전동열차 운행은 사업타당성 검토 및 운영비용 부담주체 결정 후 광역철도로 지정하여 추진(원문 각주)'),
(30,C,'동해선','포항∼삼척','단선철도',166.3,34173,'continued',2,'p.50',None),
(31,C,'중앙선','원주∼제천','복선전철',44.1,11789,'continued',2,'p.50',None),
(32,C,'중앙선','도담∼영천','복선전철',145.1,41160,'continued',2,'p.50',None),
(33,C,'중앙선','영천∼신경주','복선전철',20.4,5618,'continued',2,'p.50',None),
(34,C,'서해선','대곡∼소사','복선전철',18.4,15768,'continued',2,'p.50',None),
(35,C,'서해선','원시∼홍성','복선전철',90.0,40838,'continued',2,'p.50',None),
(36,C,'장항선','2단계(신성∼주포, 남포∼간치)','단선철도',32.4,8823,'continued',2,'p.50',None),
(37,C,'장항선','익산∼대야','복선전철',14.3,4946,'continued',2,'p.50',None),
(38,C,'대구선','동대구∼영천','복선전철',38.6,7628,'continued',2,'p.50',None),
(39,C,'중부내륙선','부발∼문경','단선전철',93.2,24169,'continued',2,'p.50',None),
(40,C,'인덕원수원선','인덕원∼동탄','복선전철',37.1,28329,'continued',2,'p.50',None),
(41,C,None,'천안∼청주공항','복선전철',59.0,8217,'continued',2,'p.50',None),
(42,C,'월곶판교선','월곶∼판교','복선전철',34.2,21752,'continued',2,'p.50',None),
(43,C,'남부내륙선','김천∼거제','복선전철',173.3,49874,'continued',2,'p.50',None),
(44,C,'강원선','춘천∼속초','단선전철',94.0,22840,'continued',2,'p.50',None),
(45,C,'충북선','조치원∼봉양','복선전철(고속화)',87.8,12807,'continued',2,'p.50',None),
(46,W,'충청권광역철도(2단계)','신탄진∼조치원','복선전철(기존선)',22.6,364,'carried',3,'p.51',None),
(47,W,'충청권광역철도(3단계)','강경∼계룡','복선전철(기존선)',40.7,511,'new',3,'p.51',None),
(48,W,'대구권광역철도(2단계)','김천∼구미','복선전철(기존선)',22.9,458,'new',3,'p.51',None),
(49,W,'대전∼세종∼충북 광역철도','반석∼조치원∼청주공항','복선전철',49.4,21022,'new',3,'p.51','오송∼청주공항 간 구체적인 노선계획은 청주도심 경유 노선을 포함한 대안별 경제성 및 지역발전 영향 등을 고려하여 최적대안으로 검토·추진(원문 각주)'),
(50,W,'광주∼나주 광역철도','상무역∼나주역','복선전철',28.1,15235,'new',3,'p.51',None),
(51,W,'대구1호선 영천 연장','경산 하양역∼금호','복선전철',5.0,2052,'new',3,'p.51',None),
(52,W,'대구∼경북 광역철도','서대구∼의성','복선전철',61.3,20444,'new',3,'p.51','대도시권 광역교통법 시행령의 광역철도 지정기준을 충족하지 못하는 사업은 관련규정 개정 후 광역철도로 지정한 후 사업 추진(원문 ※)'),
(53,W,'부산∼양산∼울산 광역철도','부산 노포∼울산역','복선전철',50.0,10631,'new',3,'p.51',None),
(54,W,'동남권순환 광역철도','진영∼울산역','복선전철',51.4,19354,'new',3,'p.51',None),
(55,W,'동탄∼청주공항 광역철도','동탄∼청주공항','단선전철',78.8,22466,'new',3,'p.51',None),
(56,W,'용문∼홍천 광역철도','용문∼홍천','단선전철',34.1,8537,'new',3,'p.51',None),
(57,W,'대구권광역철도','구미∼경산','광역전철(기존선활용)',61.9,1515,'continued',3,'p.52',None),
(58,W,'대구1호선 하양 연장','안심∼하양','복선전철',8.9,3428,'continued',3,'p.52',None),
(59,W,'충청권광역철도','계룡∼신탄진(1단계)','광역전철(기존선활용)',35.4,2307,'continued',3,'p.52',None),
(60,W,'충청권광역철도','오정∼옥천','광역전철(기존선활용)',20.2,227,'continued',3,'p.52',None),
(61,W,'서부권 광역급행철도','장기역∼부천종합운동장역','복선전철',21.1,22475,'new',4,'p.53','수도권광역급행철도 B노선(송도∼마석) 사업자와의 협의를 거쳐 부천종합운동장역에서 B노선을 공용하여 용산역 등 서울도심까지 열차 직결운행 추진(원문 각주)'),
(62,W,'별내선 연장','별내역∼별가람역','복선전철',3.2,2384,'new',4,'p.53',None),
(63,W,'송파하남선','오금∼하남시청','복선전철',12.0,15401,'new',4,'p.53',None),
(64,W,'강동하남남양주선','강동∼하남∼남양주','복선전철',18.1,21032,'new',4,'p.53',None),
(65,W,'위례과천선','복정∼정부과천청사','복선전철',22.9,16990,'carried',4,'p.53',None),
(66,W,'고양은평선','새절∼고양시청','복선전철',13.9,14100,'new',4,'p.53',None),
(67,W,'인천 2호선 고양 연장','인천 서구∼고양 일산서구','복선전철',18.5,17502,'new',4,'p.53',None),
(68,W,'위례삼동선','위례∼삼동','복선전철',10.4,8168,'new',4,'p.53',None),
(69,W,'일산선 연장','대화∼금릉','복선전철',10.9,12127,'carried',4,'p.53',None),
(70,W,'분당선 연장','기흥∼오산','복선전철',16.9,16015,'new',4,'p.53',None),
(71,W,'신분당선','호매실∼봉담','단선전철',7.0,4374,'carried',4,'p.53',None),
(72,W,'신분당선 서북부연장','용산∼삼송','복선전철',20.2,18002,'carried',4,'p.53','신분당선 서북부연장 사업은 지자체 시행 광역철도로 추진(원문 각주)'),
(73,W,'대장홍대선','부천대장∼홍대입구','복선전철',20.0,21526,'carried',4,'p.53',None),
(74,W,'제2경인선','청학∼노온사','복선전철',21.9,16879,'new',4,'p.53',None),
(75,W,'신구로선','시흥대야∼목동','복선전철',12.4,9430,'new',4,'p.53',None),
(76,W,'수인선','수원∼인천','복선전철',52.8,20074,'continued',4,'p.53',None),
(77,W,'신안산선','안산∼여의도, 여의도∼서울','복선전철',44.6,43907,'continued',4,'p.53',None),
(78,W,'신분당선','용산∼강남','복선전철',7.8,16470,'continued',4,'p.53',None),
(79,W,'신분당선','광교∼호매실','복선전철',9.7,7981,'continued',4,'p.53',None),
(80,W,'진접선','당고개∼진접','복선전철',14.9,14124,'continued',4,'p.53',None),
(81,W,'수도권광역급행철도','삼성∼동탄','복선전철',39.5,19187,'continued',4,'p.53',None),
(82,W,'수도권광역급행철도','파주∼삼성','복선전철',42.6,33520,'continued',4,'p.53',None),
(83,W,'수도권광역급행철도','송도∼마석','복선전철',82.7,59038,'continued',4,'p.53',None),
(84,W,'수도권광역급행철도','수원∼덕정','복선전철',74.8,43088,'continued',4,'p.53',None),
(85,W,'별내선','암사∼별내','복선전철',12.9,13162,'continued',4,'p.53',None),
(86,W,'하남선','상일∼검단산','복선전철',7.7,9787,'continued',4,'p.53',None),
(87,W,'도봉산∼포천선','도봉산∼옥정','단선전철',15.1,6412,'continued',4,'p.53',None),
(88,W,'도봉산∼포천선','옥정∼포천','단선전철',17.5,11762,'continued',4,'p.53',None),
(89,C,'새만금선','대야∼새만금항','단선전철',47.2,13569,'carried',5,'p.54',None),
(90,C,'대합산단산업선','대구산단∼대합산단','단선전철',5.4,2653,'carried',5,'p.54',None),
(91,C,'동해신항선','삼척해변∼동해신항','단선철도',3.6,1650,'carried',5,'p.54',None),
(92,C,'부산신항 연결지선','부산신항선∼부전마산선','단선전철(연결선)',6.5,2151,'carried',5,'p.54',None),
(93,C,'철도종합시험선로','오송 철도종합시험선로','단선전철',3.6,1071,'new',5,'p.54',None),
(94,C,'포승평택선','포승∼평택','단선철도',30.3,7161,'continued',5,'p.54',None),
(95,C,'군장산단선','대야∼군장산단','단선철도',28.6,6167,'continued',5,'p.54',None),
(96,C,'대구산업선','서대구∼대구산단','단선전철',34.2,13105,'continued',5,'p.54',None),
(97,C,'아산석문산단선','합덕∼석문산단','단선전철',31.0,9538,'continued',5,'p.54',None),
(98,C,'경원선','동두천∼연천','단선전철',20.8,4712,'continued',7,'p.55',None),
(99,C,'경원선','백마고지∼군사분계선(월정리)','단선철도(철도복원)',11.7,1791,'continued',7,'p.55',None),
(100,C,'경의선','문산∼도라산','단선전철화',9.7,388,'continued',7,'p.55',None),
(101,C,'동해선','강릉∼제진','단선전철',111.7,27406,'continued',7,'p.55',None),
]
REVIEW=[('인천2호선 안양 연장','인천대공원∼안양','복선전철',21.8,None),('서울6호선 구리남양주 연장','신내∼남양주','복선전철',None,None),
('서울2호선 청라 연장','홍대입구(까치산)∼청라','복선전철',None,'대장홍대 사업이 확정된 후 관계 지자체 및 민간사업자 등의 협의를 거쳐 최적대안으로 추진(원문 각주)'),
('서울5호선 김포검단 연장','방화역∼검단∼김포','복선전철',None,'노선계획 및 차량기지 등 관련시설에 대한 지자체 간 합의 시 타당성 분석을 거쳐 추진(원문 각주)'),
('경강선 연장','삼동∼안성','단선전철',59.4,None),('별내선 의정부 연장','별가람∼탑석','복선전철',8.7,None),('조리금촌선(통일로선)','삼송∼금촌','복선전철',17.8,None),
('교외선','의정부∼능곡','단선전철',28.9,None),('인천신항선','월곶∼인천신항','단선철도',12.5,None),('경원선','연천∼월정리','단선전철화',29.3,None),
('전주김천선','전주∼김천','단선전철',101.1,'사전타당성조사 등을 통해 타당성이 확보되는 대안노선이 있는지 추가검토하고, 타당성이 인정되는 노선이 있는 경우 사업 추진(원문 각주)'),
('점촌안동선','점촌∼신도청∼안동','단선전철',47.9,None),('보령선','보령∼조치원','단선전철',82.1,None),('내포태안선','내포∼태안','단선전철',57.6,None),
('국가식품클러스터산업선','동익산 신호장∼완주산단','단선철도',11.4,None),('중부권 동서횡단선','서산∼울진','단선전철',322.4,None),('창원산업선','창녕 대합산단∼창원','단선전철',46.3,None),
('구미산단선','사곡∼구미산단','단선철도',8.3,None),('대산항선','석문산단∼대산항','단선철도',18.6,None),('의성영덕선','의성∼영덕','단선전철',71.9,None),
('원주춘천선','원주∼춘천','단선전철',50.7,None),('마산신항선','마산∼마산신항','단선전철',13.3,None),('태백영동선','제천∼삼척','복선전철',125.4,None),('군산목포선','군산∼목포','복선전철',121.0,None)]
for k,(ln,sec,ct,km,nt) in enumerate(REVIEW):
    ROWS.append((102+k,None,ln,sec,ct,km,None,'review',None,'p.58',nt))
assert len(ROWS)==125

# --- 기존 항목 대응·새 항목의 계획 사업(앞 회차 항목에서) ---
EXISTING={1: 'pi-national-rail-4-gyeongbugosokseon-susaek-seoul-gwangmyeong', 2: 'pi-national-rail-4-gyeongbugosokseon-gwangmyeong-pyeongtaek', 3: 'pi-national-rail-4-bundangseon-wangsimni-cheongryangri', 4: 'pi-national-rail-4-mungyeong-jeomchonseon-mungyeong-jeomchon-gimcheon', 5: 'pi-national-rail-4-gonghangcheoldo-seouryeok-incheongukjegonghang', 6: 'pi-national-rail-4-gyeongbukseon-jeomchon-yeongju', 15: 'pi-national-rail-4-seohaeseon-gyeongbugosokseon-yeongyeolseon-hwaseong-hyangnam-gyeongbugosokseon', 16: 'pi-national-rail-4-gwangju-daegu-gwangjusongjeong-seodaegu', 17: 'pi-national-rail-4-pyeongtaekbubalseon-pyeongtaek-bubal', 18: 'pi-national-rail-4-wonjuyeongyeolseon-wonju-manjong', 19: 'pi-national-rail-4-donghaeseon-samcheok-gangreung', 20: 'pi-national-rail-4-jeollaseon-iksan-yeosu', 21: 'pi-national-rail-4-honamseon-gasuwon-nonsan', 27: 'pi-national-rail-4-boseong-imseongri-cheoldo-boseong-imseongri', 46: 'pi-national-rail-4-chungcheonggwon-gwangyeokcheoldo-2dangye-sintanjin-jochiwon', 47: 'pi-national-rail-4-chungcheonggwon-gwangyeokcheoldo-3dangye-ganggyeong-gyeryong', 48: 'pi-national-rail-4-daegugwon-gwangyeokcheoldo-2dangye-gimcheon-gumi', 49: 'pi-national-rail-4-daejeon-sejong-chungbuk-gwangyeokcheoldo-banseok-jochiwon-cheongjugonghang', 50: 'pi-national-rail-4-gwangju-naju-gwangyeokcheoldo-sangmuyeok-najuyeok', 51: 'pi-national-rail-4-daegu1hoseon-yeongcheon-yeonjang-gyeongsan-hayangyeok-geumho', 52: 'pi-national-rail-4-daegu-gyeongbuk-gwangyeokcheoldo-seodaegu-uiseong', 53: 'pi-national-rail-4-busan-yangsan-ulsan-gwangyeokcheoldo-busan-nopo-ulsanyeok', 54: 'pi-national-rail-4-dongnamgwonsunhwan-gwangyeokcheoldo-jinyeong-ulsanyeok', 55: 'pi-national-rail-4-dongtan-cheongjugonghang-gwangyeokcheoldo-dongtan-cheongjugonghang', 56: 'pi-national-rail-4-yongmun-hongcheon-gwangyeokcheoldo-yongmun-hongcheon', 61: 'pi-national-rail-4-seobugwon-gwangyeokgeupaengcheoldo-janggiyeok-bucheonjonghabundongjangyeok', 62: 'pi-national-rail-4-byeolnaeseon-yeonjang-byeolnaeyeok-byeolgaramyeok', 63: 'pi-national-rail-4-songpahanamseon-ogeum-hanamsicheong', 64: 'pi-national-rail-4-gangdonghanamnamyangjuseon-gangdong-hanam-namyangju', 65: 'pi-national-rail-4-wiryegwacheonseon-bokjeong-jeongbugwacheoncheongsa', 66: 'pi-national-rail-4-goyangeunpyeongseon-saejeol-goyangsicheong', 67: 'pi-national-rail-4-incheon-2hoseon-goyang-yeonjang-incheon-seogu-goyang-ilsan-seogu', 68: 'pi-national-rail-4-wiryesamdongseon-wirye-samdong', 69: 'pi-national-rail-4-ilsanseon-yeonjang-daehwa-geumreung', 70: 'pi-national-rail-4-bundangseon-yeonjang-giheung-osan', 71: 'pi-national-rail-4-sinbundangseon-homaesil-bongdam', 72: 'pi-national-rail-4-sinbundangseon-seobukbu-yeonjang-yongsan-samsong', 73: 'pi-national-rail-4-daejanghongdaeseon-bucheondaejang-hongdaeipgu', 74: 'pi-national-rail-4-je2gyeonginseon-cheonghak-noonsa', 75: 'pi-national-rail-4-singuroseon-siheungdaeya-mokdong', 89: 'pi-national-rail-4-saemangeumseon-daeya-saemangeumhang', 90: 'pi-national-rail-4-daehapsandansaneopseon-daegusandan-daehapsandan', 91: 'pi-national-rail-4-donghaesinhangseon-samcheokaebyeon-donghaesinhang', 92: 'pi-national-rail-4-busansinhang-yeongyeoljiseon-busansinhangseon-bujeonmasanseon', 93: 'pi-national-rail-4-cheoldojonghapsiheomseon-osong-cheoldojonghapsiheomseollo', 97: 'pi-national-rail-4-asansandan-inipcheoldo-hapdeok-asansandan', 102: 'pi-national-rail-4-incheon2hoseon-anyang-yeonjang-incheondaegongwon-anyang', 103: 'pi-national-rail-4-seoul6hoseon-gurinamyangju-yeonjang-sinnae-namyangju', 104: 'pi-national-rail-4-seoul2hoseon-cheongra-yeonjang-hongdaeipgu-kkachisan-cheongra-1', 105: 'pi-national-rail-4-seoul5hoseon-gimpogeomdan-yeonjang-banghwayeok-geomdan-gimpo-2', 106: 'pi-national-rail-4-gyeonggangseon-yeonjang-samdong-anseong', 107: 'pi-national-rail-4-byeolnaeseon-uijeongbu-yeonjang-byeolgaram-tapseok', 108: 'pi-national-rail-4-jorigeumchonseon-tongilroseon-samsong-geumchon', 109: 'pi-national-rail-4-gyooeseon-uijeongbu-neunggok', 110: 'pi-national-rail-4-incheonsinhangseon-wolgot-incheonsinhang', 111: 'pi-national-rail-4-gyeongwonseon-yeoncheon-woljeongri', 112: 'pi-national-rail-4-jeonjugimcheonseon-jeonju-gimcheon-3', 113: 'pi-national-rail-4-jeomchonandongseon-jeomchon-sindocheong-andong', 114: 'pi-national-rail-4-boryeongseon-boryeong-jochiwon', 115: 'pi-national-rail-4-naepotaeanseon-naepo-taean', 116: 'pi-national-rail-4-gukgasikpumkeulreoseuteosaneopseon-dongiksan-sinhojang-wanjusandan', 117: 'pi-national-rail-4-jungbugwon-dongseohoengdanseon-seosan-uljin', 118: 'pi-national-rail-4-changwonsaneopseon-changnyeong-daehapsandan-changwon', 119: 'pi-national-rail-4-gumisandanseon-sagok-gumisandan', 120: 'pi-national-rail-4-daesanhangseon-seongmunsandan-daesanhang', 121: 'pi-national-rail-4-uiseongyeongdeokseon-uiseong-yeongdeok', 122: 'pi-national-rail-4-wonjuchuncheonseon-wonju-chuncheon', 123: 'pi-national-rail-4-masansinhangseon-masan-masansinhang', 124: 'pi-national-rail-4-taebaegyeongdongseon-jecheon-samcheok', 125: 'pi-national-rail-4-gunsanmokposeon-gunsan-mokpo'}
NEW_PLANS={7: [('plan-pyeongtaek-osong-2nd-double-track', None)], 8: [('plan-gyeonggang-yeoju-wonju', None)], 9: [('plan-suseo-gwangju-line', None)], 10: [('plan-gyeongjeonseon-jinju-gwangyang-jinju-gwangyang', None)], 11: [('plan-gyeongjeonseon-gwangjusongjeong-suncheon', None)], 12: [('plan-janghangseon-onyangoncheon-gunsan-bokseonjeoncheolhwa-onyangoncheon-gu', None)], 13: [('plan-donghaeseon-pohang-donghae-pohang-donghae', None)], 14: [('plan-guro-depot-relocation', None)], 22: [('plan-gyeongbu-hsr-phase2', None)], 23: [('plan-honam-hsr-gomagwon-imseongri', None)], 24: [('plan-incheon-ktx-eocheon', None)], 25: [('plan-suwon-ktx-seojeongri', None)], 26: [('plan-bujeon-masan-line', None)], 28: [('plan-donghaenambuseon-busan-ulsan-busan-ulsan', None)], 29: [('plan-donghaeseon-ulsan-pohang-ulsan-pohang', None)], 30: [('plan-donghaeseon-pohang-samcheok-pohang-samcheok', None)], 31: [('plan-jungangseon-wonju-jecheon-wonju-jecheon', None)], 32: [('plan-jungangseon-dodam-yeongcheon-dodam-yeongcheon', None)], 33: [('plan-jungangseon-yeongcheon-singyeongju', None)], 34: [('plan-daegok-sosa-line', None)], 35: [('plan-seohaeseon-hongseong-songsan-yesan-yamok', None)], 36: [('plan-janghangseon-onyangoncheon-gunsan-gaeryang-onyangoncheon-gunsan', None)], 37: [('plan-janghangseon-iksan-daeya-iksan-daeya', None)], 38: [('plan-daeguseon-dongdaegu-yeongcheon-dongdaegu-gyeongju', None)], 39: [('plan-yeoju-mungyeong-cheoldo-yeoju-chungju', None)], 40: [('plan-indeogwon-dongtan-line', None), ('plan-sudogwon-1-dongtan-ext', '서동탄∼동탄(인입선)')], 41: [('plan-cheonan-cheongjugonghangseon-cheonan-cheongjugonghang', None)], 42: [('plan-wolgot-pangyo-line', None)], 43: [('plan-southern-inland-line', None)], 44: [('plan-chuncheon-sokcho-cheoldo-chuncheon-sokcho', None)], 45: [('plan-chungbukseon-jochiwon-bongyang', None)], 57: [('plan-daegu-wide-area-rail', None)], 58: [('plan-daegu1hoseon-yeonjang-ansim-hayang', None)], 59: [('plan-chungcheong-wide-area-rail-1', None)], 60: [('plan-chungcheong-wide-area-rail-okcheon', None)], 76: [('plan-suinseon-suwon-incheon-suwon-incheon', None)], 77: [('plan-sinansan-line', None)], 78: [('plan-shinbundang-yongsan-gangnam', None)], 79: [('plan-shinbundang-gwanggyo-homaesil', None)], 80: [('plan-jinjeop-line', None)], 81: [('plan-gtx-samseong-dongtan', None)], 82: [('plan-gtx-a-unjeong-samseong', None)], 83: [('plan-gtx-b', None)], 84: [('plan-gtx-c', None)], 85: [('plan-byeollae-line', None)], 86: [('plan-hanam-line', None)], 87: [('plan-dobongsanpocheonseon-dobongsan-pocheon', '도봉산∼옥정')], 88: [('plan-dobongsanpocheonseon-dobongsan-pocheon', '옥정∼포천')], 94: [('plan-poseung-pyeongtaek-cheoldo-poseung-pyeongtaek', None)], 95: [('plan-gunjangsandan-inipcheoldo-daeya-gunjangsandan', None)], 96: [('plan-daegusaneopseon-seodaegu-daehapsandan', None)], 98: [('plan-gyeongwonseon-dongducheon-yeoncheon-soyosan-sintalli', None)], 99: [('plan-gyeongwonseon-baengmagoji-gunsabungyeseon', None)], 100: [('plan-gyeonguiseon-munsan-dorasan', None)], 101: [('plan-donghaeseon-gangreung-jejin-gangreung-jeojin', None)]}
STARS3=['pi-national-rail-3-suseo-gwangju-line', 'pi-national-rail-3-gyeongjeonseon-jinju-gwangyang-jinju-gwangyang', 'pi-national-rail-3-gyeongjeonseon-gwangjusongjeong-suncheon', 'pi-national-rail-3-janghangseon-onyangoncheon-gunsan-bokseonjeoncheolhwa-onyangoncheon-gu', 'pi-national-rail-3-southern-inland-line', 'pi-national-rail-3-chuncheon-sokcho-cheoldo-chuncheon-sokcho', 'pi-national-rail-3-chungbukseon-jochiwon-bongyang', 'pi-national-rail-3-gtx-b', 'pi-national-rail-3-gtx-c', 'pi-national-rail-3-chungcheonggwon-gwangyeokcheoldo-2dangye-sintanjin-jochiwon', 'pi-national-rail-3-gumisandanseon-sagok-gumisandan', 'pi-national-rail-3-asansandan-inipcheoldo-hapdeok-asansandan', 'pi-national-rail-3-donghaesinhangseon-samcheokaebyeon-donghaesinhang']
PLANNING3=['pi-national-rail-3-byeollae-line', 'pi-national-rail-3-cheonan-cheongjugonghangseon-cheonan-cheongjugonghang', 'pi-national-rail-3-chungcheong-wide-area-rail-1', 'pi-national-rail-3-daegu-wide-area-rail', 'pi-national-rail-3-daegu1hoseon-yeonjang-ansim-hayang', 'pi-national-rail-3-gtx-a-unjeong-samseong', 'pi-national-rail-3-gtx-samseong-dongtan', 'pi-national-rail-3-gwangyanghang-inipcheoldo-gwangyang-chonam', 'pi-national-rail-3-gyeonggang-yeoju-wonju', 'pi-national-rail-3-indeogwon-dongtan-line', 'pi-national-rail-3-shinbundang-gwanggyo-homaesil', 'pi-national-rail-3-shinbundang-yongsan-gangnam', 'pi-national-rail-3-sinansan-line', 'pi-national-rail-3-sudogwon-1-dongtan-ext', 'pi-national-rail-3-wolgot-pangyo-line']

ITEM_FIELDS = ('ord', 'category', 'line_name', 'section', 'content', 'length_km', 'cost_100m_krw', 'class', 'direction_no', 'locator', 'note')


def row_data(r):
    ord_, cat, ln, sec, ct, km, cost, cls, d, pg, nt = r
    return {'ord': ord_, 'category': cat, 'line_name': ln, 'section': sec, 'content': ct, 'length_km': km,
            'cost_100m_krw': cost, 'class': cls, 'direction_no': d, 'locator': pg, 'note': nt, 'source_id': SRC}


def slug_of(plan_id: str) -> str:
    return plan_id.removeprefix('plan-')


ops = []
diffs = []
# 1. 기존 4차 항목
for r in ROWS:
    iid = EXISTING.get(r[0])
    if not iid:
        continue
    cur = get('plan_item', iid)
    data = row_data(r)
    for k in ('length_km', 'cost_100m_krw', 'category', 'content'):
        if cur.get(k) not in (None, data[k]) and data[k] is not None and str(cur.get(k)) != str(data[k]):
            diffs.append(f'{r[0]} {iid} {k}: {cur.get(k)} → {data[k]}')
    if cur.get('note') and data['note'] and cur['note'] != data['note']:
        data['note'] = f"{cur['note']} · {data['note']}"
    elif cur.get('note') and not data['note']:
        data['note'] = cur['note']
    upd = {k: v for k, v in data.items() if cur.get(k) != v}
    if upd:
        ops.append({'op': 'update', 'entity_type': 'plan_item', 'id': iid, 'data': upd,
                    'expected_version': cur['version']})

# 2. 새 기시행 항목(+ 구로차량기지 이전 계획 사업)
if not get('plan', 'plan-guro-depot-relocation'):
    ops.append({'op': 'create', 'entity_type': 'plan', 'data': {
        'id': 'plan-guro-depot-relocation', 'name_ko': '구로차량기지 이전', 'scope': 'facility', 'checked_at': TODAY,
        'description': '제4차 국가철도망 구축계획(2021) 기시행 사업 「구로차량기지 이전」(철도운영 효율성 제고, 총사업비 9,368억 원, 계획중).',
        'sources': [{'source_id': SRC, 'field': None, 'locator': 'p.49', 'note': '기시행 사업 표'}]}})
used = set()
for r in ROWS:
    plans = NEW_PLANS.get(r[0])
    if not plans:
        continue
    base = f'pi-national-rail-4-{slug_of(plans[0][0])}'
    iid, n = base, 2
    while iid in used or get('plan_item', iid):
        iid, n = f'{base}-{n}', n + 1
    used.add(iid)
    data = {'id': iid, 'program_id': PROGRAM, 'checked_at': TODAY,
            'plans': [{'plan_id': p, 'part': part} for p, part in plans], **row_data(r)}
    ops.append({'op': 'create', 'entity_type': 'plan_item', 'data': data})

# 3. 분할 간선: 3차 서대구~대합산단 → 4차 대구산단~대합산단(원문 "*")
DAEHAP4 = EXISTING[90]
cur = get('plan_item', DAEHAP4)
preds = cur.get('predecessors') or []
if not any(p['from_item_id'] == 'pi-national-rail-3-daegusaneopseon-seodaegu-daehapsandan' for p in preds):
    new_preds = [*({'from_item_id': p['from_item_id'], 'note': p.get('note')} for p in preds),
                 {'from_item_id': 'pi-national-rail-3-daegusaneopseon-seodaegu-daehapsandan',
                  'note': '3차 서대구~대합산단이 4차 기시행 서대구~대구산단과 신규 대구산단~대합산단(원문 "*")으로 나뉨'}]
    op = next((o for o in ops if o.get('id') == DAEHAP4), None)
    if op:
        op['data']['predecessors'] = new_preds
    else:
        ops.append({'op': 'update', 'entity_type': 'plan_item', 'id': DAEHAP4, 'data': {'predecessors': new_preds},
                    'expected_version': cur['version']})

# 4. 3차 정리
for iid in STARS3:
    cur = get('plan_item', iid)
    if cur['class'] != 'carried':
        ops.append({'op': 'update', 'entity_type': 'plan_item', 'id': iid, 'data': {'class': 'carried'},
                    'expected_version': cur['version']})
for iid in PLANNING3:
    if iid == 'pi-national-rail-3-sudogwon-1-dongtan-ext':
        continue
    cur = get('plan_item', iid)
    if cur['class'] != 'new':
        ops.append({'op': 'update', 'entity_type': 'plan_item', 'id': iid, 'data': {'class': 'new'},
                    'expected_version': cur['version']})
dup = get('plan_item', 'pi-national-rail-3-sudogwon-1-dongtan-ext')
if dup and not dup.get('deleted_at'):
    main = get('plan_item', 'pi-national-rail-3-indeogwon-dongtan-line')
    plans = [{'plan_id': p['plan_id'], 'part': p.get('part')} for p in main['plans']]
    if not any(p['plan_id'] == 'plan-sudogwon-1-dongtan-ext' for p in plans):
        plans.append({'plan_id': 'plan-sudogwon-1-dongtan-ext', 'part': '서동탄∼동탄(인입선)'})
    for o in ops:
        if o.get('id') == main['id']:
            o['data']['plans'] = plans
            break
    else:
        ops.append({'op': 'update', 'entity_type': 'plan_item', 'id': main['id'], 'data': {'plans': plans},
                    'expected_version': main['version']})
    ops.append({'op': 'delete', 'entity_type': 'plan_item', 'id': dup['id'],
                'reason': '3차 인덕원~수원(동탄) 중복 — 같은 줄의 항목에 1호선 연장(인입선)을 함께 이음'})

print('\n'.join(diffs) or '기존 값과 다른 연장·사업비·구분·내용 없음')
submit('제4차 국가철도망 반영 항목 원문 정리(추진방향·이월·노선명·기시행 57) + 3차 이월·계획중 정리',
       '국토교통부 제4차 국가철도망 구축계획 원문(src-molit-nrp4-plan, 쪽 = 원문 쪽 번호)·제3차 원문(src-molit-nrp3-plan). '
       'docs/research/nrp4-projects.md, docs/design/plan-program-page.md 7절. 분류는 원문 기준(이월 = 원문 "*", 사용자 결정 2026-12-04).',
       ops, APPLY)
