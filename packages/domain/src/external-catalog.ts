/**
 * 외부 API 초기 카탈로그(FR-ADM-106). 기존 시스템 수집 스크립트(future-rail-db packages/pipeline/src/ingest/*)와
 * 조사 문서(docs/legacy/research/data-sources.md)에서 호출 주소·매개변수를 확인한 것만 싣는다(주소를 지어내지 않는다).
 * 키 변수 이름은 .env.example 과 같다. seedApiCatalog 는 id 기준 upsert(삭제한 항목은 되살리지 않음).
 *
 * 2026-12-02 추가분(legacy 가 docs/raw-open-api 로 시작하는 항목): 사용자가 정리한 API 메모의 주소를 실제로 호출해 확인한 것만 실었다
 * (호출 결과는 docs/review/raw-files-2026-12-02.md 5·6절). 각 항목의 presets 는 그때 응답을 확인한 예시 매개변수다.
 *
 * 넣지 않은 것: 공공데이터포털 철도역 정보·도시철도역사 표준데이터(기존 시스템은 파일 데이터로만 받았고 API 주소 기록 없음).
 */
import type { Queryable } from './db';
import {
  createApiPreset,
  updateApiPreset,
  upsertApiEndpoint,
  type ApiEndpointCreate,
  type ApiParamDef,
} from './external-api';

const p = (name: string, label: string, extra: Partial<ApiParamDef> = {}): ApiParamDef => ({
  name,
  label,
  required: false,
  kind: 'text',
  ...extra,
});
const fixed = (name: string, value: string, label = '형식'): ApiParamDef =>
  p(name, label, { default: value, fixed: true });

const TAGO_PAGING = { page_param: 'pageNo', size_param: 'numOfRows', total_path: 'response.body.totalCount' };
const tagoPage = (size: string) => [
  p('numOfRows', '한 쪽 행 수', { kind: 'int', default: size }),
  p('pageNo', '쪽 번호', { kind: 'int', default: '1' }),
  fixed('_type', 'json', '응답 형식'),
];

export interface CatalogSeedEntry {
  endpoint: ApiEndpointCreate;
  /** 근거(기존 시스템 파일·문서) */
  legacy: string;
  /** 예시 즐겨찾기(이름 기준 upsert) — 응답을 확인한 매개변수 묶음 */
  presets?: readonly { name: string; params: Record<string, string> }[];
}

const RAW = 'docs/raw-open-api';

/** 공공데이터포털 조건 검색 방식(B551457 코레일): 쪽·건수 + cond[이름::연산자] */
const KORAIL_RUN_NOTE = '조건은 cond[항목::EQ|GTE|LTE] 형태. 응답 resultCode 0 = 정상. 열차번호는 5자리(00101)';
const korailRunPage = [
  p('numOfRows', '한 쪽 행 수', { kind: 'int', default: '100' }),
  p('pageNo', '쪽 번호', { kind: 'int', default: '1' }),
  fixed('returnType', 'JSON', '응답 형식'),
];
const korailRunCond = [
  p('cond[run_ymd::GTE]', '운행일자 시작(YYYYMMDD)', { kind: 'date', example: '20261130' }),
  p('cond[run_ymd::LTE]', '운행일자 끝(YYYYMMDD)', { kind: 'date', example: '20261130' }),
  p('cond[trn_no::EQ]', '열차번호(5자리)', { example: '00101' }),
];

const ODCLOUD_PAGING = { page_param: 'page', size_param: 'perPage', total_path: 'totalCount' };
/** 공공데이터포털 파일 데이터 API(api.odcloud.kr) — 모든 데이터가 같은 구조(page·perPage) */
function od(
  slug: string,
  name: string,
  path: string,
  fields: string,
  extra: Partial<ApiEndpointCreate> = {},
): CatalogSeedEntry {
  const dataNo = path.split('/')[1]!;
  return {
    legacy: `${RAW}/공공데이터포털 파일 데이터 API.md`,
    endpoint: {
      id: `odcloud-${slug}`,
      provider: 'data_go_kr',
      name_ko: `파일 데이터 — ${name}`,
      base_url: `https://api.odcloud.kr/api${path}`,
      params: [
        p('page', '쪽 번호', { kind: 'int', default: '1' }),
        p('perPage', '한 쪽 행 수', { kind: 'int', default: '10', example: '1000' }),
      ],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY',
      response_format: 'json',
      rows_path: 'data',
      paging: ODCLOUD_PAGING,
      doc_url: `https://www.data.go.kr/data/${dataNo}/fileData.do`,
      note: `항목: ${fields}. 파일이 갱신되면 주소 끝의 uddi 가 바뀔 수 있다(Swagger: https://infuser.odcloud.kr/oas/docs?namespace=${dataNo}/v1)`,
      ...extra,
    },
    presets: [{ name: '예시 — 첫 5행', params: { page: '1', perPage: '5' } }],
  };
}

export const API_CATALOG_SEED: readonly CatalogSeedEntry[] = [
  // --- TAGO 지하철정보(data.go.kr 15098554) ---
  {
    legacy: 'future-rail-db packages/pipeline/src/ingest/fetch-tago-subway.ts',
    endpoint: {
      id: 'tago-subway-station-list',
      provider: 'tago',
      name_ko: 'TAGO 지하철정보 — 키워드 역 목록(GetKwrdFndSubwaySttnList)',
      base_url: 'http://apis.data.go.kr/1613000/SubwayInfo/GetKwrdFndSubwaySttnList',
      params: [p('subwayStationName', '역 이름 검색어', { example: '서울역' }), ...tagoPage('100')],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY_TAGO_SUBWAY',
      response_format: 'json',
      paging: TAGO_PAGING,
      compare: { code_field: 'subwayStationId', name_field: 'subwayStationName' },
      daily_limit: 10000,
      external_system: 'tago_subway',
      source_id: 'src-tago-subway',
      doc_url: 'https://www.data.go.kr/data/15098554/openapi.do',
      note: '공공데이터포털 "일반 인증키(Decoding)"를 키 변수에 넣는다. 개발계정 일 10,000건',
    },
    presets: [{ name: '예시 — 서울역(5건)', params: { subwayStationName: '서울역' } }],
  },
  {
    legacy: 'future-rail-db packages/pipeline/src/ingest/fetch-tago-timetable.ts',
    endpoint: {
      id: 'tago-subway-station-timetable',
      provider: 'tago',
      name_ko: 'TAGO 지하철정보 — 역별 시간표(GetSubwaySttnAcctoSchdulList)',
      base_url: 'http://apis.data.go.kr/1613000/SubwayInfo/GetSubwaySttnAcctoSchdulList',
      params: [
        p('subwayStationId', 'TAGO 역 ID', {
          required: true,
          kind: 'station_ref',
          ref_system: 'tago_subway',
          example: 'MTRS11150',
        }),
        p('dailyTypeCode', '요일 구분(01 평일·02 토요일·03 공휴일)', {
          required: true,
          kind: 'enum',
          options: ['01', '02', '03'],
          default: '01',
        }),
        p('upDownTypeCode', '상하행(U 상행·D 하행)', {
          required: true,
          kind: 'enum',
          options: ['U', 'D'],
          default: 'U',
        }),
        ...tagoPage('500'),
      ],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY_TAGO_SUBWAY',
      response_format: 'json',
      paging: TAGO_PAGING,
      daily_limit: 10000,
      external_system: null,
      source_id: 'src-tago-subway',
      doc_url: 'https://www.data.go.kr/data/15098554/openapi.do',
      note: '역 ID 마다 요일 3 × 상하행 2 조합. 429(초당 제한)가 잦으면 간격을 두고 호출',
    },
    presets: [
      {
        name: '예시 — 서울역(1호선) 평일 상행(246행)',
        params: { subwayStationId: 'MTRS11150', dailyTypeCode: '01', upDownTypeCode: 'U' },
      },
    ],
  },
  // --- TAGO 열차정보(data.go.kr 15098552) ---
  {
    legacy: 'future-rail-db packages/pipeline/src/ingest/fetch-train-timetable.ts (fetchTago)',
    endpoint: {
      id: 'tago-train-vehicle-kinds',
      provider: 'tago',
      name_ko: 'TAGO 열차정보 — 차량 종류 목록(GetVhcleKndList)',
      base_url: 'http://apis.data.go.kr/1613000/TrainInfo/GetVhcleKndList',
      params: tagoPage('500'),
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY_TAGO_TRAIN',
      response_format: 'json',
      paging: TAGO_PAGING,
      daily_limit: 10000,
      source_id: 'src-tago-train',
      doc_url: 'https://www.data.go.kr/data/15098552/openapi.do',
      note: '오퍼레이션 이름은 대문자 G 로 시작한다 — 소문자(getCtyCodeList)는 "서비스가 없거나 폐기됨"(2026-12-02 확인)',
    },
    presets: [{ name: '예시 — 전체', params: {} }],
  },
  {
    legacy: 'future-rail-db packages/pipeline/src/ingest/fetch-train-timetable.ts (fetchTago)',
    endpoint: {
      id: 'tago-train-city-codes',
      provider: 'tago',
      name_ko: 'TAGO 열차정보 — 도시 코드 목록(GetCtyCodeList)',
      base_url: 'http://apis.data.go.kr/1613000/TrainInfo/GetCtyCodeList',
      params: tagoPage('500'),
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY_TAGO_TRAIN',
      response_format: 'json',
      paging: TAGO_PAGING,
      daily_limit: 10000,
      source_id: 'src-tago-train',
      doc_url: 'https://www.data.go.kr/data/15098552/openapi.do',
      note: '오퍼레이션 이름은 대문자 G 로 시작한다 — 소문자(getCtyCodeList)는 "서비스가 없거나 폐기됨"(2026-12-02 확인)',
    },
    presets: [{ name: '예시 — 전체', params: {} }],
  },
  {
    legacy: 'future-rail-db packages/pipeline/src/ingest/fetch-train-timetable.ts (fetchTago)',
    endpoint: {
      id: 'tago-train-city-stations',
      provider: 'tago',
      name_ko: 'TAGO 열차정보 — 시·도별 기차역 목록(GetCtyAcctoTrainSttnList)',
      base_url: 'http://apis.data.go.kr/1613000/TrainInfo/GetCtyAcctoTrainSttnList',
      params: [
        p('cityCode', '도시 코드(GetCtyCodeList 의 citycode)', { required: true, example: '11' }),
        ...tagoPage('500'),
      ],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY_TAGO_TRAIN',
      response_format: 'json',
      paging: TAGO_PAGING,
      compare: { code_field: 'nodeid', name_field: 'nodename' },
      daily_limit: 10000,
      external_system: 'tago_train',
      source_id: 'src-tago-train',
      doc_url: 'https://www.data.go.kr/data/15098552/openapi.do',
      note: '오퍼레이션 이름은 대문자 G 로 시작한다 — 소문자(getCtyCodeList)는 "서비스가 없거나 폐기됨"(2026-12-02 확인)',
    },
    presets: [{ name: '예시 — 서울특별시(12건)', params: { cityCode: '11' } }],
  },
  {
    legacy: 'future-rail-db packages/pipeline/src/ingest/fetch-train-timetable.ts (--od)',
    endpoint: {
      id: 'tago-train-od-trains',
      provider: 'tago',
      name_ko: 'TAGO 열차정보 — 출·도착지 기반 열차 정보(GetStrtpntAlocFndTrainInfo)',
      base_url: 'http://apis.data.go.kr/1613000/TrainInfo/GetStrtpntAlocFndTrainInfo',
      params: [
        p('depPlaceId', '출발역 ID', {
          required: true,
          kind: 'station_ref',
          ref_system: 'tago_train',
          example: 'NAT010000',
        }),
        p('arrPlaceId', '도착역 ID', {
          required: true,
          kind: 'station_ref',
          ref_system: 'tago_train',
          example: 'NAT014445',
        }),
        p('depPlandTime', '출발일(YYYYMMDD)', { required: true, kind: 'date', example: '20261121' }),
        ...tagoPage('500'),
      ],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY_TAGO_TRAIN',
      response_format: 'json',
      paging: TAGO_PAGING,
      daily_limit: 10000,
      source_id: 'src-tago-train',
      doc_url: 'https://www.data.go.kr/data/15098552/openapi.do',
      note: '오퍼레이션 이름은 대문자 G 로 시작한다 — 소문자(getCtyCodeList)는 "서비스가 없거나 폐기됨"(2026-12-02 확인)',
    },
    presets: [
      {
        name: '예시 — 서울→부산 2026-12-03',
        params: { depPlaceId: 'NAT010000', arrPlaceId: 'NAT014445', depPlandTime: '20261203' },
      },
    ],
  },
  // --- 레일포털(KRIC) ---
  {
    legacy: 'future-rail-db packages/pipeline/src/ingest/fetch-kric-station-info.ts',
    endpoint: {
      id: 'kric-station-info',
      provider: 'kric',
      name_ko: '레일포털 — 역사별 정보(convenientInfo/stationInfo)',
      base_url: 'https://openapi.kric.go.kr/openapi/convenientInfo/stationInfo',
      params: [
        fixed('format', 'json'),
        p('railOprIsttCd', '운영기관 코드', { required: true, example: 'S1' }),
        p('lnCd', '선 코드', { required: true, example: '1' }),
        p('stinCd', '역 코드(주면 그 역만)', { example: '135' }),
        p('stinNm', '역 이름', { example: '용산' }),
      ],
      key_param: 'serviceKey',
      key_env: 'KRIC_KEY',
      response_format: 'json',
      rows_path: 'body',
      source_id: 'src-kric-api-station-info',
      note: '운영기관 코드 + 선 코드를 둘 다 줘야 응답한다(코드 목록은 API 가 주지 않음). resultCode 00 정상 · 03 데이터 없음 · 30 미등록 키 · 41 승인 대기',
    },
    presets: [
      { name: '예시 — 서울교통공사 1호선(10건)', params: { railOprIsttCd: 'S1', lnCd: '1' } },
      {
        name: '예시 — 코레일 1호선 용산(1건)',
        params: { railOprIsttCd: 'KR', lnCd: '1', stinCd: '135', stinNm: '용산' },
      },
    ],
  },
  {
    legacy: 'future-rail-db packages/pipeline/src/ingest/fetch-kric.ts',
    endpoint: {
      id: 'kric-subway-route-info',
      provider: 'kric',
      name_ko: '레일포털 — 도시철도 전체노선정보(trainUseInfo/subwayRouteInfo)',
      base_url: 'https://openapi.kric.go.kr/openapi/trainUseInfo/subwayRouteInfo',
      params: [
        fixed('format', 'json'),
        p('mreaWideCd', '권역(01 수도권·02 부산·03 대구·04 광주·05 대전)', {
          required: true,
          kind: 'enum',
          options: ['01', '02', '03', '04', '05'],
          default: '01',
        }),
        p('lnCd', '선 코드(예 A1·I2)'),
      ],
      key_param: 'serviceKey',
      key_env: 'KRIC_KEY',
      response_format: 'json',
      rows_path: 'body',
      source_id: 'src-kric-route-info',
      doc_url: 'https://www.data.go.kr/data/15041666/openapi.do',
      note: '응답: lnCd·mreaWideCd·railOprIsttCd·routCd·routNm·stinCd·stinConsOrdr·stinNm',
    },
    presets: [{ name: '예시 — 공항철도(14건)', params: { mreaWideCd: '01', lnCd: 'A1' } }],
  },
  // --- VWorld ---
  {
    legacy: 'future-rail-db packages/pipeline/src/ingest/geocode.ts (geocode)',
    endpoint: {
      id: 'vworld-address-geocode',
      provider: 'vworld',
      name_ko: 'VWorld — 주소 → 좌표(지오코더 getcoord)',
      base_url: 'https://api.vworld.kr/req/address',
      params: [
        fixed('service', 'address', '서비스'),
        fixed('request', 'getcoord', '요청'),
        fixed('version', '2.0', '버전'),
        fixed('crs', 'epsg:4326', '좌표계'),
        fixed('format', 'json'),
        p('type', '주소 유형', { required: true, kind: 'enum', options: ['road', 'parcel'], default: 'road' }),
        p('refine', '정제', { kind: 'enum', options: ['true', 'false'], default: 'true' }),
        p('simple', '간략', { kind: 'enum', options: ['true', 'false'], default: 'false' }),
        p('address', '주소', { required: true, example: '서울특별시 중구 한강대로 405' }),
      ],
      key_param: 'key',
      key_env: 'VWORLD_API_KEY',
      response_format: 'json',
      source_id: 'src-vworld-geocoder',
    },
  },
  {
    legacy: 'future-rail-db packages/pipeline/src/ingest/geocode.ts (district)',
    endpoint: {
      id: 'vworld-search',
      provider: 'vworld',
      name_ko: 'VWorld — 검색(search)',
      base_url: 'https://api.vworld.kr/req/search',
      params: [
        fixed('service', 'search', '서비스'),
        fixed('request', 'search', '요청'),
        fixed('version', '2.0', '버전'),
        fixed('crs', 'EPSG:4326', '좌표계'),
        p('query', '검색어', { required: true }),
        p('type', '검색 유형', { default: 'district', example: 'district' }),
        p('category', '분류', { example: 'L4' }),
        p('size', '한 쪽 건수', { kind: 'int', default: '10' }),
        p('page', '쪽 번호', { kind: 'int', default: '1' }),
        fixed('format', 'json'),
        fixed('errorformat', 'json', '오류 형식'),
      ],
      key_param: 'key',
      key_env: 'VWORLD_API_KEY',
      response_format: 'json',
      paging: { page_param: 'page', size_param: 'size' },
      source_id: 'src-vworld-geocoder',
    },
  },
  // --- 서울 열린데이터광장 ---
  {
    legacy: 'future-rail-db packages/pipeline/src/ingest/fetch-seoul-open.ts',
    endpoint: {
      id: 'seoul-open-subway-station',
      provider: 'seoul_open',
      name_ko: '서울 열린데이터광장 — 노선별 지하철역 정보(OA-15442)',
      base_url: 'http://openapi.seoul.go.kr:8088/{KEY}/json/{service}/{start}/{end}/',
      params: [
        p('service', '서비스 이름', { required: true, default: 'SearchSTNBySubwayLineInfo' }),
        p('start', '시작 행(1부터)', { required: true, kind: 'int', default: '1' }),
        p('end', '끝 행(한 번에 1,000행까지)', { required: true, kind: 'int', default: '1000' }),
      ],
      key_param: 'KEY',
      key_env: 'SEOUL_OPEN_KEY',
      response_format: 'json',
      paging: { start_param: 'start', end_param: 'end' },
      source_id: 'src-seoul-open-oa15442',
      note: '키가 URL 경로에 들어간다({KEY}). 응답 원문·기록의 URL 에서는 가린다',
    },
    presets: [
      { name: '예시 — 첫 5행(전체 799행)', params: { service: 'SearchSTNBySubwayLineInfo', start: '1', end: '5' } },
    ],
  },
  // --- 법제처 국가법령정보센터 DRF ---
  {
    legacy: 'docs/legacy/research/data-sources.md (고시 검색 – 국가법령정보센터 Open API)',
    endpoint: {
      id: 'law-drf-admrul-search',
      provider: 'law_go_kr',
      name_ko: '법제처 DRF — 행정규칙(고시) 검색(lawSearch.do)',
      base_url: 'https://www.law.go.kr/DRF/lawSearch.do',
      params: [
        p('target', '대상', { required: true, default: 'admrul' }),
        fixed('type', 'XML'),
        p('query', '검색어', { required: true, example: '철도거리표' }),
      ],
      key_param: 'OC',
      key_env: 'LAW_GO_KR_OC',
      response_format: 'xml',
      note: 'OC = 법제처 Open API 신청 아이디',
    },
  },
  {
    legacy: 'docs/legacy/research/data-sources.md · docs/legacy/SOURCES.md (lawService.do)',
    endpoint: {
      id: 'law-drf-admrul-service',
      provider: 'law_go_kr',
      name_ko: '법제처 DRF — 행정규칙 본문(lawService.do)',
      base_url: 'https://www.law.go.kr/DRF/lawService.do',
      params: [
        p('target', '대상', { required: true, default: 'admrul' }),
        p('ID', '행정규칙 ID', { required: true, example: '2100000232070' }),
        fixed('type', 'XML'),
      ],
      key_param: 'OC',
      key_env: 'LAW_GO_KR_OC',
      response_format: 'xml',
    },
  },
  // =====================================================================
  // 2026-12-02 추가 — docs/raw-open-api 메모의 API(모두 시험 호출로 확인)
  // =====================================================================
  // --- TAGO 지하철정보: 출구별 버스 노선·주변 시설 ---
  {
    legacy: `${RAW}/공공데이터포털 국토교통부(TAGO) 지하철정보`,
    endpoint: {
      id: 'tago-subway-exit-bus-routes',
      provider: 'tago',
      name_ko: 'TAGO 지하철정보 — 출구별 버스 노선(GetSubwaySttnExitAcctoBusRouteList)',
      base_url: 'http://apis.data.go.kr/1613000/SubwayInfo/GetSubwaySttnExitAcctoBusRouteList',
      params: [
        p('subwayStationId', 'TAGO 역 ID', {
          required: true,
          kind: 'station_ref',
          ref_system: 'tago_subway',
          example: 'MTRS11150',
        }),
        ...tagoPage('500'),
      ],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY_TAGO_SUBWAY',
      response_format: 'json',
      paging: TAGO_PAGING,
      daily_limit: 10000,
      source_id: 'src-tago-subway',
      doc_url: 'https://www.data.go.kr/data/15098554/openapi.do',
      note: '항목: exitNo·busRouteNo. 가이드의 예시 ID(MTRS11133)는 지금 빈 응답 — 역 목록에서 받은 ID 를 쓴다',
    },
    presets: [{ name: '예시 — 서울역(1호선)', params: { subwayStationId: 'MTRS11150', numOfRows: '10' } }],
  },
  {
    legacy: `${RAW}/공공데이터포털 국토교통부(TAGO) 지하철정보`,
    endpoint: {
      id: 'tago-subway-exit-facilities',
      provider: 'tago',
      name_ko: 'TAGO 지하철정보 — 출구별 주변 시설(GetSubwaySttnExitAcctoCfrFcltyList)',
      base_url: 'http://apis.data.go.kr/1613000/SubwayInfo/GetSubwaySttnExitAcctoCfrFcltyList',
      params: [
        p('subwayStationId', 'TAGO 역 ID', {
          required: true,
          kind: 'station_ref',
          ref_system: 'tago_subway',
          example: 'MTRS11150',
        }),
        ...tagoPage('500'),
      ],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY_TAGO_SUBWAY',
      response_format: 'json',
      paging: TAGO_PAGING,
      daily_limit: 10000,
      source_id: 'src-tago-subway',
      doc_url: 'https://www.data.go.kr/data/15098554/openapi.do',
      note: '항목: exitNo·dirDesc(출구 주변 시설 이름)',
    },
    presets: [{ name: '예시 — 서울역(1호선)', params: { subwayStationId: 'MTRS11150', numOfRows: '10' } }],
  },
  // --- 국토교통부 도시철도 노선 ---
  {
    legacy: `${RAW}/공공데이터포털 국토교통부 도시철도 노선`,
    endpoint: {
      id: 'molit-urban-railway-line',
      provider: 'data_go_kr',
      name_ko: '국토교통부 — 도시철도 노선(getUrbanRailwayLine)',
      base_url: 'https://apis.data.go.kr/1613000/UrbanRailwayLine/getUrbanRailwayLine',
      params: [
        p('opr_ymd', '운행일자(YYYYMMDD)', { required: true, kind: 'date', example: '20261101' }),
        p('numOfRows', '한 쪽 행 수(1,000까지)', { kind: 'int', default: '1000' }),
        p('pageNo', '쪽 번호', { kind: 'int', default: '1' }),
        fixed('dataType', 'JSON', '응답 형식'),
      ],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY',
      response_format: 'json',
      paging: { page_param: 'pageNo', size_param: 'numOfRows', total_path: 'Response.body.totalCount' },
      note: '교통카드 통계용 노선 목록(시간표·정거장 없음). 항목: opr_ymd·sarea_nm(권역)·rte_id·rte_nm·dptre_sttn_nm·arvl_sttn_nm. 변수 이름은 소문자 opr_ymd(가이드의 OPR_YMD 는 "필수 변수 없음"). 최근 날짜는 자료가 없을 수 있다(2026-12-01 없음, 2026-11-01 65행). 응답 resultCode 200 = 정상, 오류는 Error.code(50 자료 없음·52 필수 변수 없음)',
    },
    presets: [{ name: '예시 — 2026-11-01 전체(65행)', params: { opr_ymd: '20261101' } }],
  },
  // --- 한국철도공사 열차운행정보(data.go.kr B551457) ---
  {
    legacy: `${RAW}/공공데이터포털 한국철도공사 열차운행정보.md`,
    endpoint: {
      id: 'korail-run-codes',
      provider: 'data_go_kr',
      name_ko: '한국철도공사 열차운행정보 — 코드정보(codes2)',
      base_url: 'https://apis.data.go.kr/B551457/run/v2/codes2',
      params: [
        p('cond[type::EQ]', '코드 종류', { required: true, default: 'mrnt_cd', example: 'mrnt_cd' }),
        ...korailRunPage,
      ],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY_KORAIL',
      response_format: 'json',
      paging: TAGO_PAGING,
      note: `코드 종류를 주지 않으면 0건. 확인한 종류: mrnt_cd(주운행선 164건 — 01 경부선 …). 항목: type·code·value. ${KORAIL_RUN_NOTE}`,
    },
    presets: [{ name: '예시 — 주운행선 코드(164건)', params: { 'cond[type::EQ]': 'mrnt_cd', numOfRows: '200' } }],
  },
  {
    legacy: `${RAW}/공공데이터포털 한국철도공사 열차운행정보.md`,
    endpoint: {
      id: 'korail-run-plan',
      provider: 'data_go_kr',
      name_ko: '한국철도공사 열차운행정보 — 여객열차 운행계획(travelerTrainRunPlan2)',
      base_url: 'https://apis.data.go.kr/B551457/run/v2/travelerTrainRunPlan2',
      params: [...korailRunCond, ...korailRunPage],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY_KORAIL',
      response_format: 'json',
      paging: TAGO_PAGING,
      note: `열차 한 대가 한 행. 항목: run_ymd·trn_no·dptre_stn_cd·dptre_stn_nm·arvl_stn_cd·arvl_stn_nm·trn_plan_dptre_dt·trn_plan_arvl_dt. 역 코드는 7자리(3900023 = 서울). 하루 약 860열차. ${KORAIL_RUN_NOTE}`,
    },
    presets: [
      {
        name: '예시 — 2026-12-01 전체 열차(863건)',
        params: { 'cond[run_ymd::GTE]': '20261201', 'cond[run_ymd::LTE]': '20261201', numOfRows: '1000' },
      },
      {
        name: '예시 — 2026-12-01 KTX 101(행신→부산)',
        params: { 'cond[run_ymd::GTE]': '20261201', 'cond[run_ymd::LTE]': '20261201', 'cond[trn_no::EQ]': '00101' },
      },
    ],
  },
  {
    legacy: `${RAW}/공공데이터포털 한국철도공사 열차운행정보.md`,
    endpoint: {
      id: 'korail-run-info',
      provider: 'data_go_kr',
      name_ko: '한국철도공사 열차운행정보 — 여객열차 운행정보(travelerTrainRunInfo2)',
      base_url: 'https://apis.data.go.kr/B551457/run/v2/travelerTrainRunInfo2',
      params: [...korailRunCond, ...korailRunPage],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY_KORAIL',
      response_format: 'json',
      paging: TAGO_PAGING,
      note: `열차의 정차역마다 한 행(하루 약 9,800행). 항목: run_ymd·trn_no·trn_run_sn(순번)·stn_cd·stn_nm·mrnt_cd·mrnt_nm(주운행선)·uppln_dn_se_cd(U 상행·D 하행)·stop_se_cd·stop_se_nm(시발·여객승하차 …)·trn_arvl_dt·trn_dptre_dt. ${KORAIL_RUN_NOTE}`,
    },
    presets: [
      {
        name: '예시 — 2026-11-30 KTX 101 정차역(9행)',
        params: { 'cond[run_ymd::GTE]': '20261130', 'cond[run_ymd::LTE]': '20261130', 'cond[trn_no::EQ]': '00101' },
      },
      {
        name: '예시 — 2026-11-30 전체(9,787행, 첫 100행)',
        params: { 'cond[run_ymd::GTE]': '20261130', 'cond[run_ymd::LTE]': '20261130' },
      },
    ],
  },
  // --- 부산교통공사 ---
  {
    legacy: `${RAW}/공공데이터포털 부산교통공사 부산도시철도 열차시각표 조회.md`,
    endpoint: {
      id: 'busan-metro-train-time',
      provider: 'data_go_kr',
      name_ko: '부산교통공사 — 부산도시철도 열차시각표(getTrainTime)',
      base_url: 'https://apis.data.go.kr/B551542/trainTime/getTrainTime',
      params: [
        p('scode', '역 코드(3자리)', { example: '119' }),
        p('stime', '시작 시각(HHMM)', { example: '0600' }),
        p('etime', '끝 시각(HHMM)', { example: '0700' }),
        p('numOfRows', '한 쪽 행 수', { kind: 'int', default: '100' }),
        p('pageNo', '쪽 번호', { kind: 'int', default: '1' }),
      ],
      key_param: 'serviceKey',
      key_env: 'DATA_GO_KR_KEY',
      response_format: 'json',
      paging: { page_param: 'pageNo', size_param: 'numOfRows', total_path: 'body.totalCount' },
      note: '열차번호가 있는 역별 도착 시각(전체 106,828행). 항목: scode·sname·line·engname·trainno·arrtime·dayType·updown·endcode. 조건은 역 코드와 시각 범위만 확인했다(요일·상하행·호선·열차번호 조건은 걸리지 않음 — 받은 뒤 걸러야 한다)',
    },
    presets: [
      { name: '예시 — 서면(1호선) 06~07시(32행)', params: { scode: '119', stime: '0600', etime: '0700' } },
      { name: '예시 — 전체 첫 100행', params: {} },
    ],
  },
  // --- 레일포털(KRIC) ---
  {
    legacy: `${RAW}/KRIC 열차별 운행시간표.md`,
    endpoint: {
      id: 'kric-subway-timetable',
      provider: 'kric',
      name_ko: '레일포털 — 도시·광역철도 열차별 운행시각표(trainUseInfo/subwayTimetable)',
      base_url: 'https://openapi.kric.go.kr/openapi/trainUseInfo/subwayTimetable',
      params: [
        fixed('format', 'json'),
        p('railOprIsttCd', '운영기관 코드', { required: true, example: 'AR' }),
        p('lnCd', '선 코드', { required: true, example: 'A1' }),
        p('stinCd', '역 코드', { required: true, example: 'A01' }),
        p('dayCd', '요일(7 토요일·8 평일·9 휴일)', {
          required: true,
          kind: 'enum',
          options: ['7', '8', '9'],
          default: '8',
        }),
      ],
      key_param: 'serviceKey',
      key_env: 'KRIC_KEY',
      response_format: 'json',
      rows_path: 'body',
      doc_url: 'https://data.kric.go.kr/rips/M_01_02/detail.do?id=162&service=trainUseInfo&operation=subwayTimetable',
      note: '2026-12-02 호출 결과: resultCode 41(승인 대기 중) — 승인되면 응답 항목을 확인한다. 운영기관·선·역 코드는 도시철도 전체노선정보(kric-subway-route-info)에서 얻는다',
    },
    presets: [
      {
        name: '예시 — 공항철도 서울역 평일',
        params: { railOprIsttCd: 'AR', lnCd: 'A1', stinCd: 'A01', dayCd: '8' },
      },
      {
        name: '예시 — 1호선 서울역 평일(레일포털 샘플)',
        params: { railOprIsttCd: 'S1', lnCd: '1', stinCd: '150', dayCd: '8' },
      },
    ],
  },
  {
    legacy: `${RAW}/KRIC 역사 및 차량의 편의정보.md`,
    endpoint: {
      id: 'kric-station-cnv-facl',
      provider: 'kric',
      name_ko: '레일포털 — 역사 및 차량의 편의정보(convenientInfo/stationCnvFacl)',
      base_url: 'https://openapi.kric.go.kr/openapi/convenientInfo/stationCnvFacl',
      params: [
        fixed('format', 'json'),
        p('railOprIsttCd', '운영기관 코드', { required: true, example: 'S1' }),
        p('lnCd', '선 코드', { required: true, example: '3' }),
        p('stinCd', '역 코드', { required: true, example: '322' }),
      ],
      key_param: 'serviceKey',
      key_env: 'KRIC_KEY',
      response_format: 'json',
      rows_path: 'body',
      doc_url: 'https://data.kric.go.kr/rips/M_01_02/detail.do?id=426&service=convenientInfo&operation=stationCnvFacl',
      note: '2026-12-02 호출 결과: resultCode 30(등록되지 않은 서비스키) — 레일포털에서 이 API 의 활용 신청이 필요하다',
    },
    presets: [{ name: '예시 — 3호선 불광', params: { railOprIsttCd: 'S1', lnCd: '3', stinCd: '322' } }],
  },
  {
    legacy: `${RAW}/KRIC OpenAPI.md`,
    endpoint: {
      id: 'kric-subway-timetable-exp',
      provider: 'kric',
      name_ko: '레일포털 — 도시·광역철도 열차별 운행시각표(급행)(trainUseInfo/subwayTimetableExp)',
      base_url: 'https://openapi.kric.go.kr/openapi/trainUseInfo/subwayTimetableExp',
      params: [
        fixed('format', 'json'),
        p('railOprIsttCd', '운영기관 코드', { required: true, example: 'KR' }),
        p('lnCd', '선 코드', { required: true, example: '1' }),
        p('stinCd', '역 코드', { required: true, example: '152' }),
        p('dayCd', '요일(7 토요일·8 평일·9 휴일)', {
          required: true,
          kind: 'enum',
          options: ['7', '8', '9'],
          default: '8',
        }),
      ],
      key_param: 'serviceKey',
      key_env: 'KRIC_KEY',
      response_format: 'json',
      rows_path: 'body',
      doc_url:
        'https://data.kric.go.kr/rips/M_01_02/detail.do?id=434&service=trainUseInfo&operation=subwayTimetableExp',
      note: '2026-12-02 호출 결과: resultCode 41(승인 대기 중) — 승인되면 응답 항목을 확인한다. 변수는 레일포털 샘플 URL 대로',
    },
    presets: [
      {
        name: '예시 — 1호선 부평 평일(레일포털 샘플)',
        params: { railOprIsttCd: 'KR', lnCd: '1', stinCd: '152', dayCd: '8' },
      },
    ],
  },
  {
    legacy: `${RAW}/KRIC OpenAPI.md`,
    endpoint: {
      id: 'kric-station-transfer-info',
      provider: 'kric',
      name_ko: '레일포털 — 역사별 환승정보(convenientInfo/stationTransferInfo)',
      base_url: 'https://openapi.kric.go.kr/openapi/convenientInfo/stationTransferInfo',
      params: [
        fixed('format', 'json'),
        p('railOprIsttCd', '운영기관 코드', { required: true, example: 'S1' }),
        p('lnCd', '선 코드', { required: true, example: '3' }),
        p('stinCd', '역 코드', { required: true, example: '312' }),
      ],
      key_param: 'serviceKey',
      key_env: 'KRIC_KEY',
      response_format: 'json',
      rows_path: 'body',
      note: '2026-12-02 호출 결과: resultCode 41(승인 대기 중) — 승인되면 응답 항목을 확인한다. 변수는 레일포털 샘플 URL 대로',
    },
    presets: [{ name: '예시 — 3호선 불광(레일포털 샘플)', params: { railOprIsttCd: 'S1', lnCd: '3', stinCd: '312' } }],
  },
  {
    legacy: `${RAW}/KRIC OpenAPI.md`,
    endpoint: {
      id: 'kric-station-timetable',
      provider: 'kric',
      name_ko: '레일포털 — 역사별 운행시각표(convenientInfo/stationTimetable)',
      base_url: 'https://openapi.kric.go.kr/openapi/convenientInfo/stationTimetable',
      params: [
        fixed('format', 'json'),
        p('railOprIsttCd', '운영기관 코드', { required: true, example: 'S1' }),
        p('lnCd', '선 코드', { required: true, example: '3' }),
        p('stinCd', '역 코드', { required: true, example: '312' }),
        p('dayCd', '요일(7 토요일·8 평일·9 휴일)', {
          required: true,
          kind: 'enum',
          options: ['7', '8', '9'],
          default: '8',
        }),
      ],
      key_param: 'serviceKey',
      key_env: 'KRIC_KEY',
      response_format: 'json',
      rows_path: 'body',
      note: '2026-12-02 호출 결과: resultCode 41(승인 대기 중) — 승인되면 응답 항목을 확인한다. 변수는 레일포털 샘플 URL 대로',
    },
    presets: [
      {
        name: '예시 — 3호선 불광 평일(레일포털 샘플)',
        params: { railOprIsttCd: 'S1', lnCd: '3', stinCd: '312', dayCd: '8' },
      },
    ],
  },
  // --- 공공데이터포털 파일 데이터 API(api.odcloud.kr) ---
  od(
    'korail-ktx-stations',
    '한국철도공사 KTX 노선별 역정보',
    '/15127571/v1/uddi:ab540482-aa65-411d-908b-c961aadae08b',
    '철도운영기관·고속철도명·노선명·순번·역명·주소(102행)',
    { source_id: 'src-korail-ktx-stations' },
  ),
  od(
    'korail-logistics-bases',
    '한국철도공사 철도물류기지 현황',
    '/15028070/v1/uddi:f3e536cb-55d2-4575-b42e-b6976b9dc358',
    '구분(CY·CFS …)·면적·물류기지 조성역(11행)',
  ),
  od(
    'kr-korail-station-distance',
    '국가철도공단 코레일 역간거리',
    '/15081858/v1/uddi:0036fae1-90a2-42f0-9393-c2da578f7d35',
    '철도운영기관명·선명·역명·역간거리(km)(447행)',
  ),
  od(
    'kr-seoul-metro-station-distance',
    '국가철도공단 서울교통공사 역간거리',
    '/15081860/v1/uddi:4d9ddd46-f2fe-4521-8c6f-d33cd8579cad',
    '철도운영기관명·선명·역명·역간거리(318행)',
  ),
  od(
    'korail-station-location',
    '한국철도공사 역 위치 정보',
    '/15127532/v1/uddi:c1d09745-9e5c-48e4-b26c-c1833592509c',
    '역명·위도·경도·지역본부·출입구 개수(202행)',
    { source_id: 'src-korail-station-location' },
  ),
  od(
    'korail-station-status',
    '한국철도공사 역 운영현황 및 영업거리',
    '/3050970/v1/uddi:bc8f4b2c-3c45-4b67-985c-96616eb1680b',
    '종별·구분·단위·수량(집계 12행)',
  ),
  od(
    'korail-rail-terms',
    '한국철도공사 철도 용어해설',
    '/15044498/v1/uddi:515acbcc-3bfd-4125-bc02-80426409f8e9',
    '번호·용어명·용어해설(1,135행)',
  ),
  od(
    'korail-freight-stations',
    '한국철도공사 화물역 현황',
    '/15042207/v1/uddi:041d4d7a-a0f0-4032-9ecf-e7acd86d4268',
    '지역·역명(86행)',
    { source_id: 'src-data-go-korail-freight-stations' },
  ),
  od(
    'korail-distance-gyeongbu-hsr',
    '한국철도공사 철도운행거리 경부고속선',
    '/15128657/v1/uddi:227872ff-692c-4b29-8a84-f488ebf27186',
    '기준역명 + 역 이름별 거리(km) 표(29행)',
  ),
  od(
    'korail-distance-honam-hsr',
    '한국철도공사 철도운행거리 호남고속선',
    '/15128660/v1/uddi:1cf3a2d7-a74a-4c9b-b01c-b0c8c561ab62',
    '기준역명 + 역 이름별 거리(km) 표(31행)',
  ),
  od(
    'korail-distance-jeolla',
    '한국철도공사 철도운행거리 전라선',
    '/15128661/v1/uddi:667e5646-3a89-484e-997e-9a457db8adc5',
    '기준역명 + 역 이름별 거리(km) 표(42행)',
  ),
  od(
    'korail-distance-gangneung',
    '한국철도공사 철도운행거리 강릉선',
    '/15128662/v1/uddi:a0a0de51-5c31-4b60-9169-bd4f375ff3b0',
    '기준역명 + 역 이름별 거리(km) 표(10행)',
  ),
  od(
    'kr-korail-metro-address',
    '국가철도공단 코레일 지하철 주소데이터',
    '/15041113/v1/uddi:f8946f30-33ba-4688-9f8b-acff0c0e5cc7',
    '철도운영기관명·선명·역명·지번주소·도로명주소(1,150행)',
  ),
  od(
    'kr-idle-land',
    '국가철도공단 철도 유휴부지',
    '/15012349/v1/uddi:f90f12e0-ae8b-4bed-a257-bb4daedcb8d0',
    '일련번호·지역본부·노선명·재산 소재지·공부상 면적·용도·사용여부 등(36,341행)',
  ),
  od(
    'kr-daegu-address',
    '국가철도공단 대구교통공사 주소데이터',
    '/15041102/v1/uddi:b7a7e397-5ccb-4f37-8cd5-8d8d2896cef9',
    '철도운영기관명·선명·역명·도로명주소·전화번호(94행)',
  ),
  od(
    'kr-busan1-location',
    '국가철도공단 부산1호선 역위치',
    '/15041165/v1/uddi:aee57e27-dd9b-46e3-85d7-b6f7a10c1c5a',
    '철도운영기관명·선명·역명·위도·경도(40행)',
  ),
  od(
    'kr-busan-address',
    '국가철도공단 부산교통공사 주소데이터',
    '/15041101/v1/uddi:209f5216-4ff3-420c-a737-d1eaf534e14f',
    '철도운영기관명·선명·역명·지번주소·도로명주소(114행)',
  ),
  od(
    'kr-seoul1-location',
    '국가철도공단 수도권1호선 역위치',
    '/15041300/v1/uddi:b5c21000-bf1b-4067-9d9d-fdd275e046d6',
    '철도운영기관명·선명·역명·위도·경도(102행)',
  ),
  od(
    'kr-seoul5-location',
    '국가철도공단 수도권5호선 역위치',
    '/15041304/v1/uddi:fd80b713-79bf-4f66-aa93-9d480e584634',
    '철도운영기관명·선명·역명·위도·경도(56행)',
  ),
  od(
    'kr-seoul9-location',
    '국가철도공단 수도권9호선 역위치',
    '/15041335/v1/uddi:cd5381df-0296-4ece-83ad-fda1f8f85e12',
    '철도운영기관명·선명·역명·위도·경도(38행)',
  ),
  od(
    'kr-sinbundang-distance',
    '국가철도공단 신분당선 역간거리',
    '/15041074/v1/uddi:c5027cff-a341-47cb-b85d-8994fa570d38',
    '철도운영기관명·선명·역명·역간거리(16행)',
  ),
  od(
    'kr-sinbundang-location',
    '국가철도공단 신분당선 역위치',
    '/15041337/v1/uddi:256d7380-e813-4155-a286-bdcf306f111c',
    '철도운영기관명·선명·역명·위도·경도(16행)',
  ),
  od(
    'kr-rail-dictionary',
    '국가철도공단 철도 용어 사전',
    '/15067592/v1/uddi:3f90ca47-e1a3-4c96-88d2-ec777a82ec87',
    '용어사전순번·용어명·용어설명·등록일시·데이터기준일(10,631행)',
  ),
  od(
    'seoul-metro-timetable',
    '서울교통공사 서울도시철도 열차운행시각표',
    '/15098251/v1/uddi:895a541f-19c4-4457-a330-99ae77b0dc4b',
    '고유번호·호선·역사코드·역사명·열차코드·열차도착시간·열차출발시간·출발역·도착역·방향(UP/DOWN)·주중주말(DAY …)·급행여부(423,107행 — 열차번호가 있는 정차 단위)',
  ),
  od(
    'incheon1-weekday-up',
    '인천교통공사 1호선 평일상선 열차운행시각표',
    '/15051203/v1/uddi:7bebc8fb-81a4-430c-84fe-c22e70386716',
    '열차 한 대가 한 행, 역 이름이 열(157행)',
  ),
  od(
    'incheon1-weekday-down',
    '인천교통공사 1호선 평일하선 열차운행시각표',
    '/15051204/v1/uddi:36160863-f963-4332-a83d-fbb0e06bba0d',
    '열차 한 대가 한 행, 역 이름이 열(155행)',
  ),
  od(
    'incheon1-holiday-up',
    '인천교통공사 1호선 휴일상선 열차운행시각표',
    '/15051205/v1/uddi:feee5189-c514-4572-ada3-9578e7115183',
    '열차 한 대가 한 행, 역 이름이 열(131행)',
  ),
  od(
    'incheon1-holiday-down',
    '인천교통공사 1호선 휴일하선 열차운행시각표',
    '/15051206/v1/uddi:43357f42-ec76-4712-8245-87d36d58fe73',
    '열차 한 대가 한 행, 역 이름이 열(131행)',
  ),
  od(
    'incheon2-weekday-up',
    '인천교통공사 2호선 평일상선 열차운행시각표',
    '/15051210/v1/uddi:4769b3a2-6e7e-4c0e-a347-a9aa689a4a3a',
    '열차 한 대가 한 행, 역 이름이 열(232행)',
  ),
  od(
    'incheon2-weekday-down',
    '인천교통공사 2호선 평일하선 열차운행시각표',
    '/15051208/v1/uddi:344a972f-08ec-4422-aa36-aa1c152ad002',
    '열차 한 대가 한 행, 역 이름이 열(236행)',
  ),
  od(
    'incheon2-holiday-up',
    '인천교통공사 2호선 휴일상선 열차운행시각표',
    '/15051209/v1/uddi:5a3573bd-fed1-48d7-93bc-ca5c8d0d44b4',
    '열차 한 대가 한 행, 역 이름이 열(186행)',
  ),
  od(
    'incheon2-holiday-down',
    '인천교통공사 2호선 휴일하선 열차운행시각표',
    '/15051207/v1/uddi:b22e16bc-706a-4e73-aa57-b4bab7c308f6',
    '열차 한 대가 한 행, 역 이름이 열(186행)',
  ),
  od(
    'gwangju-timetable',
    '광주교통공사 열차 시간표',
    '/15111497/v1/uddi:6f046dc6-e987-46a6-b5f6-b270e508c7ab',
    '기준일자·호선·역사코드·역사명·요일·방향(상_하행)·도착시간·종착역 코드·종착역명(14,730행 — 열차번호 없음)',
  ),
  od(
    'daegu1-down',
    '대구교통공사 1호선 열차시각표(하선)',
    '/15138731/v1/uddi:4e79e06e-4fb0-4b9a-9220-df9c6afb2357',
    '역이 행, 열차번호(1001 …)가 열(204행)',
  ),
  od(
    'daegu2-up',
    '대구교통공사 2호선 열차시각표(상선)',
    '/3033376/v1/uddi:b5aaee53-d3a4-4f1a-9fad-da05c77ca049',
    '역이 행, 열차번호(2002 …)가 열(169행)',
  ),
  od(
    'daegu2-down',
    '대구교통공사 2호선 열차시각표(하선)',
    '/15138732/v1/uddi:2d37b2e6-37a0-43c2-a98b-a9413bb8ce33',
    '역이 행, 열차번호(2001 …)가 열(168행)',
  ),
  od(
    'daegu3-up',
    '대구교통공사 3호선 열차시각표(상선)',
    '/15065532/v1/uddi:84150af2-5c5e-487d-be77-a7f9e7fc80be',
    '역이 행, 열차번호(3002 …)가 열(174행)',
  ),
  od(
    'daegu3-down',
    '대구교통공사 3호선 열차시각표(하선)',
    '/15138734/v1/uddi:ee14e4d3-d46a-4dd7-8f23-e402f231ed68',
    '역이 행, 열차번호(3001 …)가 열(174행)',
  ),
];

/** 카탈로그 시드(id 기준 upsert). 출처·외부 시스템이 아직 DB 에 없으면 그 연결만 비운다 */
export async function seedApiCatalog(
  db: Queryable,
  authorId: string | null = null,
): Promise<{ created: string[]; updated: string[]; skipped: string[]; presets: number }> {
  const out = { created: [] as string[], updated: [] as string[], skipped: [] as string[], presets: 0 };
  for (const { endpoint, presets } of API_CATALOG_SEED) {
    const e = { ...endpoint };
    if (e.source_id) {
      const s = await db.query(`SELECT 1 FROM source WHERE id = $1 AND deleted_at IS NULL`, [e.source_id]);
      if (!s.rows.length) e.source_id = null;
    }
    if (e.external_system) {
      const s = await db.query(`SELECT 1 FROM ref_external_system WHERE code = $1`, [e.external_system]);
      if (!s.rows.length) e.external_system = null;
    }
    const r = await upsertApiEndpoint(db, e, authorId);
    out[r].push(e.id);
    if (r === 'skipped') continue;
    // 예시 즐겨찾기: 같은 이름이 있으면 매개변수만 맞춘다(사용자가 만든 다른 이름의 즐겨찾기는 건드리지 않음)
    for (const ps of presets ?? []) {
      const cur = await db.query(`SELECT id FROM ingest.api_preset WHERE endpoint_id = $1 AND name = $2`, [
        e.id,
        ps.name,
      ]);
      if (cur.rows[0]) await updateApiPreset(db, Number(cur.rows[0].id), { params: ps.params });
      else await createApiPreset(db, e.id, ps);
      out.presets++;
    }
  }
  return out;
}
