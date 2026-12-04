/**
 * MapLibre 공용 스타일·레이어(M5) — 관리 앱·공개 사이트가 같은 규칙으로 그리도록 순수 객체만 둔다.
 * maplibre-gl 에 의존하지 않는다(레이어 명세는 일반 객체, 앱에서 maplibre 형식으로 넘긴다).
 *
 * 규칙(docs/spec/03-data-model.md 6-1절, docs/spec/06-public-web.md FR-WEB-023·024, decisions 2026-11-20):
 * - 선 모양 = 단계: 착공 이상 실선 / 기본계획~실시설계 굵은 점선 / 그 전 가는 점선(API 의 line_style)
 * - 색 = API 의 color(연장이면 기존 노선색, 공식색) → NULL 이면 단계 대표색(화면이 선택)
 * - 선형 품질 schematic 은 "개략" — 가는 점선 + 범례 표시
 */

/**
 * 계획 단계 대표색(색 NULL 일 때) = 디자인 토큰 단계 묶음 색(라이트)의 hex(docs/design/tokens.md 3절).
 * 묶음: 구상·계획 반영(회청) / 타당성 조사(보라) / 기본계획~실시설계(파랑) / 공사·시운전(주황) / 개통(초록) / 중단(회색).
 * 색은 선 모양(LINE_STYLES)·라벨과 함께 쓴다 — 색만으로 단계를 전달하지 않는다.
 * 값은 packages/ui 의 tokens.ts 와 교차 시험으로 맞춘다(packages/ui/test/tokens.test.ts).
 */
import { basemapSource, defaultBasemap, resolveBasemap, type BasemapId, type BasemapKeys } from './basemap';

export * from './basemap';

export const STAGE_COLORS: Readonly<Record<string, string>> = {
  review_listed: '#A7AFBA',
  concept: '#7A8798',
  plan_listed: '#7A8798',
  private_proposal: '#7A8798',
  prefeasibility: '#8059BB',
  feasibility: '#8059BB',
  pfi_test: '#8059BB',
  strategic_eia: '#8059BB',
  basic_plan: '#1F68BC',
  third_party_notice: '#1F68BC',
  negotiator: '#1F68BC',
  concession: '#1F68BC',
  basic_design: '#1F68BC',
  eia: '#1F68BC',
  detail_design: '#1F68BC',
  implementation_approved: '#1F68BC',
  construction: '#D0750A',
  trial_run: '#D0750A',
  opened: '#1C8742',
  abandoned: '#7C8186',
  dormant: '#7C8186',
};
export const STAGE_FALLBACK_COLOR = '#7A8798';

/** 공식 노선색이 없는 노선(현재 지도) — 검정에 가까운 색(2026-11-28 사용자 요청) */
export const NO_COLOR_LINE = '#222222';
/**
 * 시점 지도에서 개통을 가정해 실선으로 그리는 계획 노선(공사·시운전 이상, 자체 노선색 없음) — 검은색(2026-12-02 사용자 결정).
 * 단계 대표색(주황)은 운영 중인 노선색(3호선 등)과 헷갈려서 현재 노선에 없는 색을 쓴다. 단계 배지 색(STAGE_COLORS)은 그대로.
 */
export const FUTURE_OPEN_LINE = '#000000';
/** 공사 중 노선(현재 지도) — 노선색과 관계없이 진한 회색 점선(2026-11-28 사용자 요청) */
export const CONSTRUCTION_LINE = { color: '#4B5058', dasharray: [2, 1.2], label: '공사 중(진한 회색 점선)' } as const;
/** 공사 중 선: 공사 중 way(is_construction) 또는 노선 상태 공사 중 */
export const isConstructionExpression = (): unknown[] => [
  'any',
  ['==', ['get', 'is_construction'], true],
  ['==', ['get', 'status'], 'under_construction'],
];

/** 폐지 노선(옛 선로, 관리 앱 현재 지도만 — 공개 현재 지도에는 없다) — 연한 회색 짧은 점선(2026-11-28) */
/** 계획 선형(OSM 선형이 없는 노선, 관리 앱 공용 지도): 노선색 긴 점선 — 개략(schematic)은 더 가늘고 흐리게 */
export const PLAN_ONLY_LINE = {
  dasharray: [4, 2],
  label: '계획 선형(OSM 선형 없음, 노선색 긴 점선 · 개략은 가늘게)',
} as const;

export function planOnlyLineLayers(source: string): LayerSpec[] {
  const schematic = ['==', ['get', 'quality'], 'schematic'];
  return [
    {
      id: `${source}-line`,
      type: 'line',
      source,
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: {
        'line-color': ['coalesce', ['get', 'color'], NO_COLOR_LINE],
        'line-width': ['case', schematic, 1.5, 3],
        'line-opacity': ['case', schematic, 0.55, 0.85],
        'line-dasharray': [...PLAN_ONLY_LINE.dasharray],
      },
    },
  ];
}

export const CLOSED_LINE = { color: '#9AA0A6', dasharray: [1, 1.5], label: '폐지(옛 선로, 연한 회색 점선)' } as const;
/** 폐지 선: 노선 상태 폐지·폐선 */
export const isClosedExpression = (): unknown[] => ['in', ['get', 'status'], ['literal', ['closed', 'abandoned']]];

/** 진행 띠 순서(재정 철도 — docs/05 FR-ADM-055, 0013: 실시설계 → 환경영향평가 → 실시계획 승인). 방식별 띠는 contracts STAGE_TRACK */
export const STAGE_ORDER = [
  'concept',
  'plan_listed',
  'prefeasibility',
  'feasibility',
  'strategic_eia',
  'basic_plan',
  'basic_design',
  'detail_design',
  'eia',
  'implementation_approved',
  'construction',
  'trial_run',
  'opened',
] as const;

export type LineStyle = 'solid' | 'dashed_bold' | 'dashed_thin';

/** 선 모양(단계) → 선 굵기·점선 */
export const LINE_STYLES: Readonly<Record<LineStyle, { width: number; dasharray: number[] | null; label: string }>> = {
  solid: { width: 4, dasharray: null, label: '시공 이상(실선)' },
  dashed_bold: { width: 4, dasharray: [2, 1.2], label: '기본계획~실시설계(굵은 점선)' },
  dashed_thin: { width: 2, dasharray: [1.5, 1.5], label: '그 전 단계(가는 점선)' },
};

/** 여객 미취급(화물 전용) 노선: 회색 가는 선(Q115 A). 시점 지도에서 사라지면 "폐선"으로 오해하므로 그린다 */
export const FREIGHT_LINE = { color: '#8A9099', width: 1.5, label: '여객 미취급(화물 전용)' } as const;

/** 속성 passenger = false 인 선인가(속성이 없으면 여객선으로 본다) */
export const isFreightExpression = (): unknown[] => ['==', ['get', 'passenger'], false];

/** 역 상태 색(현재 지도) = 토큰 `status-*-mark`(라이트). 범례에는 모양(STATUS_SHAPE)과 라벨을 함께 */
export const STATUS_COLORS: Readonly<Record<string, string>> = {
  operating: '#2A904B',
  suspended: '#DF6C32',
  under_construction: '#CE710C',
  planned: '#3C79D1',
  closed: '#CB4644',
  abandoned: '#82878C',
};

/** 선형 품질 라벨(범례) */
export const GEOMETRY_QUALITY_LABELS: Readonly<Record<string, string>> = {
  osm: 'OSM 선형',
  osm_construction: 'OSM 공사 선형',
  osm_existing: '기존 노선 구간(기존 선로 활용)',
  osm_proposed: 'OSM 계획 선형',
  official: '공식 도면',
  traced: '도면 추출',
  station_sequence: '정거장 순서 연결',
  schematic: '선형 미확정(개략)',
};

export const DISCLAIMER = '개통 예정은 발표 시점 기준이며 바뀔 수 있습니다. 개략 선형은 실제 위치와 다를 수 있습니다.';

export const KOREA_CENTER: [number, number] = [127.0, 37.55];

/** 일반 객체 레이어 명세(maplibre LayerSpecification 과 같은 모양) */
export interface LayerSpec {
  id: string;
  type: 'line' | 'circle' | 'symbol' | 'raster' | 'fill';
  source: string;
  filter?: unknown[];
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
  minzoom?: number;
}

export interface RasterStyle {
  version: 8;
  sources: Record<string, unknown>;
  layers: LayerSpec[];
  glyphs?: string;
}

export interface BasemapOptions extends BasemapKeys {
  /** 배경 id(basemap.ts). 없으면 satellite → VWorld 위성, 아니면 기본 배경(OSM 교통 지도 → 키 없으면 OSM 표준) */
  basemap?: BasemapId | string | null;
  /** VWorld 영상(위성) 배경(위성 비교 화면) */
  satellite?: boolean;
}

/** 래스터 배경 지도 스타일 */
export function basemapStyle(opts: BasemapOptions = {}): RasterStyle {
  const id =
    opts.basemap != null
      ? resolveBasemap(opts.basemap, opts)
      : opts.satellite
        ? resolveBasemap('vworld-satellite', opts)
        : defaultBasemap(opts);
  return {
    version: 8,
    sources: { basemap: basemapSource(id, opts) },
    layers: [{ id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-saturation': -0.4 } }],
  };
}

/** 단계 대표색 match 식(색이 NULL 일 때) */
export function stageColorExpression(stageProp = 'stage'): unknown[] {
  const pairs: unknown[] = [];
  for (const [k, v] of Object.entries(STAGE_COLORS)) pairs.push(k, v);
  return ['match', ['coalesce', ['get', stageProp], ''], ...pairs, STAGE_FALLBACK_COLOR];
}

/** color 속성 → 없으면 단계 대표색 */
export function lineColorExpression(): unknown[] {
  return ['coalesce', ['get', 'color'], stageColorExpression()];
}

/**
 * 기존 노선 구간(quality osm_existing, 0052): 기존 선로를 그대로 쓰는 개량·선로 공용 계획은 기존 노선과 같은 자리라
 * 계획 선을 기존 노선 옆으로 비켜 그린다(px, 줌에 따라). line-offset 은 줌 보간이 맨 바깥이어야 한다
 */
export function existingSectionOffsetExpression(): unknown[] {
  const isExisting = ['==', ['get', 'quality'], 'osm_existing'];
  return ['interpolate', ['linear'], ['zoom'], 6, ['case', isExisting, 2.5, 0], 13, ['case', isExisting, 6, 0]];
}

/** 미래 지도 선 레이어: 선 모양별로 한 층(점선 패턴은 레이어 단위) */
export function futureLineLayers(source: string): LayerSpec[] {
  return (Object.keys(LINE_STYLES) as LineStyle[]).map((style) => {
    const s = LINE_STYLES[style];
    const paint: Record<string, unknown> = {
      'line-color': ['case', isFreightExpression(), FREIGHT_LINE.color, lineColorExpression()],
      'line-width': ['case', isFreightExpression(), FREIGHT_LINE.width, s.width],
      'line-opacity': ['case', ['==', ['get', 'quality'], 'schematic'], 0.75, 1],
      'line-offset': existingSectionOffsetExpression(),
    };
    if (s.dasharray) paint['line-dasharray'] = s.dasharray;
    return {
      id: `future-line-${style}`,
      type: 'line',
      source,
      filter: ['==', ['get', 'line_style'], style],
      layout: { 'line-cap': style === 'solid' ? 'round' : 'butt', 'line-join': 'round' },
      paint,
    };
  });
}

/** 미래 지도 역 레이어(미래 역은 속이 빈 원, 근사 좌표는 흐리게) */
export function futureStationLayers(source: string): LayerSpec[] {
  return [
    {
      id: 'future-station',
      type: 'circle',
      source,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 2.5, 12, 5],
        'circle-color': ['case', ['==', ['get', 'future'], true], '#FFFFFF', '#161B21'],
        'circle-stroke-color': ['case', ['==', ['get', 'future'], true], STATUS_COLORS.under_construction, '#FFFFFF'],
        'circle-stroke-width': 1.5,
        'circle-opacity': ['case', ['==', ['get', 'approximate'], true], 0.6, 1],
      },
    },
  ];
}

/** 현재 노선 레이어(공사 중은 진한 회색 점선, 폐지(옛 선로)는 연한 회색 점선 — 맨 아래) */
export function currentLineLayers(source: string): LayerSpec[] {
  return [
    {
      id: 'current-line-closed',
      type: 'line',
      source,
      filter: isClosedExpression(),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': CLOSED_LINE.color,
        'line-width': 2.5,
        'line-dasharray': [...CLOSED_LINE.dasharray],
        'line-opacity': 0.9,
      },
    },
    {
      id: 'current-line',
      type: 'line',
      source,
      filter: ['all', ['!', isConstructionExpression()], ['!', isClosedExpression()]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['coalesce', ['get', 'color'], NO_COLOR_LINE], 'line-width': 3, 'line-opacity': 0.85 },
    },
    {
      id: 'current-line-construction',
      type: 'line',
      source,
      filter: isConstructionExpression(),
      paint: {
        'line-color': CONSTRUCTION_LINE.color,
        'line-width': 3,
        'line-dasharray': [...CONSTRUCTION_LINE.dasharray],
        'line-opacity': 0.9,
      },
    },
  ];
}

/** 현재 역 레이어(상태 색, 근사 좌표(coord_basis 있음)는 테두리 주황) */
/** 차량기지(0034): 흰 원 + 굵은 테두리(첫 담당 노선색, 없으면 회색) */
export function depotLayers(source: string): LayerSpec[] {
  return [
    {
      id: `${source}-depot`,
      type: 'circle',
      source,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 4, 13, 8],
        'circle-color': '#FFFFFF',
        'circle-stroke-color': ['case', ['!=', ['coalesce', ['get', 'color'], ''], ''], ['get', 'color'], '#6B7480'],
        'circle-stroke-width': 3,
      },
    },
  ];
}

/** 시설 OSM 선로(기지 안 선로·기지선, 0036): 보라 가는 선 */
export function facilityTrackLayers(source: string): LayerSpec[] {
  return [
    {
      id: `${source}-track`,
      type: 'line',
      source,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#7C3AED',
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 14, 2.2],
        'line-opacity': 0.75,
      },
    },
  ];
}

/** 여객역 아닌 역 그룹 점의 테두리(관리 앱 지도, 0046): 운전 취급(신호장·신호소·조차장) 진회색, 화물역 갈색 */
export const STOP_KIND_STROKE: Readonly<Record<'operational' | 'freight', { color: string; label: string }>> = {
  operational: { color: '#1F2937', label: '신호장·신호소·조차장(작은 점, 진한 테두리)' },
  freight: { color: '#8B5A2B', label: '화물역(작은 점, 갈색 테두리)' },
};

export function currentStationLayers(source: string): LayerSpec[] {
  const pairs: unknown[] = [];
  for (const [k, v] of Object.entries(STATUS_COLORS)) pairs.push(k, v);
  // 속성 kind 가 없으면(공개 지도) 여객역 — 모양은 그대로
  const kind = ['coalesce', ['get', 'kind'], 'station'];
  const small = ['!=', kind, 'station'];
  return [
    {
      id: 'current-station',
      type: 'circle',
      source,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, ['case', small, 2.2, 3], 13, ['case', small, 4.5, 6]],
        'circle-color': ['match', ['coalesce', ['get', 'status'], ''], ...pairs, STATUS_COLORS.abandoned],
        'circle-stroke-color': [
          'case',
          ['==', kind, 'operational'],
          STOP_KIND_STROKE.operational.color,
          ['==', kind, 'freight'],
          STOP_KIND_STROKE.freight.color,
          ['!=', ['coalesce', ['get', 'coord_basis'], ''], ''],
          STATUS_COLORS.under_construction,
          '#FFFFFF',
        ],
        'circle-stroke-width': ['case', small, 2, 1.5],
      },
    },
  ];
}

/** 점선 패턴을 SVG stroke-dasharray 로(범례용, 선 굵기 배수) */
export function svgDash(style: LineStyle): string | undefined {
  const s = LINE_STYLES[style];
  return s.dasharray ? s.dasharray.map((n) => n * s.width).join(' ') : undefined;
}

/** 좌표 경계 [[서, 남], [동, 북]] — GeoJSON Feature 들의 좌표를 모두 훑는다(관리 앱·공개 사이트 공용, 품질 검토 C-4). 좌표가 없으면 null */
export function boundsOfFeatures(
  features: readonly { geometry?: unknown }[],
): [[number, number], [number, number]] | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') {
      minX = Math.min(minX, c[0]);
      maxX = Math.max(maxX, c[0]);
      minY = Math.min(minY, c[1]);
      maxY = Math.max(maxY, c[1]);
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  for (const f of features) walk((f.geometry as { coordinates?: unknown } | null | undefined)?.coordinates);
  return Number.isFinite(minX)
    ? [
        [minX, minY],
        [maxX, maxY],
      ]
    : null;
}
