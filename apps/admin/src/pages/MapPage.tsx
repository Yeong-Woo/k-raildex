/** 지도(FR-ADM-070~076): 역·시설 편집(역 그룹 좌표 / 시설 좌표) · 노선 지도 편집(정거장·선형·OSM 대응 — 2026-11-30 "노선 편집"과
 * "미래 노선 편집"을 하나로) · 계획 선형(계획 맥락·여러 안) · 미래 지도 · 위성 비교. OSM 매핑 점검은 [OSM 수집]·노선 지도 편집으로.
 * 화면 전환은 사이드바 메뉴만 쓴다(탭 줄 없음). 역·선 클릭 → 정보 팝업(map/FeaturePopup). */
import { lazy, Suspense } from 'react';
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
const LineWorkspace = lazy(() => import('../map/LineWorkspace').then((m) => ({ default: m.LineWorkspace })));

type RouteTab = 'edit' | 'future' | 'satellite';
/** 라우트 검증(router.tsx MapSearch.tab)에 없는 도구 탭 — `?tool=` 으로 둔다(검증되지 않은 검색 키는 그대로 남는다) */
type ToolTab = 'geometry' | 'osm' | 'line';
const TOOL_TABS: readonly ToolTab[] = ['geometry', 'osm', 'line'];
type LineMode = 'stops' | 'shape' | 'osm';
/** 역·시설 편집의 대상(`?target=`, 없으면 역 그룹). 노선은 노선 지도 편집(`?tool=line`)으로 */
const TARGETS: readonly [PickKind, string][] = [
  ['station', '역 그룹'],
  ['facility', '시설'],
];

/** 지도 도구 검색 키(tool 은 라우트가 검증하지 않는다. 미래 노선 편집 = plan·line, OSM 매핑 점검 = line) */
interface ToolSearch {
  tool?: ToolTab;
  tab?: 'edit';
  station?: string;
  plan?: string;
  line?: string;
  /** 역·시설 편집: 대상(target=facility, facility=fac-…) */
  target?: 'facility';
  facility?: string;
  /** 노선 지도 편집: 탭(정거장·선형·OSM 대응) */
  mode?: LineMode;
}

/** 화면 이름(전환은 사이드바 "지도" 메뉴에서) */
const TITLES: Record<RouteTab | ToolTab, string> = {
  edit: '역·시설 편집',
  line: '노선 지도 편집',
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
  const target: PickKind = raw.target === 'facility' ? 'facility' : 'station';
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const lineMode: LineMode = raw.mode === 'shape' || raw.mode === 'osm' ? raw.mode : 'stops';
  // 옛 주소: 역·시설·노선 편집의 노선 대상(target=line) → 노선 지도 편집 정거장, 계획 없이 노선만 연 미래 노선 편집 → 선형
  const legacyLineTarget = tab === 'edit' && raw.target === 'line';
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
  /** 지도에서 누른 역 그룹·시설·노선 → 그 대상 목록으로(지도는 그대로, 다른 대상의 고른 것도 그대로 둔다) */
  const pick = (kind: PickKind, id: string | null) =>
    kind === 'line'
      ? setTool({ tool: 'line', tab: undefined, target: undefined, mode: lineMode, line: id ?? undefined })
      : setTool({
          tool: undefined,
          tab: 'edit',
          mode: undefined,
          target: kind === 'facility' ? 'facility' : undefined,
          [kind]: id ?? undefined,
        } as ToolSearch);

  if (legacyLineTarget || legacyGeometryLine)
    return (
      <Navigate
        to="/map"
        search={{ tool: 'line', mode: legacyLineTarget ? 'stops' : 'shape', line: str(raw.line) ?? undefined } as never}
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
          {tab === 'line' ? (
            <LineWorkspace
              lineId={str(raw.line)}
              mode={lineMode}
              onChange={(p) =>
                setTool({
                  tool: 'line',
                  ...('mode' in p ? { mode: p.mode } : {}),
                  ...('line' in p ? { line: p.line ?? undefined } : {}),
                })
              }
              onPick={pick}
              onPlan={(plan, line) => setTool({ tool: 'geometry', mode: undefined, plan, line: line ?? undefined })}
            />
          ) : tab === 'geometry' ? (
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
            // 2026-11-30: OSM 매핑 점검은 [OSM 수집] 화면의 탭으로 옮김 — 옛 주소는 그쪽으로
            <Navigate to="/osm" search={{ view: 'mapping', line: str(raw.line) ?? undefined }} replace />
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
                    onClick={() => setTool({ tool: undefined, target: k === 'facility' ? 'facility' : undefined })}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative min-h-0 flex-1">
                <EditWorkspace
                  target={target}
                  facilityId={str(raw.facility)}
                  lineId={str(raw.line)}
                  onPick={pick}
                  onFacility={(id) => pick('facility', id)}
                  onLine={(id) => pick('line', id)}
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
