/**
 * OpenAPI 3.1 문서(docs/spec/04-api.md FR-API-002). 개체 계약(zod, packages/contracts)을 z.toJSONSchema 로 옮겨
 * components.schemas 에 <Type>Create·<Type>Update·<Type>Read 를 두고, 관리 API 경로를 적는다.
 * 표현할 수 없는 검사(superRefine 등)는 빠진다 — 최종 검증은 서버(zod·도메인 적용기)가 한다.
 */
import * as contracts from '@k-raildex/contracts';
import { codes, entityContracts, type EntityType } from '@k-raildex/contracts';
import { z } from 'zod';

type Json = Record<string, unknown>;

const pascal = (t: string) =>
  t
    .split(/[_-]/)
    .map((s) => s[0]!.toUpperCase() + s.slice(1))
    .join('');

function toSchema(schema: z.ZodType, io: 'input' | 'output'): Json {
  try {
    const s = z.toJSONSchema(schema, { io, unrepresentable: 'any', target: 'draft-2020-12' }) as Json;
    delete s.$schema;
    return s;
  } catch (e) {
    return { description: `스키마 변환 실패: ${(e as Error).message}` };
  }
}

const errorSchema: Json = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        details: {
          type: 'array',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, rule: { type: 'string' }, message: { type: 'string' } },
          },
        },
      },
    },
  },
};

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: Json) => ({ 'application/json': { schema } });
const errors = Object.fromEntries(
  ['400', '401', '403', '404', '409', '422'].map((c) => [c, { $ref: `#/components/responses/Error` }]),
);
const ok = (schema: Json = { type: 'object' }, code = '200') => ({
  [code]: { description: 'OK', content: json(schema) },
});
const pathParam = (name: string) => ({ name, in: 'path', required: true, schema: { type: 'string' } });
const queryParam = (name: string, schema: Json = { type: 'string' }) => ({
  name,
  in: 'query',
  required: false,
  schema,
});

const writeOpts = [queryParam('dry_run', { type: 'boolean' }), queryParam('rationale'), queryParam('changeset_title')];

export function buildOpenApi(): Json {
  const schemas: Json = {
    Error: errorSchema,
    WriteResult: {
      type: 'object',
      properties: {
        id: { type: ['string', 'null'] },
        version: { type: ['integer', 'null'] },
        changeset_id: { type: 'string' },
        data_version: { type: ['integer', 'null'] },
        dry_run: { type: 'boolean' },
        data: { type: ['object', 'null'] },
        warnings: { type: 'array' },
      },
    },
    ListItem: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        type: { type: 'string' },
        name_ko: { type: ['string', 'null'] },
        name_en: { type: ['string', 'null'] },
        status: { type: ['string', 'null'] },
        stage: { type: ['string', 'null'] },
        review_status: { type: ['string', 'null'] },
        version: { type: 'integer' },
        updated_at: { type: 'string', format: 'date-time' },
        deleted_at: { type: ['string', 'null'], format: 'date-time' },
      },
    },
  };
  const paths: Json = {};
  for (const [type, c] of Object.entries(entityContracts) as [EntityType, (typeof entityContracts)[EntityType]][]) {
    const P = pascal(type);
    schemas[`${P}Create`] = toSchema(c.create, 'input');
    schemas[`${P}Update`] = toSchema(c.update, 'input');
    schemas[`${P}Read`] = toSchema(c.read, 'output');
    const k = type.replace(/_/g, '-');
    const tag = [codes.entityType.labels[type].ko];
    paths[`/v1/admin/${k}`] = {
      get: {
        tags: tag,
        summary: `${type} 목록`,
        parameters: ['q', 'status', 'review_status', 'region', 'area', 'line', 'operator', 'updated_since', 'sort']
          .map((n) => queryParam(n))
          .concat([
            queryParam('include_deleted', { type: 'boolean' }),
            queryParam('limit', { type: 'integer', minimum: 1, maximum: 500 }),
            queryParam('offset', { type: 'integer', minimum: 0 }),
          ]),
        responses: {
          ...ok({
            type: 'object',
            properties: {
              items: { type: 'array', items: ref('ListItem') },
              total: { type: 'integer' },
              limit: { type: 'integer' },
              offset: { type: 'integer' },
            },
          }),
          ...errors,
        },
      },
      post: {
        tags: tag,
        summary: `${type} 생성`,
        parameters: writeOpts,
        requestBody: { required: true, content: json(ref(`${P}Create`)) },
        responses: { ...ok(ref('WriteResult'), '201'), ...errors },
      },
    };
    paths[`/v1/admin/${k}/{id}`] = {
      parameters: [pathParam('id')],
      get: {
        tags: tag,
        summary: `${type} 상세(derived·referenced_by 포함)`,
        responses: {
          ...ok({
            type: 'object',
            properties: {
              data: ref(`${P}Read`),
              version: { type: 'integer' },
              derived: { type: 'object' },
              referenced_by: { type: 'object' },
            },
          }),
          ...errors,
        },
      },
      patch: {
        tags: tag,
        summary: `${type} 부분 수정(If-Match 필수)`,
        parameters: [{ name: 'If-Match', in: 'header', required: true, schema: { type: 'string' } }, ...writeOpts],
        requestBody: { required: true, content: json(ref(`${P}Update`)) },
        responses: { ...ok(ref('WriteResult')), ...errors, '428': { $ref: '#/components/responses/Error' } },
      },
      delete: {
        tags: tag,
        summary: `${type} 소프트 삭제(purge=true 면 휴지통에서 영구 삭제)`,
        parameters: [queryParam('purge', { type: 'boolean' }), queryParam('reason'), ...writeOpts],
        responses: { ...ok(ref('WriteResult')), ...errors },
      },
    };
    paths[`/v1/admin/${k}/{id}/restore`] = {
      parameters: [pathParam('id')],
      post: { tags: tag, summary: '휴지통 복구', responses: { ...ok(ref('WriteResult')), ...errors } },
    };
    paths[`/v1/admin/${k}/{id}/history`] = {
      parameters: [pathParam('id')],
      get: { tags: tag, summary: '변경 이력', responses: { ...ok(), ...errors } },
    };
    paths[`/v1/admin/${k}/{id}/revert`] = {
      parameters: [pathParam('id')],
      post: { tags: tag, summary: 'op 하나 되돌리기({ changeset_id, seq })', responses: { ...ok(), ...errors } },
    };
    paths[`/v1/admin/${k}/validate`] = {
      post: {
        tags: tag,
        summary: '저장 없이 검증(id 쿼리가 있으면 수정으로)',
        parameters: [queryParam('id')],
        requestBody: { required: true, content: json({ oneOf: [ref(`${P}Create`), ref(`${P}Update`)] }) },
        responses: { ...ok(), ...errors },
      },
    };
  }
  const misc: [string, string, string][] = [
    ['get', '/v1/admin/trash', '휴지통'],
    ['get', '/v1/admin/lookup', '참조 선택기(type, q)'],
    ['get', '/v1/admin/reference', '코드값·권역·시·도·외부 시스템'],
    ['get', '/v1/admin/entities/{id}/references', '참조 행'],
    ['post', '/v1/admin/entities/{id}/rename', 'ID 변경(id_redirect)'],
    ['post', '/v1/admin/stations/{id}/merge', '역 병합'],
    ['get', '/v1/admin/osm/runs', 'OSM 수집 실행 목록(진행 상황·요약·바뀐 점 수·대기 작업)'],
    ['post', '/v1/admin/osm/runs', 'OSM 다시 받기(Overpass, importer.run osm-rail live)'],
    ['get', '/v1/admin/osm/runs/{id}/changes', 'OSM 수집 바뀐 점(표 + 전·후 GeoJSON, kind)'],
    [
      'get',
      '/v1/admin/osm/objects/{category}',
      'OSM 객체 목록(역·철도 노선·계획 선로·시설 — q·kind·match·state·limit·offset, 종류별 건수)',
    ],
    [
      'get',
      '/v1/admin/osm/objects/{category}/{ref}',
      'OSM 객체 세부(태그·대응 개체·철도 노선 구성 선로 + 지도 GeoJSON, ODbL)',
    ],
    [
      'get',
      '/v1/admin/osm/objects/{category}/{ref}/candidates',
      'OSM 객체와 연결할 우리 개체 후보(역·시설 = 둘레 이름·거리순, 철도 노선·계획 = 이름 유사도, type·q)',
    ],
    ['get', '/v1/admin/map/osm-features', 'OSM 역·시설 객체(bbox·station_id·facility_id)'],
    ['get', '/v1/admin/lines/{id}/stations', '정거장 목록'],
    ['put', '/v1/admin/lines/{id}/stations', '정거장 전체 교체'],
    [
      'get',
      '/v1/admin/lines/{id}/stops',
      '정거장 순서 표(번호·이름·구분·접속 철도 노선·역간 거리·영업 거리·소재지, 앞뒤)',
    ],
    ['get', '/v1/admin/stations/{id}/stop-neighbors', '역 그룹의 앞뒤 정거장(모든 노선)'],
    ['get', '/v1/admin/changesets', '변경 묶음 목록(status, origin)'],
    ['post', '/v1/admin/changesets', 'draft 제출'],
    ['get', '/v1/admin/changesets/{id}', '변경 묶음 상세'],
    ['post', '/v1/admin/changesets/{id}/preview', '미리 보기(롤백)'],
    ['post', '/v1/admin/changesets/{id}/approve', '승인(적용)'],
    ['post', '/v1/admin/changesets/{id}/reject', '반려'],
    ['post', '/v1/admin/changesets/{id}/revert', '되돌림 묶음 생성·적용'],
    ['get', '/v1/admin/bulk/targets', '여러 건 입력 대상·필드'],
    ['post', '/v1/admin/bulk/parse', '여러 건 입력: 표(TSV·CSV) → 열 대응 추정·값 해석·행별 오류'],
    ['post', '/v1/admin/bulk/submit', '여러 건 입력: draft 변경 묶음(origin bulk_import)'],
    ['get', '/v1/admin/external/providers', '외부 API 제공처'],
    ['get', '/v1/admin/external/endpoints', '외부 API 엔드포인트 카탈로그'],
    ['post', '/v1/admin/external/endpoints', '엔드포인트 등록'],
    ['get', '/v1/admin/external/endpoints/{id}', '엔드포인트 상세'],
    ['patch', '/v1/admin/external/endpoints/{id}', '엔드포인트 수정(If-Match 선택)'],
    ['delete', '/v1/admin/external/endpoints/{id}', '엔드포인트 삭제(소프트)'],
    ['post', '/v1/admin/external/catalog/seed', '초기 카탈로그 upsert'],
    ['post', '/v1/admin/external/endpoints/{id}/call', '호출(본문 = 매개변수, 키는 서버가 주입·가림)'],
    ['post', '/v1/admin/external/endpoints/{id}/call-all-pages', '페이지 전부(max_pages)'],
    ['get', '/v1/admin/external/calls', '호출 기록(endpoint_id)'],
    ['get', '/v1/admin/external/calls/{id}', '호출 결과(본문 보관 중이면 원문·행)'],
    ['post', '/v1/admin/external/calls/{id}/snapshot', '결과를 스냅샷 문서로'],
    ['post', '/v1/admin/external/calls/{id}/compare', '응답 행 ↔ external_ref 개체 비교'],
    ['get', '/v1/admin/external/ref-codes', '역 → 외부 코드(entity_id, system)'],
    ['get', '/v1/admin/external/presets', '즐겨찾기 목록(endpoint_id)'],
    ['get', '/v1/admin/external/endpoints/{id}/presets', '엔드포인트 즐겨찾기'],
    ['post', '/v1/admin/external/endpoints/{id}/presets', '즐겨찾기 저장'],
    ['patch', '/v1/admin/external/presets/{pid}', '즐겨찾기 수정'],
    ['delete', '/v1/admin/external/presets/{pid}', '즐겨찾기 삭제'],
    ['get', '/v1/admin/external/keys', '키 상태(변수 유무·최근 성공, 값 없음)'],
    ['get', '/v1/admin/entities/{id}/attachments', '첨부 목록'],
    ['post', '/v1/admin/entities/{id}/attachments', '첨부 추가(변경 묶음)'],
    ['patch', '/v1/admin/attachments/{aid}', '첨부 수정(If-Match)'],
    ['delete', '/v1/admin/attachments/{aid}', '첨부 삭제(소프트)'],
    ['get', '/v1/admin/documents', '문서 목록(q, source_id, kind, parent)'],
    ['post', '/v1/admin/documents', '문서 업로드(multipart: file, kind, license_class, source_id, origin_url, title)'],
    ['get', '/v1/admin/documents/{id}', '문서 상세(include_text)'],
    ['patch', '/v1/admin/documents/{id}', '문서 수정(license_class, publishable, title, origin_url)'],
    ['get', '/v1/admin/documents/{id}/download', '원문 내려받기(스트림)'],
    ['post', '/v1/admin/documents/{id}/extract-text', '텍스트 추출 작업'],
    ['post', '/v1/admin/documents/{id}/pages', '쪽 이미지 생성 작업'],
    ['get', '/v1/admin/documents/{id}/pages', '쪽 이미지 목록'],
    ['get', '/v1/admin/documents/{id}/pages/{n}/image', '쪽 이미지(PNG)'],
    ['post', '/v1/admin/documents/{id}/crop', '그림 잘라 내기 → figure_crop'],
    ['get', '/v1/admin/quality', '품질 규칙별 건수'],
    ['get', '/v1/admin/quality/{rule}', '품질 규칙 대상 목록'],
    ['get', '/v1/admin/plan-lineage', '계획 계보: 상위 계획 종류(kind)의 반영 항목·계보 간선(0009 PL)'],
    ['get', '/v1/admin/plan-sheet/items', '엑셀식 표: 고른 상위 계획(program=a,b)의 반영 항목·추진방향(0011)'],
    ['get', '/v1/admin/plan-sheet/plans', '엑셀식 표: 계획 사업(고른 상위 계획 — 합집합)과 상위 계획마다의 분류(0011)'],
    ['post', '/v1/admin/plan-sheet/export', '엑셀식 표 내려받기: 화면의 표(칸·행) → xlsx·csv(0011)'],
    ['get', '/v1/admin/timetable-editions', '시간표 판 목록(상태·운행 수)'],
    ['get', '/v1/admin/trains', '열차 목록(edition, operator_id, service_id, train_class_id, q, problem)'],
    ['get', '/v1/admin/trains/stop-candidates', '미해석 정차의 정거장 후보(trip_id, seq, q)'],
    ['post', '/v1/admin/trains/stop-alias', '원문 역명 별칭 제안(draft 변경 묶음)'],
    ['get', '/v1/admin/trains/{operator}/{trainNo}', '열차 상세(판별 운행·정차·경로·번호대)'],
    ['get', '/v1/admin/stations/{id}/timetable', '역 그룹 시간표(판 선택·옛 역별 시간표 대조)'],
    ['get', '/v1/admin/map/lines', '시점별 노선 GeoJSON(at, stage_min, include_undated)'],
    ['get', '/v1/admin/map/stations', '시점별 역 GeoJSON'],
    ['get', '/v1/admin/map/current-stations', '현재 역 GeoJSON(mv_map_station)'],
    ['get', '/v1/admin/map/current-lines', '현재 노선 GeoJSON(mv_map_line, ODbL)'],
    ['get', '/v1/admin/map/plan-lines', 'OSM 선형이 없는 노선의 자체 선형 GeoJSON(v_line_shape)'],
    ['post', '/v1/admin/stations/coords', '역 그룹 좌표 한꺼번에 고치기(한 변경 묶음, dry_run)'],
    ['get', '/v1/admin/lines/{id}/merge-preview', '노선 흡수 미리 보기(into_id·after_line_station_id)'],
    ['post', '/v1/admin/lines/{id}/merge', '노선 흡수(연장 구간 노선 → 본 노선, dry_run, 되돌리기 불가)'],
    [
      'post',
      '/v1/admin/plans/{id}/lines',
      '계획에 노선 더하기(새 철도 노선·다른 안, 노선 만들기 + 계획 연결 한 변경 묶음)',
    ],
    ['get', '/v1/admin/map/plan-geometry/{plan_id}', '계획 표시 선형(v_plan_shape)·기존 노선 구간·신설·연장 노선 목록'],
    [
      'get',
      '/v1/admin/map/line-own-geometry/{line_id}',
      '노선 자체 선형·표시 선형(v_line_shape)·선형 후보·OSM 계획 선로·잇는 계획',
    ],
    [
      'get',
      '/v1/admin/map/line-section',
      '기존 노선 구간 미리 보기(line_id, from, to 정거장 — 노선 OSM 선형을 자른 선, ODbL)',
    ],
    [
      'get',
      '/v1/admin/map/focus/{type}/{id}',
      '개체 지도 강조(역 그룹·정거장·철도 노선·운행 노선·시설): 강조할 철도 노선·역 그룹·시설 id + 시설 점',
    ],
    ['get', '/v1/admin/map/timeline', '연도별 개통 예정 계획 수'],
    [
      'get',
      '/v1/admin/address/convert',
      '도로명주소 ↔ 지번주소 후보(행정안전부 도로명주소 API, 키 없으면 VWorld 역지오코딩)',
    ],
    ['get', '/v1/admin/address/geocode', '도로명·지번주소 → 좌표(VWorld 지오코더, WGS84)'],
    ['get', '/v1/admin/address/reverse', '좌표 → 도로명·지번주소(VWorld 역지오코딩, 근사)'],
    ['get', '/v1/admin/tokens', '서비스 토큰 목록'],
    ['post', '/v1/admin/tokens', '서비스 토큰 발급(평문은 한 번만)'],
    ['delete', '/v1/admin/tokens/{id}', '서비스 토큰 폐기'],
    ['get', '/v1/admin/jobs', '작업(pg-boss)·실행 기록(ingest.run) 목록(state, name, kind, limit)'],
    ['post', '/v1/admin/jobs', '작업 보내기({ name, data } — 허용 작업만)'],
    ['get', '/v1/admin/jobs/importer-tasks', '보낼 수 있는 작업·수집기 과제 목록'],
    ['get', '/v1/admin/jobs/{id}', '작업 상세(uuid = pg-boss, run-<번호> = 실행 기록)'],
    ['get', '/v1/admin/ops/status', '운영 상태(24시간 실패·마지막 백업·큐 길이) — 대시보드 배너'],
    ['post', '/v1/admin/validate-all', '전체 검증(작업, sync=true 면 동기 결과)'],
    ['get', '/v1/admin/validate-all/last', '마지막 전체 검증 결과'],
    ['post', '/v1/admin/documents/{id}/refetch', '원본 재다운로드(origin_url, 바뀌면 새 판)'],
    ['get', '/v1/admin/settings', '알려진 설정 목록'],
    ['get', '/v1/admin/settings/agent-budget', '에이전트 월 예산·이번 달 사용액'],
    ['put', '/v1/admin/settings/agent-budget', '에이전트 월 예산 변경({ monthly_usd })'],
    ['get', '/v1/meta', '데이터 판·개체 수·마이그레이션'],
    ['get', '/health', '상태'],
  ];
  for (const [method, path, summary] of misc) {
    const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => pathParam(m[1]!));
    const entry = (paths[path] ??= {}) as Json;
    entry[method] = {
      summary,
      ...(params.length ? { parameters: params } : {}),
      ...(path === '/health' ? { security: [] } : {}),
      responses: { ...ok(), ...errors },
    };
  }
  // 공개 API(docs/spec/04-api.md 5절) — 응답 계약은 contracts/src/public(zod strict). 범위 public:read
  const pub: [string, string, keyof typeof contracts | null, string[]][] = [
    ['/v1/public/version', '현재 데이터 판', null, []],
    ['/v1/public/home', '홈: 통계·권역별 집계·개통 예정·최근 변경', 'publicHomeSchema', []],
    ['/v1/public/areas', '권역·시·도별 집계', 'publicAreasSchema', []],
    [
      '/v1/public/lines',
      '노선 목록',
      'publicLineListSchema',
      ['rail_class', 'category', 'status', 'area', 'region', 'is_wide_area', 'q', 'limit', 'offset'],
    ],
    ['/v1/public/lines/{id}', '노선 상세(정거장 순서·운행 노선·관련 계획·연혁·출처)', 'publicLineDetailSchema', []],
    [
      '/v1/public/stations',
      '역 목록 + 탭 숫자(facets)',
      'publicStationListSchema',
      [
        'area',
        'region',
        'status',
        'opened',
        'line_class',
        'service_kind',
        'line_id',
        'q',
        'include_facilities',
        'limit',
        'offset',
      ],
    ],
    [
      '/v1/public/stations/{id}',
      '역 상세(노선별 절·이웃 역·시간표 요약·관련 계획·환승센터)',
      'publicStationDetailSchema',
      [],
    ],
    [
      '/v1/public/services',
      '운행 노선 목록',
      'publicServiceListSchema',
      ['kind', 'status', 'area', 'line_id', 'train_class_id', 'limit', 'offset'],
    ],
    ['/v1/public/services/{id}', '운행 노선 상세(정차 패턴)', 'publicServiceDetailSchema', []],
    ['/v1/public/timetable/{station_id}', '역 시간표(요일 설명 해석·원문 분리)', 'publicTimetableSchema', []],
    [
      '/v1/public/plans',
      '계획 목록',
      'publicPlanListSchema',
      [
        'program_id',
        'stage',
        'stage_min',
        'state',
        'area',
        'region',
        'scope',
        'ref_class',
        'category',
        'line_id',
        'station_id',
        'has_target',
        'q',
        'limit',
        'offset',
      ],
    ],
    ['/v1/public/plans/{id}', '계획 상세(단계·기대 일정·반영 내역·역할·근거 원문)', 'publicPlanDetailSchema', []],
    [
      '/v1/public/plan-programs',
      '상위 계획 목록',
      'publicPlanProgramListSchema',
      ['kind', 'status', 'limit', 'offset'],
    ],
    ['/v1/public/plan-programs/{id}', '상위 계획 상세 + 반영 계획', 'publicPlanProgramDetailSchema', []],
    [
      '/v1/public/transfer-centers',
      '환승센터 목록',
      'publicTransferCenterListSchema',
      ['status', 'kind', 'area', 'region', 'limit', 'offset'],
    ],
    ['/v1/public/transfer-centers/{id}', '환승센터 상세', 'publicTransferCenterDetailSchema', []],
    ['/v1/public/upcoming', '개통 예정(철도 노선·역·계획)', 'publicUpcomingSchema', ['area']],
    ['/v1/public/closed', '폐선·폐역·운행 종료', 'publicClosedSchema', []],
    [
      '/v1/public/timeline',
      '연표(v_event_all)',
      'publicTimelineSchema',
      ['decade', 'year', 'type', 'target', 'area', 'include_derived', 'undated', 'limit', 'offset'],
    ],
    ['/v1/public/trains', '열차번호대·차량번호대', 'publicTrainsSchema', []],
    ['/v1/public/train-classes', '열차 등급', 'publicTrainClassListSchema', []],
    ['/v1/public/numbers/search', '번호 찾기(열차번호·차량번호 따로)', 'publicNumberSearchSchema', ['n']],
    ['/v1/public/search', '통합 검색(mv_search)', 'publicSearchSchema', ['q', 'type', 'area', 'limit']],
    [
      '/v1/public/map/stations.geojson',
      '역 지도(at 없음 = 현재, at=연도|future = 시점별)',
      'publicMapStationsSchema',
      ['at', 'stage_min', 'include_undated'],
    ],
    ['/v1/public/map/stops.geojson', '정거장 점(현재 지도 확대용, 0072)', 'publicMapStopsSchema', []],
    [
      '/v1/public/map/lines.geojson',
      '노선 지도(OSM 선형이면 ODbL attribution)',
      'publicMapLinesSchema',
      ['at', 'stage_min', 'include_undated'],
    ],
    [
      '/v1/public/map/plans.geojson',
      '계획 선형(at 없음 = 올해)',
      'publicMapPlansSchema',
      ['at', 'stage_min', 'include_undated'],
    ],
    ['/v1/public/map/timeline', '연도 슬라이더(연도별 개통 예정 계획)', 'publicMapTimelineSchema', ['stage_min']],
    [
      '/v1/public/map/services/{id}.geojson',
      '운행 노선 선형(정차 구간 + 운행 예정 노선, ODbL)',
      'publicMapServiceSchema',
      [],
    ],
    ['/v1/public/documents/{id}', '공개 원문 다운로드(publishable·공개 라이선스, 아니면 404)', null, ['disposition']],
    ['/v1/public/documents/{id}/info', '공개 원문 정보', 'publicDocumentInfoSchema', []],
    [
      '/v1/public/sources',
      '출처 목록(공개 원문 링크)',
      'publicSourceListSchema',
      ['type', 'q', 'with_documents', 'limit', 'offset'],
    ],
    ['/v1/public/route-maps', '공식 노선도', 'publicRouteMapListSchema', []],
    ['/v1/public/terms', '용어', 'publicTermListSchema', []],
    ['/v1/public/feed/changes', '최근 변경(Atom 재료)', 'publicFeedSchema', ['limit']],
    ['/v1/public/sitemap-entries', '사이트맵 경로·갱신일', 'publicSitemapSchema', []],
    ['/v1/public/redirects', '옛 id → 새 id 전체', 'publicRedirectListSchema', []],
    ['/v1/public/redirects/{old_id}', '옛 id → 새 id 정보(없으면 404)', 'pubRedirectSchema', []],
  ];
  for (const [path, summary, schemaName, query] of pub) {
    const params = [
      ...[...path.matchAll(/\{(\w+)\}/g)].map((m) => pathParam(m[1]!)),
      ...query.map((n) => queryParam(n)),
    ];
    let content: Json | undefined;
    if (schemaName) {
      const name = schemaName[0]!.toUpperCase() + schemaName.slice(1).replace(/Schema$/, '');
      schemas[name] = toSchema(contracts[schemaName] as z.ZodType, 'output');
      content = json(ref(name));
    }
    const entry = (paths[path] ??= {}) as Json;
    entry.get = {
      summary,
      tags: ['public'],
      security: [{ bearer: [] }],
      ...(params.length ? { parameters: params } : {}),
      responses: {
        '200': { description: 'OK(ETag·X-Data-Version·Cache-Control)', ...(content ? { content } : {}) },
        '301': { description: '옛 id(id_redirect) — Location 에 새 경로' },
        '304': { description: 'If-None-Match 일치' },
        '410': { description: '삭제된 개체' },
        ...errors,
      },
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'K-Raildex API',
      version: '0.1.0',
      description: '관리 API·공개 읽기 API(docs/spec/04-api.md). 127.0.0.1 전용.',
    },
    servers: [{ url: 'http://127.0.0.1:5100' }],
    security: [{ cfAccess: [] }, { bearer: [] }],
    paths,
    components: {
      schemas,
      responses: { Error: { description: '오류(FR-API-006)', content: json(ref('Error')) } },
      securitySchemes: {
        cfAccess: { type: 'apiKey', in: 'header', name: 'Cf-Access-Jwt-Assertion' },
        bearer: { type: 'http', scheme: 'bearer' },
      },
    },
  };
}
