import { createRootRoute, createRoute, createRouter, Link } from '@tanstack/react-router';
import { Shell } from './layout/Shell';
import { Dashboard } from './pages/Dashboard';
import { EntityList } from './pages/EntityList';
import { EntityDetail } from './pages/EntityDetail';
import { Changesets } from './pages/Changesets';
import { ChangesetDetail } from './pages/ChangesetDetail';
import { Trash } from './pages/Trash';
import { Quality } from './pages/Quality';
import { Compare } from './pages/Compare';
import { MapPage } from './pages/MapPage';
import { Bulk } from './pages/Bulk';
import { OsmRuns } from './pages/OsmRuns';
import { External, type ExternalSearch } from './pages/External';
import { SchemaPage, type SchemaSearch } from './pages/SchemaPage';
import { PlanLineage, type PlanLineageSearch } from './pages/PlanLineage';
import { Trains, type TrainsSearch } from './pages/Trains';
import { TrainDetail } from './pages/TrainDetail';

/** 없는 주소 — 틀(Shell) 안에서 안내한다(품질 검토 A-6) */
function NotFound() {
  return (
    <div className="px-4 py-10 text-center text-sm text-fg-muted">
      없는 화면입니다. 주소를 확인하거나 왼쪽 메뉴에서 골라 주세요.{' '}
      <Link to="/" className="underline">
        대시보드로
      </Link>
    </div>
  );
}

function initValues(v: unknown): Record<string, string | number> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, string | number> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>))
    if (typeof x === 'string' || typeof x === 'number') out[k] = x;
  return Object.keys(out).length ? out : undefined;
}

const rootRoute = createRootRoute({ component: Shell, notFoundComponent: NotFound });

const dashboard = createRoute({ getParentRoute: () => rootRoute, path: '/', component: Dashboard });

export interface ListSearch {
  q?: string;
  status?: string;
  review_status?: string;
  offset?: number;
  sort?: string;
  /** 개체별 필터(region·area·line·operator·열 이름 = 값, EntityList 의 LIST_FILTERS) */
  [filter: string]: string | number | undefined;
}
const list = createRoute({
  getParentRoute: () => rootRoute,
  path: '/data/$type',
  validateSearch: (s: Record<string, unknown>): ListSearch => {
    const out: ListSearch = {};
    for (const [k, v] of Object.entries(s)) {
      if (k === 'offset') out.offset = typeof v === 'number' ? v : undefined;
      else if (typeof v === 'string' && v !== '') out[k] = v;
      else if (typeof v === 'boolean') out[k] = String(v);
    }
    return out;
  },
  component: EntityList,
});
const detail = createRoute({
  getParentRoute: () => rootRoute,
  path: '/data/$type/$id',
  validateSearch: (
    s: Record<string, unknown>,
  ): { tab?: string; preset?: string; init?: Record<string, string | number> } => ({
    tab: typeof s.tab === 'string' ? s.tab : undefined,
    // 새로 만들기 단축 입력(packages/contracts presets.ts)
    preset: typeof s.preset === 'string' ? s.preset : undefined,
    // 새로 만들기 미리 채움(글자·숫자 필드만 — 상위 계획 [반영 항목] "줄 추가")
    init: initValues(s.init),
  }),
  component: EntityDetail,
});
const changesets = createRoute({
  getParentRoute: () => rootRoute,
  path: '/changesets',
  validateSearch: (s: Record<string, unknown>): { status?: string } => ({
    status: typeof s.status === 'string' ? s.status : undefined,
  }),
  component: Changesets,
});
const changeset = createRoute({ getParentRoute: () => rootRoute, path: '/changesets/$id', component: ChangesetDetail });
const trash = createRoute({ getParentRoute: () => rootRoute, path: '/trash', component: Trash });

const quality = createRoute({
  getParentRoute: () => rootRoute,
  path: '/quality',
  validateSearch: (s: Record<string, unknown>): { rule?: string; offset?: number } => ({
    rule: typeof s.rule === 'string' ? s.rule : undefined,
    offset: typeof s.offset === 'number' ? s.offset : undefined,
  }),
  component: Quality,
});

const compare = createRoute({
  getParentRoute: () => rootRoute,
  path: '/compare',
  validateSearch: (s: Record<string, unknown>): { kind?: string; q?: string; offset?: number } => ({
    kind: typeof s.kind === 'string' ? s.kind : undefined,
    q: typeof s.q === 'string' ? s.q : undefined,
    offset: typeof s.offset === 'number' ? s.offset : undefined,
  }),
  component: Compare,
});

interface MapSearch {
  tab?: 'edit' | 'future' | 'satellite';
  /** 지도 편집: 고른 역 */
  station?: string;
  /** 미래 노선 편집(?tool=geometry): 고른 계획 */
  plan?: string;
  /** 미래 노선 편집: 편집할 노선(없으면 계획의 첫 대표 노선) · 노선 편집·OSM 매핑 점검: 고른 노선 */
  line?: string;
  /** 미래 지도: 연도 또는 'future'(목표 미정 포함 끝 칸) */
  at?: string;
  stage_min?: string;
  undated?: boolean;
}
const map = createRoute({
  getParentRoute: () => rootRoute,
  path: '/map',
  validateSearch: (s: Record<string, unknown>): MapSearch => ({
    tab: s.tab === 'future' || s.tab === 'satellite' || s.tab === 'edit' ? s.tab : undefined,
    station: typeof s.station === 'string' ? s.station : undefined,
    plan: typeof s.plan === 'string' ? s.plan : undefined,
    line: typeof s.line === 'string' ? s.line : undefined,
    at: typeof s.at === 'string' || typeof s.at === 'number' ? String(s.at) : undefined,
    stage_min: typeof s.stage_min === 'string' ? s.stage_min : undefined,
    undated: typeof s.undated === 'boolean' ? s.undated : undefined,
  }),
  component: MapPage,
});

import { Jobs } from './pages/Jobs';
import { Settings } from './pages/Settings';

const jobs = createRoute({ getParentRoute: () => rootRoute, path: '/jobs', component: Jobs });
/**
 * [OSM 수집] 화면: view = runs(실행·바뀐 점, 기본) · objects(OSM 객체 둘러보기 — cat·ref·q·kind·match·offset)
 * · mapping(OSM 매핑 점검 — line, 2026-11-30 지도 메뉴에서 옮김)
 */
export interface OsmSearch {
  view?: 'objects' | 'mapping';
  /** OSM 매핑 점검: 고른 노선 */
  line?: string;
  /** feature = 역·시설(2026-11-30 하나로 묶음 — 옛 주소 cat=station·facility 는 feature 로) */
  cat?: 'feature' | 'line' | 'way' | 'proposed';
  ref?: string;
  q?: string;
  kind?: string;
  match?: 'matched' | 'unmatched';
  /** 노선만: OSM 구성 선로 상태 */
  state?: 'operating' | 'construction' | 'proposed' | 'disused';
  offset?: number;
  /** 목록: OSM 객체(기본) 또는 우리 데이터(2026-12-01 — 우리 개체를 OSM 연결 상태로 거른다) */
  side?: 'ours';
}
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const osmRuns = createRoute({
  getParentRoute: () => rootRoute,
  path: '/osm',
  validateSearch: (s: Record<string, unknown>): OsmSearch => ({
    view: s.view === 'objects' || s.view === 'mapping' ? s.view : undefined,
    line: str(s.line),
    cat:
      s.cat === 'station' || s.cat === 'facility' || s.cat === 'feature'
        ? 'feature'
        : s.cat === 'line' || s.cat === 'way' || s.cat === 'proposed'
          ? s.cat
          : undefined,
    ref: str(s.ref),
    q: str(s.q),
    kind: str(s.kind),
    match: s.match === 'matched' || s.match === 'unmatched' ? s.match : undefined,
    state:
      s.state === 'operating' || s.state === 'construction' || s.state === 'proposed' || s.state === 'disused'
        ? s.state
        : undefined,
    offset: typeof s.offset === 'number' && s.offset > 0 ? s.offset : undefined,
    side: s.side === 'ours' ? 'ours' : undefined,
  }),
  component: OsmRuns,
});
/** 계획 계보(0009 PL) */
const planLineage = createRoute({
  getParentRoute: () => rootRoute,
  path: '/plan-lineage',
  validateSearch: (s: Record<string, unknown>): PlanLineageSearch => ({
    kind: typeof s.kind === 'string' && s.kind ? s.kind : undefined,
    q: typeof s.q === 'string' && s.q ? s.q : undefined,
    all: s.all === true || s.all === 'true' ? true : undefined,
    view: s.view === 'whole' ? 'whole' : undefined,
  }),
  component: PlanLineage,
});
const settings = createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: Settings });
const bulk = createRoute({
  getParentRoute: () => rootRoute,
  path: '/bulk',
  // 대상 미리 고르기(상위 계획 [반영 항목] → plan_refs)
  validateSearch: (s: Record<string, unknown>): { target?: string } => ({
    target: typeof s.target === 'string' ? s.target : undefined,
  }),
  component: Bulk,
});

const external = createRoute({
  getParentRoute: () => rootRoute,
  path: '/external',
  validateSearch: (s: Record<string, unknown>): ExternalSearch => ({
    endpoint: typeof s.endpoint === 'string' ? s.endpoint : undefined,
    tab: s.tab === 'call' || s.tab === 'history' || s.tab === 'edit' ? s.tab : undefined,
  }),
  component: External,
});

const schemaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/schema',
  validateSearch: (s: Record<string, unknown>): SchemaSearch => ({
    tab: s.tab === 'erd' || s.tab === 'trace' ? s.tab : undefined,
    table: typeof s.table === 'string' ? s.table : undefined,
    type: typeof s.type === 'string' ? s.type : undefined,
    id: typeof s.id === 'string' ? s.id : undefined,
  }),
  component: SchemaPage,
});

/** 열차 탭(ST-37): 목록 · 상세(운영기관 id + 열차번호) */
const PROBLEMS = ['any', 'unresolved_stop', 'no_service', 'no_number_range', 'coupling'] as const;
const trains = createRoute({
  getParentRoute: () => rootRoute,
  path: '/trains',
  validateSearch: (s: Record<string, unknown>): TrainsSearch => ({
    edition: str(s.edition),
    operator_id: str(s.operator_id),
    service_id: str(s.service_id),
    train_class_id: str(s.train_class_id),
    q: typeof s.q === 'string' || typeof s.q === 'number' ? String(s.q) || undefined : undefined,
    problem: (PROBLEMS as readonly unknown[]).includes(s.problem) ? (s.problem as TrainsSearch['problem']) : undefined,
    offset: typeof s.offset === 'number' && s.offset > 0 ? s.offset : undefined,
  }),
  component: Trains,
});
const trainDetail = createRoute({
  getParentRoute: () => rootRoute,
  path: '/trains/$operator/$trainNo',
  component: TrainDetail,
});

const routeTree = rootRoute.addChildren([
  planLineage,
  trains,
  trainDetail,
  schemaRoute,
  dashboard,
  list,
  detail,
  changesets,
  changeset,
  trash,
  quality,
  compare,
  map,
  bulk,
  external,
  jobs,
  osmRuns,
  settings,
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
