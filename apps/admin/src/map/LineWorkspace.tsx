/**
 * 노선 지도 편집(2026-11-30 사용자 결정 — "노선 편집"과 "미래 노선 편집"을 하나로): 노선 하나의 지도 데이터를 한 화면에서.
 * LG 이후 지도 데이터는 노선이 갖는다 — 현재/미래가 아니라 데이터 종류로 탭을 나눈다.
 * - 정거장: 어떤 역 그룹을 어떤 순서로·노선별 상태·좌표 없는 역 그룹 좌표(역·시설 편집과 같은 지도)
 * - 선형: 노선 자체 선형(개략·도면 추출·공식 좌표)·표시 선형 출처 지정·OSM 계획 선로 참고
 * - OSM 대응: 배정된 OSM 선로·relation·선로 이름(OSM 매핑 점검 — [OSM 수집]에도 같은 화면이 있다)
 * 계획 맥락(계획 표시 선형·기존 노선 구간·여러 안)은 [계획 선형] 화면에서 본다.
 */
import { lazy, Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { codeLabel, isCode } from '@k-raildex/contracts';
import { Empty } from '@k-raildex/ui';
import { apiOptional, type EntityResponse } from '../lib/api';
import type { PickKind } from './pick';

const EditWorkspace = lazy(() => import('./EditWorkspace').then((m) => ({ default: m.EditWorkspace })));
const PlanGeometryEditor = lazy(() => import('./PlanGeometryEditor').then((m) => ({ default: m.PlanGeometryEditor })));
const OsmMappingCheck = lazy(() => import('./OsmMappingCheck').then((m) => ({ default: m.OsmMappingCheck })));

export type LineMapMode = 'stops' | 'shape' | 'osm';
export const LINE_MAP_MODES: readonly [LineMapMode, string][] = [
  ['stops', '정거장'],
  ['shape', '선형'],
  ['osm', 'OSM 대응'],
];

export function LineWorkspace({
  lineId,
  mode,
  onChange,
  onPick,
  onPlan,
}: {
  lineId: string | null;
  mode: LineMapMode;
  onChange: (patch: { line?: string | null; mode?: LineMapMode }) => void;
  /** 역 그룹·시설 팝업의 [… 편집] → 역·시설 편집 */
  onPick: (kind: PickKind, id: string | null) => void;
  /** 선형 탭에서 이 노선을 잇는 계획을 누르면 → 계획 선형 화면 */
  onPlan: (planId: string, lineId: string | null) => void;
}) {
  const line = useQuery({
    queryKey: ['entity', 'line', lineId],
    enabled: !!lineId,
    queryFn: () =>
      apiOptional<EntityResponse<{ name_ko: string; alternative_name?: string | null; status: string | null }>>(
        `/v1/admin/line/${encodeURIComponent(lineId!)}`,
      ),
  });
  const l = line.data?.data;
  return (
    <div className="absolute inset-0 flex flex-col">
      <div
        className="flex flex-wrap items-center gap-1 border-b border-border bg-bg-elevated px-3 py-1.5 text-sm"
        role="group"
        aria-label="노선 지도 편집"
      >
        {LINE_MAP_MODES.map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={mode === k}
            data-testid={`line-map-mode-${k}`}
            className={
              mode === k
                ? 'rounded-full border border-primary bg-primary/10 px-3 py-0.5 font-semibold'
                : 'rounded-full border border-border px-3 py-0.5 hover:bg-muted'
            }
            onClick={() => onChange({ mode: k })}
          >
            {label}
          </button>
        ))}
        {lineId ? (
          <span className="ml-3 flex items-center gap-2 text-xs" data-testid="line-map-current">
            <b>
              {l?.name_ko ?? lineId}
              {l?.alternative_name ? ` · ${l.alternative_name}` : ''}
            </b>
            <code className="text-fg-muted">{lineId}</code>
            {l ? (
              <span className="text-fg-muted">
                {l.status && isCode('status', l.status) ? codeLabel('status', l.status) : '착공 전(계획에서 계산)'}
              </span>
            ) : null}
            <Link
              to="/data/$type/$id"
              params={{ type: 'line', id: lineId }}
              search={{} as never}
              className="text-primary hover:underline"
            >
              노선 상세
            </Link>
          </span>
        ) : (
          <span className="ml-3 text-xs text-fg-muted">
            왼쪽 목록에서 노선을 고르세요 — 탭을 바꿔도 고른 노선은 그대로입니다
          </span>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        <Suspense fallback={<Empty>지도 불러오는 중…</Empty>}>
          {mode === 'stops' ? (
            <EditWorkspace
              target="line"
              facilityId={null}
              lineId={lineId}
              onPick={onPick}
              onFacility={(id) => onPick('facility', id)}
              onLine={(id) => onChange({ line: id })}
            />
          ) : mode === 'shape' ? (
            <PlanGeometryEditor
              planId={null}
              lineId={lineId}
              lineOnly
              onChange={(p) => {
                if (p.plan) onPlan(p.plan, p.line ?? lineId);
                else if ('line' in p) onChange({ line: p.line ?? null });
              }}
            />
          ) : (
            <OsmMappingCheck lineId={lineId} onLineChange={(id) => onChange({ line: id })} />
          )}
        </Suspense>
      </div>
    </div>
  );
}
