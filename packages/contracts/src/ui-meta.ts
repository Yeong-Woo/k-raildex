/**
 * 관리 앱 폼 메타데이터 (WP 2.4, docs/spec/05-admin-app.md FR-ADM-021).
 * 계약의 모든 필드에 라벨·위젯·그룹을 준다. 빠진 필드가 있으면 시험(ui-meta.test.ts)이 실패한다.
 */
import type { CodeDomain } from './codes';
import type { EntityType } from './ids';

export type Widget =
  | { kind: 'id' }
  | { kind: 'text' }
  | { kind: 'textarea' }
  | { kind: 'markdown' }
  | { kind: 'number'; integer?: boolean }
  | { kind: 'boolean' }
  | { kind: 'code'; domain: CodeDomain }
  /** 코드값 여러 개(체크 상자) */
  | { kind: 'codes'; domain: CodeDomain }
  | { kind: 'fuzzy' }
  | { kind: 'date' }
  | { kind: 'point' }
  | { kind: 'color' }
  | { kind: 'url' }
  | { kind: 'ref'; target: EntityType }
  | { kind: 'refs'; target: EntityType }
  | { kind: 'region' }
  | { kind: 'regions' }
  | { kind: 'area' }
  | { kind: 'areas' }
  | { kind: 'document' }
  | { kind: 'json' }
  | { kind: 'string_list' }
  | { kind: 'sources' }
  | { kind: 'names' }
  | { kind: 'external_refs' }
  /** 특수 편집기(05 문서 4절). 관리 앱이 editor 이름으로 컴포넌트를 고른다 */
  | { kind: 'editor'; editor: string };

export interface FieldMeta {
  label: string;
  widget: Widget;
  group: string;
  help?: string;
  /** 생성 후 고칠 수 없다(id — 변경은 "ID 변경" 동작) */
  createOnly?: boolean;
}

export interface GroupMeta {
  key: string;
  label: string;
}

export interface EntityUiMeta {
  label: string;
  /** 목록 표 기본 열 */
  listColumns: string[];
  /** 화면 제목으로 쓰는 필드 */
  titleField: string;
  groups: GroupMeta[];
  fields: Record<string, FieldMeta>;
}

// ---------------------------------------------------------------------------
// 공통 묶음
// ---------------------------------------------------------------------------

const GROUPS = {
  basic: { key: 'basic', label: '기본 정보' },
  class: { key: 'class', label: '분류' },
  location: { key: 'location', label: '위치' },
  /** 노선 상세 [OSM] 탭에서 그린다(2026-11-30 — 위치에서 분리) */
  osm: { key: 'osm', label: 'OSM 대응' },
  dates: { key: 'dates', label: '날짜' },
  relations: { key: 'relations', label: '관계' },
  detail: { key: 'detail', label: '상세' },
  names: { key: 'names', label: '이름·별칭·외부 코드' },
  provenance: { key: 'provenance', label: '출처·검수' },
  memo: { key: 'memo', label: '메모' },
} as const satisfies Record<string, GroupMeta>;

type G = keyof typeof GROUPS;
const f = (label: string, widget: Widget, group: G, extra: Partial<FieldMeta> = {}): FieldMeta => ({
  label,
  widget,
  group,
  ...extra,
});

const W = {
  text: { kind: 'text' },
  textarea: { kind: 'textarea' },
  md: { kind: 'markdown' },
  int: { kind: 'number', integer: true },
  num: { kind: 'number' },
  bool: { kind: 'boolean' },
  fuzzy: { kind: 'fuzzy' },
  date: { kind: 'date' },
  point: { kind: 'point' },
  color: { kind: 'color' },
  url: { kind: 'url' },
  region: { kind: 'region' },
  regions: { kind: 'regions' },
  json: { kind: 'json' },
  strings: { kind: 'string_list' },
} as const satisfies Record<string, Widget>;
const code = (domain: CodeDomain): Widget => ({ kind: 'code', domain });
const ref = (target: EntityType): Widget => ({ kind: 'ref', target });
const refs = (target: EntityType): Widget => ({ kind: 'refs', target });
const editor = (name: string): Widget => ({ kind: 'editor', editor: name });

const idField = (help?: string) => ({
  id: f('ID', { kind: 'id' }, 'basic', { createOnly: true, ...(help ? { help } : {}) }),
});

const nameFields = (hanja: boolean) => ({
  name_ko: f('이름', W.text, 'basic', {
    help: '역 그룹·정거장은 접미사(역·신호장·신호소·조차장) 없이 — 화면 표시 이름은 정거장 등급에서 붙는다(모량 → 모량신호장)',
  }),
  name_en: f('영문 이름', W.text, 'basic', { help: '기관 공개 영문명만(추정 로마자 금지)' }),
  ...(hanja ? { name_hanja: f('한자', W.text, 'basic') } : {}),
  name_full: f('정식 명칭', W.text, 'basic'),
});

const commonLinks = {
  sources: f('출처', { kind: 'sources' }, 'provenance', {
    help: '레코드 전체 출처 1개 이상 + 필요하면 필드 단위 출처',
  }),
  names: f('별칭·옛 이름', { kind: 'names' }, 'names'),
  external_refs: f('외부 코드', { kind: 'external_refs' }, 'names'),
};

const recFields = {
  checked_at: f('확인일', W.date, 'provenance', { help: '출처와 마지막으로 대조한 날' }),
  provenance_note: f('출처 메모(공개)', W.textarea, 'provenance'),
  review_status: f('검수 상태', code('reviewStatus'), 'provenance'),
  editor_note: f('내부 메모(비공개)', W.md, 'memo'),
  extra: f('부가 정보(JSON)', W.json, 'memo'),
  ...commonLinks,
};

const groups = (...keys: G[]): GroupMeta[] => keys.map((k) => GROUPS[k]);
const STD_GROUPS = groups('basic', 'class', 'location', 'dates', 'relations', 'detail', 'names', 'provenance', 'memo');

// ---------------------------------------------------------------------------
// 개체별
// ---------------------------------------------------------------------------

export const entityUiMeta: Readonly<Record<EntityType, EntityUiMeta>> = {
  source: {
    label: '출처',
    titleField: 'title',
    listColumns: ['id', 'title', 'group_id', 'publisher', 'type', 'license_class', 'checked_at'],
    groups: STD_GROUPS,
    fields: {
      ...idField('src-<슬러그>'),
      group_id: f('출처 계열(상위)', ref('source_group'), 'basic', {
        help: '발행 기관·매체 묶음 — 등급·기본 라이선스를 가진다',
      }),
      title: f('제목', W.text, 'basic'),
      publisher: f('발행처(당시 이름·부서·언론사)', W.text, 'basic'),
      type: f('자료 종류', code('sourceType'), 'class'),
      region_code: f('시·도', W.region, 'class', { help: '지방자치단체 계열이면 필수(V-S17)' }),
      url: f('URL', W.url, 'basic'),
      license: f('라이선스(원문)', W.text, 'class'),
      license_class: f('라이선스 구분', code('licenseClass'), 'class', { help: '원문 공개 다운로드 판정(Q75)' }),
      attribution: f('출처 표시 문구', W.textarea, 'detail'),
      published: f('발행일', W.fuzzy, 'dates'),
      published_raw: f('발행일 원문', W.text, 'dates'),
      data_as_of: f('데이터 기준일(원문)', W.text, 'dates'),
      retrieved_at: f('수집일', W.date, 'dates'),
      refresh: f('갱신 주기', code('sourceRefresh'), 'detail'),
      notice_number: f('고시·공고 번호', W.text, 'basic'),
      dataset_key: f('데이터셋 키(호환)', W.text, 'detail'),
      download: f('자동 다운로드 정보', W.json, 'detail'),
      note: f('메모', W.textarea, 'memo'),
      documents: f('원문 문서', editor('source_documents'), 'relations'),
      ...recFields,
    },
  },
  source_group: {
    label: '출처 계열',
    titleField: 'name_ko',
    listColumns: ['id', 'name_ko', 'kind', 'tier', 'issuer', 'ord'],
    groups: STD_GROUPS,
    fields: {
      ...idField('sg-<슬러그>'),
      name_ko: f('이름', W.text, 'basic'),
      issuer: f('발행 기관(정식 이름)', W.text, 'basic', {
        help: '언론 기사·위키 같은 묶음이면 비움. 옛 이름은 하위 출처 발행처에',
      }),
      kind: f('종류', code('sourceGroupKind'), 'class'),
      tier: f('등급', code('sourceTier'), 'class', { help: '출처 우선순위(C-1)' }),
      operator_id: f('운영기관', ref('operator'), 'relations'),
      homepage: f('누리집', W.url, 'basic'),
      default_license: f('기본 라이선스(원문)', W.text, 'detail'),
      default_license_class: f('기본 라이선스 구분', code('licenseClass'), 'detail'),
      default_attribution: f('기본 출처 표시 문구', W.textarea, 'detail'),
      description: f('설명', W.textarea, 'detail'),
      ord: f('정렬 순서', W.int, 'detail'),
      ...recFields,
    },
  },
  operator: {
    label: '운영기관',
    titleField: 'name_ko',
    listColumns: ['id', 'name_ko', 'short_ko', 'kind', 'status'],
    groups: STD_GROUPS,
    fields: {
      ...idField('op-<슬러그>'),
      ...nameFields(false),
      short_ko: f('약칭', W.text, 'basic'),
      kind: f('종류', code('operatorKind'), 'class'),
      status: f('상태', code('operatorStatus'), 'class'),
      merged_into_id: f('통합된 기관', ref('operator'), 'relations'),
      founded: f('설립', W.fuzzy, 'dates'),
      ended: f('종료', W.fuzzy, 'dates'),
      homepage: f('누리집', W.url, 'detail'),
      // 0075: 열차번호 키의 메모·관계 — 전용 편집기(관리 앱 TrainNotesEditor, 열차 탭 상세에서도 그 열차번호만)
      train_notes: f('열차 메모', editor('train_notes'), 'detail', {
        help: '열차는 운영기관 + 열차번호 키(ST-14). 출처 필수. 열차 탭 상세에서 그 열차번호만 고칠 수도 있다',
      }),
      train_relations: f('열차 관계', editor('train_relations'), 'detail', {
        help: '중련·분할·병결 — 출처로 확인된 것만(ST-9)',
      }),
      ...recFields,
    },
  },
  station: {
    label: '역 그룹',
    titleField: 'name_ko',
    listColumns: ['id', 'name_ko', 'kind', 'region_code', 'review_status', 'updated_at'],
    groups: STD_GROUPS,
    fields: {
      ...idField('stn-<영문 슬러그>'),
      ...nameFields(true),
      kind: f('역 종류', code('stationKind'), 'class'),
      region_code: f('시·도', W.region, 'location'),
      region_basis: f('시·도 근거', code('regionBasis'), 'location'),
      rep_line_station_id: f('대표 정거장', ref('line_station'), 'location', {
        help: '역 그룹 대표점(목록·멀리서 보는 지도·권역)으로 쓸 정거장. 비우면 규칙(운영·여객·자기 좌표 정거장 먼저). 좌표·주소는 정거장에 있다',
      }),
      grade: f('역등급(KRIC 철도역 정보 원문)', W.text, 'detail', { help: '코레일 정거장 등급과 다른 체계(0~3)' }),
      history_text: f('역연혁(원문)', W.textarea, 'detail'),
      intro_text: f('역소개(원문)', W.textarea, 'detail'),
      merge_into_id: f('개통 때 병합할 역', ref('station'), 'relations', { help: '공사 중 분리 정거장(Q73)' }),
      own_status: f('단독 상태', code('status'), 'dates', { help: '정거장이 없는 역에서만' }),
      own_opened: f('단독 개통일', W.fuzzy, 'dates'),
      own_closed: f('단독 폐지일', W.fuzzy, 'dates'),
      ...recFields,
    },
  },
  line_station: {
    label: '정거장',
    titleField: 'id',
    listColumns: ['id', 'line_id', 'station_id', 'seq', 'station_code', 'status'],
    groups: groups('basic', 'class', 'location', 'dates', 'names', 'provenance', 'memo'),
    fields: {
      ...idField('ls-<노선>--<역>'),
      line_id: f('철도 노선', ref('line'), 'basic', { createOnly: true }),
      station_id: f('역 그룹', ref('station'), 'basic'),
      seq: f('순서', W.int, 'basic'),
      branch: f('지선', W.text, 'basic'),
      branch_from_id: f('갈라지는 정거장', ref('line_station'), 'basic', {
        help: '지선이 갈라져 나오는 정거장(같은 노선, 지선 행 하나에만 — 정거장 앞뒤 계산)',
      }),
      km: f('영업거리(km)', W.num, 'basic'),
      station_code: f('역번호', W.text, 'basic'),
      order_confirmed: f('순서 확정', W.bool, 'basic'),
      gap_confirmed_prev_id: f('앞 역 거리 확인', ref('line_station'), 'basic', {
        help: '앞 역과의 거리가 V-S04 상한을 넘지만 맞다고 확인한 앞 정거장. 품질 화면 [거리 맞음]으로 채운다',
      }),
      name_ko: f('노선별 이름', W.text, 'basic', { help: '역 대표 이름과 다를 때만' }),
      name_en: f('노선별 영문 이름', W.text, 'basic'),
      operator_id: f('운영기관', ref('operator'), 'class', {
        help: '비우면 노선 운영기관(노선 운영기관이 둘 이상이면 적어야 함)',
      }),
      korail_class: f('정거장 등급(코레일)', code('korailStationClass'), 'class', {
        help: '한국철도공사 직제상 지위 — 운영기관이 한국철도공사인 정거장만',
      }),
      korail_mgmt_grade: f('관리역 등급(급)', W.int, 'class', { help: '관리역일 때 1~3급' }),
      managed_by_id: f('관리역(소속)', ref('line_station'), 'class', { help: '이 정거장을 관할하는 관리역(정거장)' }),
      status: f('상태', code('status'), 'class'),
      opened: f('개통일', W.fuzzy, 'dates'),
      closed: f('폐지일', W.fuzzy, 'dates'),
      address_road: f('도로명주소', W.text, 'location', {
        help: '이 노선 역사 건물 주소. 예: 서울특별시 용산구 한강대로 405 — [주소 변환]으로 지번주소·좌표를 찾는다',
      }),
      address_jibun: f('지번주소', W.text, 'location', { help: '예: 서울특별시 용산구 동자동 43-205' }),
      geom: f('좌표', W.point, 'location', { help: '이 노선 건물·승강장의 좌표(출처 field geom)' }),
      coord_source: f('좌표 출처', code('coordSource'), 'location'),
      coord_basis: f('근사 좌표 근거', code('coordBasis'), 'location', { help: '정거장 자체 위치가 아닌 대표점일 때' }),
      coord_query: f('근사 위치 질의', W.text, 'location', { help: '고시 지번·법정동 — 지오코더 입력' }),
      coord_same_as_id: f('좌표를 빌려 올 정거장', ref('line_station'), 'location', {
        help: '같은 시설을 쓰는 같은 역 그룹의 정거장(그 정거장의 좌표·주소를 씀 — 자기 좌표는 비움)',
      }),
      coord_note: f('좌표 메모', W.textarea, 'location'),
      osm_map: f('OSM 대응', editor('stop_osm_map'), 'location', {
        help: 'OSM 역·승강장·정차 위치 객체(n123·w45·r6). 노선 relation 정차 구성원·철도 노선 선로 위 정차 위치·이름이 같고 반경(정확 좌표 500m·근사 3000m) 안이면 자동, 틀린 자동 대응은 제외에. 표시·검증만(ODbL)',
      }),
      note: f('메모', W.textarea, 'memo'),
      ...commonLinks,
    },
  },
  line: {
    label: '철도 노선',
    titleField: 'name_ko',
    listColumns: ['id', 'name_ko', 'rail_class', 'category', 'status', 'is_wide_area', 'review_status'],
    groups: groups('basic', 'class', 'location', 'osm', 'dates', 'relations', 'detail', 'names', 'provenance', 'memo'),
    fields: {
      ...idField('line-<슬러그>'),
      ...nameFields(true),
      category: f('범주', code('lineCategory'), 'class'),
      rail_class: f('법적 분류', code('railClass'), 'class'),
      is_wide_area: f('광역철도 지정', W.bool, 'class'),
      wide_area_note: f('광역철도 지정 메모', W.text, 'class'),
      passenger_service: f('여객 취급', W.bool, 'class'),
      line_role: f('시설 선로', code('lineRole'), 'class'),
      status: f('상태', code('status'), 'class', {
        help: '착공 이후(공사 중·운영·휴업·폐선)만 적는다. 착공 전 노선은 비우면 계획 단계로 계산(LG-2)',
      }),
      alternative_name: f('안 이름', W.text, 'basic', {
        help: '계획의 여러 안 중 하나일 때만(예: A안·예타 대안 2). 보통은 비움(LG-6)',
      }),
      owner: f('시설 소유', W.text, 'detail'),
      start_station_id: f('기점 역', ref('station'), 'relations'),
      end_station_id: f('종점 역', ref('station'), 'relations'),
      length_km: f('연장(km)', W.num, 'detail'),
      opened: f('최초 개통', W.fuzzy, 'dates'),
      closed: f('폐지', W.fuzzy, 'dates'),
      track: f('선로 수', code('track'), 'detail'),
      electrification: f('전철화', W.text, 'detail'),
      gauge_mm: f('궤간(mm)', W.int, 'detail'),
      design_speed_kmh: f('설계속도(km/h)', W.int, 'detail'),
      color: f('노선색', W.color, 'detail', { help: '공식 노선색만(출처 field=color)' }),
      description: f('설명', W.md, 'detail'),
      parent_line_id: f('합칠 노선', ref('line'), 'relations', { help: '기존 공사 구간 노선(Q22)' }),
      branch_of_id: f('본선(수동)', ref('line'), 'relations', {
        help: '고시 노선번호로 본선을 정할 수 없는 지선만(본선 번호 삭제 등, Q153). 노선번호 본선이 있으면 그것이 우선',
      }),
      regions: f('지나는 시·도', W.regions, 'location'),
      operators: f('운영기관', editor('line_operators'), 'relations'),
      osm_map: f('OSM 선형 대응', editor('line_osm_map'), 'osm', {
        help: 'relation id · 선로 이름 · 선로 id(relation 없이 way 몇 개로 된 노선은 [OSM 수집] → 선로 묶음에서) · 제외 선로 · 범위 상자 · 공사 중 포함. OSM 좌표는 표시만(ODbL)',
      }),
      geometries: f('자체 선형', editor('line_geometries'), 'location', {
        help: '개략(경유역)·도면 추출·공식 좌표. OSM 선형이 없거나 덜 정확할 때(LG)',
      }),
      geometry_source: f('선형 출처 지정', code('lineGeometrySource'), 'location', {
        help: '비우면 기본 우선순위(OSM 완공 > OSM 공사 > 공식 좌표 > 도면 추출 > OSM 계획 선로 > 개략). 예: 도면 추출이 OSM 공사 선로보다 정확할 때(LG-9)',
      }),
      geometry_source_note: f('선형 출처 지정 근거', W.text, 'location'),
      ...recFields,
    },
  },
  train_class: {
    label: '열차 등급',
    titleField: 'name_ko',
    listColumns: ['id', 'name_ko', 'tier', 'status'],
    groups: STD_GROUPS,
    fields: {
      ...idField('tc-<슬러그>'),
      ...nameFields(true),
      tier: f('등급 수준', code('trainClassTier'), 'class'),
      status: f('상태', code('trainClassStatus'), 'class'),
      successor_id: f('승계 등급', ref('train_class'), 'relations'),
      max_speed_kmh: f('최고속도(km/h)', W.int, 'detail'),
      started: f('도입', W.fuzzy, 'dates'),
      ended: f('폐지', W.fuzzy, 'dates'),
      description: f('설명', W.md, 'detail'),
      ...recFields,
    },
  },
  service: {
    label: '운행 노선',
    titleField: 'name_ko',
    listColumns: ['id', 'name_ko', 'kind', 'status', 'train_class_id'],
    groups: STD_GROUPS,
    fields: {
      ...idField('svc-<슬러그>'),
      ...nameFields(true),
      kind: f('종류', code('serviceKind'), 'class'),
      train_class_id: f('열차 등급', ref('train_class'), 'class'),
      status: f('상태', code('status'), 'class'),
      color: f('안내색', W.color, 'detail'),
      opened: f('운행 개시', W.fuzzy, 'dates', {
        help: '지금 이름·형태로 다니기 시작한 날(직결 운행 개시 등)',
      }),
      first_opened: f('최초 구간 개통', W.fuzzy, 'dates', {
        help: '이 운행 노선에 속하는 구간 가운데 가장 먼저 열차가 다닌 날. 운행 개시와 같으면 비운다',
      }),
      closed: f('운행 종료', W.fuzzy, 'dates'),
      successor_id: f('후속 운행 노선', ref('service'), 'relations'),
      description: f('설명', W.md, 'detail'),
      lines: f('지나는 철도 노선(순서)', { kind: 'refs', target: 'line' }, 'relations'),
      stop_patterns: f('정차 패턴', editor('stop_patterns'), 'relations'),
      up_line_station_id: f('상행 방면 정거장', ref('line_station'), 'relations', {
        help: '이 운행 노선의 "상행"이 향하는 끝(1호선 = 연천). 비면 자료의 방향(ST-26)',
      }),
      source_routes: f('자료 대응표', W.json, 'relations', {
        help: '[{dataset_key, source_code, label, note}] — 자료의 노선코드·시트 → 이 운행 노선(ST-15)',
      }),
      route_labels: f('운행구간 이름', W.json, 'relations', {
        help: '[{direction, origin_station_id, dest_station_id, run_type, path_key, name_ko}] — 계산 운행구간에 붙는 이름(ST-16)',
      }),
      ...recFields,
    },
  },
  plan_program: {
    label: '상위 계획',
    titleField: 'name_ko',
    listColumns: ['id', 'short', 'name_ko', 'kind', 'round', 'status'],
    groups: STD_GROUPS,
    fields: {
      ...idField('pp-<종류>-<차수>'),
      ...nameFields(false),
      kind: f('종류', code('planProgramKind'), 'class'),
      short: f('짧은 라벨', W.text, 'basic'),
      round: f('차수', W.int, 'basic'),
      region_code: f('시·도', W.region, 'location'),
      period_from: f('기간 시작(연)', W.int, 'dates'),
      period_to: f('기간 끝(연)', W.int, 'dates'),
      issuer: f('수립·고시 주체', W.text, 'detail'),
      legal_basis: f('근거 법령', W.text, 'detail'),
      status: f('상태', code('planProgramStatus'), 'class'),
      parent_id: f('상위 계획', ref('plan_program'), 'relations'),
      summary: f('요지', W.textarea, 'detail'),
      document_note: f('원문 확보 상태', W.textarea, 'detail'),
      ord: f('표시 순서', W.int, 'basic'),
      notices: f('고시 이력', editor('plan_program_notices'), 'relations'),
      points: f('철도 부문 요지', W.strings, 'detail'),
      figures: f('규모', editor('plan_program_figures'), 'detail'),
      directions: f('추진방향', editor('plan_program_directions'), 'relations', {
        help: '원문 번호·이름(국가철도망 "7대 추진방향" 등). 과제 이름 = 과제별 사업계획의 절 제목이 다를 때',
      }),
      ...recFields,
    },
  },
  plan: {
    label: '계획 사업',
    titleField: 'name_ko',
    listColumns: ['id', 'name_ko', 'scope', 'review_status', 'updated_at'],
    groups: STD_GROUPS,
    fields: {
      ...idField('plan-<노선>-<구간>'),
      ...nameFields(false),
      scope: f('범위', code('planScope'), 'class'),
      opened: f('실제 개통', W.fuzzy, 'dates'),
      operator_text: f('운영 예정 기관', W.text, 'detail'),
      description: f('설명', W.md, 'detail'),
      is_national: f('전국 사업', W.bool, 'class'),
      stage_override: f('현재 단계 수동 지정', code('planStageRecorded'), 'class', {
        help: '예외용 — 평소에는 단계 이력에서 계산',
      }),
      color: f('공식 노선색', W.color, 'detail', { help: '공식 색이 있을 때만(출처 field=color)' }),
      delivery: f('추진 방식', code('planDelivery'), 'class', {
        help: '재정 철도·도시철도·민간투자·혼합 — 진행 띠의 단계와 이름이 달라진다(0013)',
      }),
      stage_events: f('단계 이력', editor('plan_stages'), 'dates'),
      milestones: f('기대 일정', editor('plan_milestones'), 'dates', { help: '공식·보도 근거만(Q94)' }),
      metrics: f('사업 수치', editor('plan_metrics'), 'detail', {
        help: '총사업비(억 원)·공정률(%)·사업기간(연) — 기준 시점과 출처, 다시 모으면 줄을 더한다(0013)',
      }),
      lines: f('노선과 역할', editor('plan_lines'), 'relations'),
      regions: f('시·도', W.regions, 'location'),
      relations: f('관련 계획', editor('plan_relations'), 'relations'),
      watch_keywords: f('관보 감시 키워드', W.strings, 'detail'),
      ...recFields,
    },
  },
  event: {
    label: '연표 이벤트',
    titleField: 'title',
    listColumns: ['id', 'date', 'type', 'title', 'origin'],
    groups: STD_GROUPS,
    fields: {
      ...idField('evt-<유형>-<대상>-<날짜>'),
      type: f('유형', code('eventType'), 'class'),
      date: f('날짜', W.fuzzy, 'dates'),
      title: f('제목', W.text, 'basic'),
      note: f('메모(공개)', W.textarea, 'detail'),
      origin: f('기원', code('eventOrigin'), 'class'),
      targets: f('대상 개체', editor('event_targets'), 'relations'),
      area_codes: f('권역', { kind: 'areas' }, 'location'),
      ...recFields,
    },
  },
  train_number_range: {
    label: '열차번호대',
    titleField: 'id',
    listColumns: ['id', 'operator_id', 'code_prefix', 'range_from', 'range_to', 'group'],
    groups: STD_GROUPS,
    fields: {
      ...idField('tnr-<슬러그>'),
      operator_id: f('운영기관', ref('operator'), 'basic'),
      code_prefix: f('약호', W.text, 'basic'),
      range_from: f('번호 시작', W.int, 'basic'),
      range_to: f('번호 끝', W.int, 'basic'),
      group: f('묶음', code('tnrGroup'), 'class'),
      train_class_id: f('열차 등급', ref('train_class'), 'class'),
      route_text: f('운행 구간(원문)', W.text, 'detail'),
      parity_rule: f('홀짝 규칙', code('parityRule'), 'detail'),
      valid_from: f('적용 시작', W.fuzzy, 'dates'),
      valid_to: f('적용 끝', W.fuzzy, 'dates'),
      note: f('메모', W.textarea, 'memo'),
      service_ids: f('운행 노선', refs('service'), 'relations'),
      line_ids: f('철도 노선', refs('line'), 'relations'),
      ...recFields,
    },
  },
  rolling_stock_range: {
    label: '차량번호대',
    titleField: 'series',
    listColumns: ['id', 'operator_id', 'series', 'number_from', 'number_to', 'group', 'model', 'status'],
    groups: STD_GROUPS,
    fields: {
      ...idField('rsn-<슬러그>'),
      operator_id: f('운영기관', ref('operator'), 'basic'),
      series: f('호대(원문)', W.text, 'basic'),
      number_prefix: f('번호 접두', W.text, 'basic'),
      number_from: f('번호 시작', W.int, 'basic'),
      number_to: f('번호 끝', W.int, 'basic'),
      digits: f('자릿수', W.int, 'basic'),
      group: f('묶음', code('rsrGroup'), 'class'),
      model: f('형식(원문)', W.text, 'class'),
      model_id: f('차량 형식', ref('rolling_stock_model'), 'class'),
      train_class_id: f('열차 등급', ref('train_class'), 'class'),
      number_rule: f('번호 규칙', W.textarea, 'detail'),
      status: f('상태', code('rsrStatus'), 'class'),
      introduced: f('도입', W.fuzzy, 'dates'),
      retired: f('퇴역', W.fuzzy, 'dates'),
      owner_note: f('소유 메모', W.textarea, 'detail'),
      formation_label: f('편성 호칭', W.text, 'detail'),
      formation_from: f('첫 편성번호', W.text, 'detail'),
      formation_to: f('끝 편성번호', W.text, 'detail'),
      formation_count: f('편성 수', W.int, 'detail'),
      formation_cars: f('편성당 량수', W.int, 'detail'),
      formation_code_prefix: f('편성 약호', W.text, 'detail'),
      formation_note: f('편성 메모', W.textarea, 'detail'),
      note: f('메모', W.textarea, 'memo'),
      service_ids: f('운행 노선', refs('service'), 'relations'),
      line_ids: f('철도 노선', refs('line'), 'relations'),
      ...recFields,
    },
  },
  rolling_stock_model: {
    label: '차량 형식',
    titleField: 'name_ko',
    listColumns: ['id', 'name_ko', 'operator_id', 'train_class_id', 'status'],
    groups: STD_GROUPS,
    fields: {
      ...idField('rsm-<슬러그>'),
      ...nameFields(false),
      operator_id: f('운영기관', ref('operator'), 'basic'),
      train_class_id: f('주 등급', ref('train_class'), 'class'),
      status: f('상태', code('trainClassStatus'), 'class'),
      introduced: f('도입', W.fuzzy, 'dates'),
      max_speed_kmh: f('최고 속도(km/h)', W.int, 'detail'),
      description: f('설명', W.md, 'detail'),
      ...recFields,
    },
  },
  plan_item: {
    label: '반영 항목',
    titleField: 'section',
    listColumns: ['id', 'program_id', 'class', 'section', 'content'],
    // 목록 화면: 이름 = 문서의 사업명·구간, 상태 자리 = 분류(planItemGroup), 한눈에 보기 = 상위 계획·문서 구분·계보·사업(ListInfo)
    groups: STD_GROUPS,
    fields: {
      ...idField('pi-<상위 계획>-<사업> — 상위 계획 문서의 사업 한 줄'),
      program_id: f('상위 계획', ref('plan_program'), 'basic'),
      edition: f('판(변경 고시)', W.text, 'basic', { help: '비면 최초 고시' }),
      title: f('문서의 사업명', W.text, 'basic', { help: '문서 표기 그대로' }),
      line_name: f('노선명', W.text, 'basic', { help: '원문 노선명 그대로 — 원문이 "-" 이면 비움' }),
      section: f('구간', W.text, 'basic', { help: '문서 표기 그대로' }),
      content: f('사업 내용', W.text, 'basic', { help: '복선전철·단선전철화 등 문서 표기' }),
      class: f('분류', code('planRefClass'), 'class', {
        help: '원문 구분 — 이월 = 원문 "*"(앞 회차 기포함). 추가검토에서 올라온 사업은 신규',
      }),
      category: f('구분(고속·일반·광역)', code('planRefCategory'), 'class'),
      timing: f('소분류', W.text, 'class', { help: '원문 소제목 그대로(예: 3차 "계획중 사업")' }),
      direction_no: f('추진방향 번호', W.int, 'class', { help: '상위 계획의 추진방향 번호. 추가검토는 비움' }),
      length_km: f('연장(km)', W.num, 'detail'),
      cost_100m_krw: f('사업비(억 원)', W.num, 'detail'),
      source_id: f('출처(문서)', ref('source'), 'provenance'),
      locator: f('쪽·위치', W.text, 'provenance'),
      ord: f('문서 순서', W.int, 'basic'),
      note: f('메모', W.textarea, 'detail'),
      plans: f('가리키는 계획 사업', editor('plan_item_plans'), 'relations', {
        help: '하나 이상(L5). 한 줄이 사업 여럿이면 모두(호남고속철도 1·2단계) — 일부만 해당하면 "해당 부분"',
      }),
      predecessors: f('앞 회차 항목(분할·통합)', editor('plan_item_predecessors'), 'relations', {
        help: '다른 사업의 앞 회차 항목만 — 같은 사업의 이월은 자동 계산',
      }),
      ...recFields,
    },
  },
  transfer_center: {
    label: '환승센터',
    titleField: 'name_ko',
    listColumns: ['id', 'name_ko', 'kind', 'status', 'region_code'],
    groups: STD_GROUPS,
    fields: {
      ...idField('xc-<슬러그>'),
      ...nameFields(false),
      kind: f('종류', code('transferCenterKind'), 'class'),
      region_code: f('시·도', W.region, 'location'),
      area_code: f('권역', { kind: 'area' }, 'location'),
      status: f('상태', code('transferCenterStatus'), 'class'),
      status_as_of: f('상태 기준 시점', W.fuzzy, 'dates'),
      status_source_id: f('상태 출처', ref('source'), 'provenance'),
      description: f('설명', W.md, 'detail'),
      plan_refs: f('기본계획 반영 내역', editor('transfer_center_plan_refs'), 'relations'),
      status_events: f('상태 이력', editor('transfer_center_status_events'), 'dates'),
      station_ids: f('연계 역', refs('station'), 'relations'),
      plan_ids: f('연계 계획', refs('plan'), 'relations'),
      ...recFields,
    },
  },
  route_map: {
    label: '노선도',
    titleField: 'title_ko',
    listColumns: ['id', 'title_ko', 'publisher', 'mode', 'as_of'],
    groups: STD_GROUPS,
    fields: {
      ...idField('map-<슬러그>'),
      title_ko: f('제목', W.text, 'basic'),
      title_en: f('영문 제목', W.text, 'basic'),
      publisher: f('발행처', W.text, 'basic'),
      region: f('지역', W.text, 'location'),
      mode: f('게시 방식', code('routeMapMode'), 'class'),
      document_id: f('이미지 문서', { kind: 'document' }, 'detail'),
      url: f('원본 페이지', W.url, 'basic'),
      license: f('라이선스', W.text, 'class'),
      attribution: f('출처 표시 문구', W.textarea, 'detail'),
      as_of: f('기준일', W.text, 'dates'),
      width: f('너비(px)', W.int, 'detail'),
      height: f('높이(px)', W.int, 'detail'),
      ...recFields,
    },
  },
  facility: {
    label: '시설',
    titleField: 'name_ko',
    listColumns: ['id', 'name_ko', 'kind', 'status', 'region_code', 'review_status'],
    groups: STD_GROUPS,
    fields: {
      ...idField('fac-<슬러그>'),
      ...nameFields(false),
      kind: f('시설 종류', code('facilityKind'), 'class'),
      functions: f('기능', { kind: 'codes', domain: 'facilityFunction' }, 'class', {
        help: '차량기지: 주박·검수·경정비·중정비·시설 보수',
      }),
      operator_id: f('운영기관', ref('operator'), 'class'),
      status: f('상태', code('status'), 'class'),
      opened: f('개통', W.fuzzy, 'dates'),
      closed: f('폐지', W.fuzzy, 'dates'),
      region_code: f('시·도', W.region, 'location'),
      address_road: f('도로명주소', W.text, 'location', {
        help: '예: 서울특별시 용산구 한강대로 405 — [주소 변환]으로 지번주소·좌표를 찾는다',
      }),
      address_jibun: f('지번주소', W.text, 'location', { help: '예: 서울특별시 용산구 동자동 43-205' }),
      geom: f('대표 좌표', W.point, 'location'),
      coord_source: f('좌표 출처', code('coordSource'), 'location'),
      coord_basis: f('근사 좌표 근거', code('coordBasis'), 'location', { help: '시설 자체 위치가 아닌 대표점일 때' }),
      coord_query: f('근사 위치 질의', W.text, 'location', { help: '주소·법정동 — 지오코더 입력' }),
      coord_note: f('좌표 메모', W.textarea, 'location'),
      description: f('설명', W.md, 'detail'),
      lines: f('철도 노선(담당 철도 노선·붙은 선로)', editor('facility_lines'), 'relations', {
        help: '담당 노선 = 차량을 맡는 노선, 붙은 선로 = 시설이 이어진 기지선 등',
      }),
      osm_map: f('OSM 시설 선로', editor('facility_osm_map'), 'location', {
        help: 'OSM way 이름·id(예: 울산기지선) + OSM 시설 객체(w123 — 철도 부지·조차장). 좌표가 있으면 둘레 반경(m) 안 기지 선로와 좌표를 품은 철도 부지는 자동. 지도 표시만',
      }),
      ...recFields,
    },
  },
  glossary_term: {
    label: '용어',
    titleField: 'term_ko',
    listColumns: ['id', 'term_ko', 'section', 'ord'],
    groups: STD_GROUPS,
    fields: {
      ...idField('term-<슬러그>'),
      term_ko: f('용어', W.text, 'basic'),
      term_en: f('영문', W.text, 'basic'),
      section: f('절', W.text, 'class'),
      definition: f('정의', W.md, 'detail'),
      basis: f('근거·출처', W.md, 'detail'),
      example: f('예', W.md, 'detail'),
      caution: f('주의', W.md, 'detail'),
      ord: f('순서', W.int, 'basic'),
      ...recFields,
    },
  },
};
