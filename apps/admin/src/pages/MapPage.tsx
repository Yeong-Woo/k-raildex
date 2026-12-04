/** 지도(FR-ADM-070~076): 지도 편집(역 그룹 좌표 / 시설 좌표 / 노선 — 정거장·선형·OSM 대응, 2026-11-30 한 지도 위에서) ·
 * 계획 선형(계획 맥락·여러 안) · 미래 지도 · 위성 비교. OSM 매핑 점검은 [OSM 수집]에도 있다.
 * 화면 전환은 사이드바 메뉴만 쓴다(탭 줄 없음). 역·선 클릭 → 정보 팝업(map/FeaturePopup). */
import { lazy, Suspense, useEffect } from 'react';
import { Navigate, useNavigate, useRouterState, useSearch } from '@tanstack/react-router';
import { Empty } from '@k-raildex/ui';
import type { PickKind } from '../map/pick';

// MapLibre 는 무거우므로 지도 화면에서만 불러온다
const EditWorkspace = lazy(() => import('../map/EditWorkspace').then((m) => ({ default: m.EditWorkspace })));
const FutureMap = lazy(() => import('../map/FutureMap').then((m) => ({ default: m.FutureMap })));
const SatelliteCompare = lazy(() => import('../map/SatelliteCompare').then((m) => ({ default: m.SatelliteCompare })));
const PlanGeometryEditor = lazy(() =>
  import('../map/PlanGeometryEditor').then((m) => ({ default: m.PlanGeometryEditor })),
);

type RouteTab = 'edit' | 'future' | 'satellite';
/** 라우트 검증(router.tsx MapSearch.tab)에 없는 도구 탭 — `?tool=` 으로 둔다(검증되지 않은 검색 키는 그대로 남는다) */
type ToolTab = 'geometry' | 'osm' | 'line';
const TOOL_TABS: readonly ToolTab[] = ['geometry', 'osm', 'line'];
// 2026-12-04 사용자 지시: [정거장 표] 모드를 없앴다(좁은 칸에 넓은 표 — 편집이 안 됨). 표 편집은 노선 상세 [정거장 순서] 탭에서
type LineMode = 'stops' | 'shape' | 'osm';
const isLineMode = (v: unknown): v is Exclude<LineMode, 'stops'> => v === 'shape' || v === 'osm';
/** 지도 편집의 대상(`?target=`, 없으면 역 그룹). 노선은 하위 탭(`?mode=` 정거장·선형·OSM 대응) — 모두 한 지도 위에서 */
const TARGETS: readonly [PickKind, string][] = [
  ['station', '역 그룹'],
  ['facility', '시설'],
  ['line', '철도 노선'],
];
const LINE_MODES: readonly [LineMode, string][] = [
  ['stops', '정거장'],
  ['shape', '선형'],
  ['osm', 'OSM 대응'],
];

/** 지도 도구 검색 키(tool 은 라우트가 검증하지 않는다. 미래 노선 편집 = plan·line, OSM 매핑 점검 = line) */
interface ToolSearch {
  tool?: ToolTab;
  tab?: 'edit';
  station?: string;
  plan?: string;
  line?: string;
  /** 지도 편집: 대상(target=facility·line, facility=fac-…, line=line-…) */
  target?: 'facility' | 'line';
  facility?: string;
  /** 지도 편집 노선 대상의 하위 탭(정거장·선형·OSM 대응) */
  mode?: LineMode;
}

/** 화면 이름(전환은 사이드바 "지도" 메뉴에서) */
const TITLES: Record<RouteTab | ToolTab, string> = {
  edit: '지도 편집',
  line: '지도 편집',
  geometry: '계획 선형',
  future: '미래 지도',
  satellite: '위성 비교',
  osm: 'OSM 매핑 점검',
};

export function MapPage() {
  const search = useSearch({ from: '/map' });
  const raw = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });
  const navigate = useNavigate({ from: '/map' });
  const tool = TOOL_TABS.includes(raw.tool as ToolTab) ? (raw.tool as ToolTab) : null;
  const tab: RouteTab | ToolTab = tool ?? search.tab ?? 'edit';
  // target 이 없어도 line·facility 만 있으면 그 대상으로 연다(`/map?tab=edit&line=…` — 품질 검토 U-14)
  const hasId = (k: string) => typeof raw[k] === 'string' && raw[k] !== '';
  const target: PickKind =
    raw.target === 'line' || (!raw.target && hasId('line') && !hasId('station'))
      ? 'line'
      : raw.target === 'facility' || (!raw.target && hasId('facility') && !hasId('station'))
        ? 'facility'
        : 'station';
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const lineMode: LineMode = isLineMode(raw.mode) ? raw.mode : 'stops';
  // 옛 [정거장 표] 주소(?mode=table&line=…)는 노선 상세 [정거장 순서] 탭으로
  const legacyTable = raw.mode === 'table' && !!str(raw.line);
  useEffect(() => {
    if (legacyTable)
      void navigate({
        to: '/data/$type/$id',
        params: { type: 'line', id: str(raw.line)! },
        search: { tab: 'stations' } as never,
        replace: true,
      });
  }, [legacyTable]);
  // 옛 주소: 노선 지도 편집(?tool=line) → 지도 편집 노선 대상, 계획 없이 노선만 연 미래 노선 편집 → 노선 [선형]
  const legacyLineTool = tab === 'line';
  const legacyGeometryLine = tab === 'geometry' && !str(raw.plan) && !!str(raw.line);

  const setTool = (patch: ToolSearch) =>
    void navigate({
      search: ((s: Record<string, unknown>) => {
        const next: Record<string, unknown> = { ...s, ...patch };
        for (const k of Object.keys(next)) if (next[k] == null) delete next[k];
        return next;
      }) as never,
      replace: true,
    });
  /** 지도에서 누른 역 그룹·시설·철도 노선 → 그 대상 목록으로(지도는 그대로, 다른 대상의 고른 것도 그대로 둔다) */
  const pick = (kind: PickKind, id: string | null) =>
    setTool({
      tool: undefined,
      tab: 'edit',
      target: kind === 'station' ? undefined : kind,
      [kind]: id ?? undefined,
    } as ToolSearch);

  if (legacyLineTool || legacyGeometryLine)
    return (
      <Navigate
        to="/map"
        search={
          {
            tab: 'edit',
            target: 'line',
            mode: legacyGeometryLine ? 'shape' : isLineMode(raw.mode) ? raw.mode : undefined,
            line: str(raw.line) ?? undefined,
          } as never
        }
        replace
      />
    );

  return (
    <div className="-m-6 flex h-screen flex-col">
      <div className="flex items-center gap-4 border-b border-border bg-bg-elevated px-6 pt-3">
        <h1 className="pb-2 text-lg font-bold">
          지도 <span className="font-normal text-fg-muted">· {TITLES[tab]}</span>
        </h1>
      </div>
      <div className="relative min-h-0 flex-1">
        <Suspense fallback={<Empty>지도 불러오는 중…</Empty>}>
          {tab === 'geometry' ? (
            <PlanGeometryEditor
              planId={str(raw.plan)}
              lineId={str(raw.line)}
              onChange={(p) =>
                setTool({
                  tool: 'geometry',
                  ...('plan' in p ? { plan: p.plan ?? undefined } : {}),
                  ...('line' in p ? { line: p.line ?? undefined } : {}),
                })
              }
            />
          ) : tab === 'osm' ? (
            // OSM 매핑 점검 = 지도 편집 → 철도 노선 → OSM 대응(2026-12-03 한 곳으로) — 옛 주소는 그쪽으로
            <Navigate
              to="/map"
              search={{ tab: 'edit', target: 'line', mode: 'osm', line: str(raw.line) ?? undefined } as never}
              replace
            />
          ) : tab === 'edit' ? (
            <div className="absolute inset-0 flex flex-col">
              <div
                className="flex gap-1 border-b border-border bg-bg-elevated px-3 py-1.5 text-sm"
                role="group"
                aria-label="편집 대상"
              >
                {TARGETS.map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={target === k}
                    data-testid={`edit-target-${k}`}
                    className={
                      target === k
                        ? 'rounded-full border border-primary bg-primary/10 px-3 py-0.5 font-semibold'
                        : 'rounded-full border border-border px-3 py-0.5 hover:bg-muted'
                    }
                    onClick={() => setTool({ tool: undefined, target: k === 'station' ? undefined : k })}
                  >
                    {label}
                  </button>
                ))}
                {target === 'line' ? (
                  <>
                    <span className="mx-2 self-center text-fg-muted" aria-hidden>
                      ›
                    </span>
                    {LINE_MODES.map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={lineMode === k}
                        data-testid={`edit-line-mode-${k}`}
                        className={
                          lineMode === k
                            ? 'rounded-full border border-primary bg-primary/10 px-3 py-0.5 font-semibold'
                            : 'rounded-full border border-border px-3 py-0.5 hover:bg-muted'
                        }
                        onClick={() => setTool({ mode: k === 'stops' ? undefined : k })}
                      >
                        {label}
                      </button>
                    ))}
                  </>
                ) : null}
              </div>
              <div className="relative min-h-0 flex-1">
                <EditWorkspace
                  target={target}
                  lineMode={lineMode}
                  facilityId={str(raw.facility)}
                  lineId={str(raw.line)}
                  onPick={pick}
                  onFacility={(id) => pick('facility', id)}
                  onLine={(id) => pick('line', id)}
                  onPlan={(plan, line) =>
                    setTool({
                      tool: 'geometry',
                      tab: undefined,
                      target: undefined,
                      mode: undefined,
                      plan,
                      line: line ?? undefined,
                    })
                  }
                />
              </div>
            </div>
          ) : tab === 'future' ? (
            <FutureMap />
          ) : (
            <SatelliteCompare />
          )}
        </Suspense>
      </div>
    </div>
  );
}
