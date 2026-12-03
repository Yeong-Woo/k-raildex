# 외부 기준 자료 대조 — 정거장 주소 (2026-12-03)

`tools/xlsx-reconcile/examples/ext_address_evidence_2026_12_03.py` 의 판정. 대상 = 자기 주소를 가진 정거장의 도로명·지번이 외부 기준 자료(우선순위 1위 자료)와 다른 것.
근거 = VWorld 지오코더(“지하”를 떼고 조회, 돌려준 번호가 같을 때만 찾음)와 정거장 좌표까지 거리.

- **교체 51칸**(`cs-2026-12-03-5508edac`): 자료 주소만 찾아지거나, 자료 주소가 정거장에 100m 이상 더 가깝고 500m 안.
- **그대로 215칸**: 우리 주소가 정거장에 더 가깝거나 우리 것만 찾아짐(자료 쪽 오타·다른 출입구 주소 등).
- **애매 28칸**(아래): 둘 다 못 찾았거나 거리 차이가 작다 — 확인이 필요하다.

| 정거장                               | 칸    | 우리 값                                              | 자료 값                                       | 우리    | 자료    | 우리 m | 자료 m | 자료              |
| ------------------------------------ | ----- | ---------------------------------------------------- | --------------------------------------------- | ------- | ------- | -----: | -----: | ----------------- |
| `ls-arex--cheongna-int-l-city`       | road  | 인천광역시 서구 에코로 163                           | 인천광역시 서구 에코로 151 (경서동)           | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-arex--geomam`                    | jibun | 인천광역시 서구 검암동 370-25                        | 인천광역시 서구 검암동 414-204                | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-arex--geomam`                    | road  | 인천광역시 서구 검바위로 4 (검암동)                  | 인천광역시 서구 검바위로 26 (검암동)          | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-bundang--gaepo-dong`             | jibun | 서울시 강남구 개포동 지하 420(개포동)                | 서울특별시 강남구 개포동 181-2                | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-busan-2--namyangsan`             | road  | 경상남도 양산시 동면 메기로 380                      | 경남 양산시 동면 메기로 380번                 | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-busan-gimhae-lrt--inje-univ`     | jibun | 경상남도 김해시 삼정동 150-44                        | 경상남도 김해시 삼정동 150-42                 | 찾음    | 찾음    |     99 |     19 | kric-station-info |
| `ls-donghae--dongnae`                | jibun | 부산광역시 동래구 온천동 514-2                       | 부산광역시 동래구 낙민동 130-4                | 못 찾음 | 찾음    |        |   1494 | kric-station-info |
| `ls-donghae--jwacheon-gijang`        | road  | 부산광역시 기장군 장안읍 좌천리 좌천로 40-13         | 부산광역시 기장군 장안읍 좌천리 239-4         | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-donghae--seosaeng`               | jibun | 울산시 울주군 서생면 화산리 1228-5                   | 울산광역시 울주군 서생면 화산리 1236-4        | 찾음    | 찾음    |     72 |     25 | kric-station-info |
| `ls-gimpo-goldline--geolpo-bukbyeon` | jibun | 경기도 김포시 북변동 909-6                           | 경기도 김포시 북변동 135-10                   | 찾음    | 찾음    |     29 |     26 | kric-station-info |
| `ls-gyeongbu--pyeongtaek`            | jibun | 경기도 평택시 평택동 185-579                         | 경기도 평택시 평택동 185-568                  | 찾음    | 찾음    |     49 |     28 | kric-station-info |
| `ls-gyeongchun--cheongpyeong`        | jibun | 경기도 가평군 청평면 청평리 174                      | 경기도 가평군 청평면 청평리 125-1             | 찾음    | 찾음    |    119 |     30 | kric-station-info |
| `ls-gyeongchun--sareung`             | road  | 경기도 남양주시 진건읍 진건우회로 72-8(사능리 590-2) | 경기도 남양주시 진건우회로63 사릉역           | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-gyeonggang--samdong`             | jibun | 경기도 광주시 중대동 산 18-37                        | 경기도 광주시 삼동 225                        | 찾음    | 찾음    |    182 |     99 | kric-station-info |
| `ls-gyeongin--dongincheon`           | road  | 인천시 중구 참외전로 119                             | 인천광역시 중구 참외전로 121                  | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-gyeongin--incheon`               | jibun | 인천광역시 중구 북성동1가 3-1                        | 인천광역시 중구                               | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-gyeongin--sosa`                  | jibun | 경기도 부천시 소사구 소사본동 51                     | 경기도 부천시 소사구 소사본동 395             | 찾음    | 찾음    |     47 |     33 | kric-station-info |
| `ls-gyeongui--geumchon`              | jibun | 경기도 파주시 금촌동 329-251                         | 경기도 파주시 금촌동 329-355                  | 찾음    | 찾음    |    171 |     92 | kric-station-info |
| `ls-gyeongwon--hoegi`                | jibun | 서울특별시 동대문구 휘경동 317-112                   | 서울특별시 동대문구 휘경동 317-101            | 찾음    | 찾음    |    270 |    248 | kric-station-info |
| `ls-incheon-1--sinyeonsu`            | jibun | 인천광역시 연수구 연수동 637                         | 인천광역시 연수구 선학동 384                  | 찾음    | 찾음    |    384 |    343 | kric-station-info |
| `ls-jungang--asin`                   | jibun | 경기도 양평군 옥천면 아신역길 30 23                  | 경기도 양평군 옥천면 아신역길 30              | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-jungang--dosim`                  | jibun | 경기도 남양주시 와부읍 도곡리 1024-2                 | 경기도 남양주시 와부읍 도곡리 1024-34         | 찾음    | 찾음    |     24 |     21 | kric-station-info |
| `ls-jungang--sangbong`               | jibun | 서울특별시 중랑구 상봉동 100-9                       | 서울특별시 중랑구 상봉동 100-46               | 찾음    | 찾음    |    125 |    124 | kric-station-info |
| `ls-seohae--wonsi`                   | road  | 경기도 안산시 단원구 선단로 지하 70                  | 경기도 안산시 단원구 산단로                   | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-seoul-2--hanyang-univ`           | jibun | 서울특별시 성동구 행당동 산 17                       | 서울특별시 성동구 행당동 산17 한양대역(2호선) | 못 찾음 | 못 찾음 |        |        | kric-station-info |
| `ls-seoul-8--jangja-lake-park`       | jibun | 수택동 870-3 일원(장자2사거리)                       | 경기도 구리시 수택동 878-4                    | 찾음    | 찾음    |     63 |     48 | kric-station-info |
| `ls-seoul-9--saetgang`               | jibun | 서울시 영등포구 여의도동 56                          | 서울특별시 영등포구 여의도동 5-6              | 찾음    | 찾음    |    198 |    178 | kric-station-info |
| `ls-suin--namdong-induspark`         | jibun | 인천광역시 남동구 고잔동 970-14                      | 인천광역시 남동구 고잔동 970-8                | 찾음    | 찾음    |    102 |     23 | kric-station-info |

## 교체한 것

| 정거장                                       | 칸    | 옛 값                                                      | 새 값                                    |    옛 m | 새 m |
| -------------------------------------------- | ----- | ---------------------------------------------------------- | ---------------------------------------- | ------: | ---: |
| `ls-ansan--jeongwang`                        | road  | 경기도 시흥시 마유로 418길 15                              | 경기도 시흥시 마유로 418번길 15          | 못 찾음 |    7 |
| `ls-arex--hongik-univ`                       | jibun | 서울특별시 마포구 동교동 165                               | 서울특별시 마포구 동교동 190-1           | 못 찾음 |  316 |
| `ls-bundang--apgujeongrodeo`                 | road  | 서울시 강남구 압구정동 495(강남구 압구정로 지하 402)       | 서울특별시 강남구 압구정로 지하 402      | 못 찾음 |   10 |
| `ls-bundang--mangpo`                         | road  | 경기도 수원시 영통구 봉영로 지하 1520                      | 경기도 수원시 영통구 덕영대로 지하 1520  | 못 찾음 |   10 |
| `ls-bundang--migeum`                         | road  | 경기도 성남시 수정구 성남대로 지하 156                     | 경기도 성남시 분당구 성남대로 156        | 못 찾음 |    2 |
| `ls-bundang--suseo`                          | road  | 서울특별시 강남구 광평로 지하270 지하1층(수서동)           | 서울특별시 강남구 광평로 지하270         | 못 찾음 |   70 |
| `ls-bundang--wangsimni`                      | jibun | 서울특별시 성동구 행당동 192                               | 서울특별시 성동구 행당동 168-151         | 못 찾음 |  124 |
| `ls-daegu-2--bangogae`                       | road  | 서구 달구벌대로 지하1827 (내당동)                          | 대구광역시 달서구 달구벌대로 지하1900    |     770 |    8 |
| `ls-daegu-2--naedang`                        | road  | 달서구 달구벌대로 지하1900 (두류동)                        | 대구광역시 서구 달구벌대로 지하1827      |     774 |   10 |
| `ls-daegu-3--gongdan`                        | road  | 북구 팔달로 28(비산동)                                     | 대구광역시 서구 팔달로 28                |    1125 |   21 |
| `ls-donghae--deokha`                         | road  | 울산광역시 울주군 청량면 덕하로 269-5                      | 울산광역시 울주군 청량읍 덕하로 229      | 못 찾음 |   52 |
| `ls-donghae--gaeunpo`                        | road  | 울산광역시 남구 산업로 131                                 | 울산광역시 남구 산업로 133               |    1809 |   27 |
| `ls-donghae--geojehaemaji`                   | road  | 부산광역시 연제구 해맞이로 92                              | 부산광역시 연제구 거제대로 123           | 못 찾음 |    3 |
| `ls-donghae--ilgwang`                        | jibun | 부산광역시 기장군 일광면 이천리 750-4                      | 부산광역시 기장군 삼성리 21-1            | 못 찾음 |  105 |
| `ls-donghae--ilgwang`                        | road  | 부산광역시 기장군 일광면 일광로 111-6                      | 부산광역시 기장군 일광읍 일광로 111-10   | 못 찾음 |   15 |
| `ls-donghae--seosaeng`                       | road  | 울산광역시 울주군 서생면 온곡길 8-15                       | 울산광역시 울주군 서생면 화산발리로 1    |     157 |   25 |
| `ls-donghae--wollae`                         | road  | 부산광역시 기장군 장안읍 월내길 7                          | 부산광역시 기장군 장안읍 해맞이로 351-31 |     306 |   32 |
| `ls-gimpo-goldline--janggi`                  | jibun | 경기도 김포시 장기동 1798                                  | 경기도 김포시 장기동 1791                |     322 |   74 |
| `ls-gwacheon--seoul-grand-park`              | road  | 경기도 과천시 대공원로 50                                  | 경기도 과천시 대공원대로 50              | 못 찾음 |   80 |
| `ls-gyeongchun--chuncheon`                   | road  | 강원특별자치도 춘천시 평화로 1(근화동 190)                 | 강원특별자치도 춘천시 공지로 591         | 못 찾음 |   47 |
| `ls-gyeongchun--geumgok-gyeonggi`            | jibun | 경기도 남양주시 금곡동 687-4                               | 경기도 남양주시 금곡동 404-276           |     641 |   51 |
| `ls-gyeongchun--geumgok-gyeonggi`            | road  | 경기도 남양주시 경춘로 903(금곡동 404-276)                 | 경기도 남양주시 금곡로19번길 47(금곡동)  |     658 |   21 |
| `ls-gyeongchun--sinnae`                      | jibun | 서울특별시 중랑구 신내동 19                                | 서울특별시 중랑구 망우동 320-2           |     635 |  103 |
| `ls-gyeongchun--sinnae`                      | road  | 서울특별시 중랑구 용마산로136길 33 신내차량기지            | 서울특별시 중랑구 신내역로 20            |     470 |  102 |
| `ls-gyeongin--onsu`                          | jibun | 서울특별시 구로구 온수동 119                               | 서울특별시 구로구 온수동51-7             |     176 |   68 |
| `ls-gyeongui--haengsin`                      | road  | 경기도 고양시 덕양구 행신동 충경로 124번지(행신2동 812)    | 경기도 고양시 덕양구 소원로 102          |     904 |   59 |
| `ls-gyeongwon--deokgye`                      | road  | 경기도 양주시 고덕로 139번길 317                           | 경기도 양주시 덕계로 126                 | 못 찾음 |    5 |
| `ls-gyeongwon--dongducheon`                  | jibun | 경기도 동두천시 동두천동 245-4                             | 경기도 동두천시 동두천동 245-31          |     117 |    7 |
| `ls-gyeongwon--ichon-gyeongwon`              | jibun | 서울특별시 용산구 이촌동 17-69                             | 서울특별시 용산구 용산동5가 17-98        | 못 찾음 |   27 |
| `ls-gyeongwon--yeoncheon`                    | road  | 경기도 연천군 연천읍 연천로 273-7(차탄리)                  | 경기도 연천군 연천읍 연천로 275          | 못 찾음 |   34 |
| `ls-ilsan--jeongbalsan`                      | road  | 경기도 고양시 일산동구 마두 1동 1123(일산동구 중앙로 1270) | 경기도 고양시 일산동구 중앙로 1270       | 못 찾음 |   20 |
| `ls-ilsan--wondang`                          | road  | 경기도 고양시 덕양구 덕양대로 1429(성사1동 4100-7)         | 경기도 고양시 덕양구 고양대로 1429       | 못 찾음 |   40 |
| `ls-incheon-1--ganseogogeori`                | jibun | 인천광역시 남동구 간석동 67-2                              | 인천광역시 남동구 간석동 239-3           |     366 |   39 |
| `ls-incheon-1--ganseogogeori`                | road  | 인천광역시 남동구 경인로 674                               | 인천광역시 남동구 경인로 지하 642        |     328 |   40 |
| `ls-incheon-1--jakjeon`                      | road  | 인천광역시 계양구 게양대로 73                              | 인천광역시 계양구 계양대로 지하 73       | 못 찾음 |    7 |
| `ls-janghang--tangjeong`                     | road  | 충청남도 아산시 탕정면 매곡중앙6로 11                      | 충남 아산시 탕정면 한들물빛6로 11        | 못 찾음 |   61 |
| `ls-jungang--asin`                           | road  | 경기도 양평군 옥천면 아신역길 1길 23-3                     | 경기도 양평군 옥천면 아신역1길 23        | 못 찾음 |   31 |
| `ls-jungang--deokso`                         | jibun | 경기도 남양주시 와부읍 덕소리 56                           | 경기도 남양주시 와부읍 덕소리 590-17     |    1398 |   67 |
| `ls-jungang--deokso`                         | road  | 경기도 남양주시 와부읍 덕서로 56(덕소리 590-17)            | 경기도 남양주시 와부읍 덕소로 56         | 못 찾음 |    4 |
| `ls-jungang--paldang`                        | road  | 경기도 남양주시 와부읍 팔당로 107번길                      | 경기도 남양주시 와부읍 팔당로 107        | 못 찾음 |   48 |
| `ls-seohae--sincheon-gyeonggi`               | road  | 경기도 시흥시 서해안로 지하 1670                           | 경기도 시흥시 신천로 지하 92             |    1385 |   39 |
| `ls-seohae--sinhyeon`                        | road  | 경기도 시승시 신현로 12번길 지하 2-10                      | 경기도 시흥시 신현로 12번길 지하 2-10    | 못 찾음 |   73 |
| `ls-seohae--sosaeul`                         | road  | 경기도 부천시 소사로 지하 284                              | 경기도 부천시 소사로 120                 |    1594 |   11 |
| `ls-seoul-8--amsa-history-park`              | road  | 서울시 강동구 아리수로 27번길 2                            | 서울특별시 강동구 아리수로 27길 2        | 못 찾음 |   14 |
| `ls-seoul-9--dunchon-oryun`                  | road  | 서울특별시 강동구 강동대로 지하 327                        | 서울특별시 강동구 강동대로 303           | 못 찾음 |   19 |
| `ls-seoul-9--vhs-medical-center`             | road  | 서울특별시 강동구 명일로 지하 117                          | 서울특별시 강동구 동남로 625             |     514 |   63 |
| `ls-shinbundang--nonhyeon`                   | jibun | 서울특별시 강남구 논현동 279-67                            | 서울특별시 강남구 논현동 280             |     936 |   82 |
| `ls-suin--eocheon`                           | road  | 경기도 화성시 매송면 화성로 2227-5(어천리)                 | 경기도 화성시 매송면 어천역길 8(어천리)  | 못 찾음 |    5 |
| `ls-suin--omokcheon`                         | road  | 경기도 수원시 권선구 삼천병마로 1576(오목천동)             | 경기도 수원시 권선구 삼천병마로 지하1570 | 못 찾음 |   59 |
| `ls-u-line--gonjae`                          | jibun | 경기도 의정부시 용현동 547-10                              | 경기도 의정부시 금오동 3-3               |     142 |    4 |
| `ls-u-line--northern-gyeonggi-do-government` | jibun | 경기도 의정부시 신곡동 815-2                               | 경기도 의정부시 신곡동 815-3             |     470 |  295 |
