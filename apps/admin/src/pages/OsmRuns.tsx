/**
 * [OSM 수집](2026-11-30 사용자 지시 — "목적은 눈으로 확인하는 것, 지도도 같이"): Overpass 로 OSM 을 다시 받고(작업 importer.run
 * osm-rail live), 실행마다 교체 전·후에 바뀐 점(osm.run_change, 0061)을 표·지도로 본다. 받기만 하면 바로 반영된다(기계적 쓰기, Q98 A).
 */
import { lazy, Suspense, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { toast } from 'sonner';
import { Badge, Button, Card, Empty } from '@k-raildex/ui';
import { Download, RefreshCw } from 'lucide-react';
import type { OsmRunChange, OsmRunRow } from '@k-raildex/domain';
import { api, errorText } from '../lib/api';
import { toSlug } from '../lib/entity-types';
import type { EntityType } from '@k-raildex/contracts';
import type { FeatureCollection } from '../map/useMap';

const OsmChangeMap = lazy(() => import('../map/OsmChangeMap'));
const OsmObjects = lazy(() => import('./OsmObjects').then((m) => ({ default: m.OsmObjects })));
const OsmMappingCheck = lazy(() => import('../map/OsmMappingCheck').then((m) => ({ default: m.OsmMappingCheck })));

type Tone = 'neutral' | 'good' | 'warn' | 'danger' | 'info';
/** 바뀐 점 종류: 라벨 · 배지 색 */
const KIND: Record<string, [string, Tone]> = {
  line_lost: ['노선 선형 없어짐', 'danger'],
  line_changed: ['노선 선형 바뀜', 'warn'],
  line_gained: ['노선 선형 생김', 'good'],
  ref_missing: ['지정 id 끊김', 'danger'],
  plan_shape: ['계획 선형 바뀜', 'warn'],
  plan_transfer: ['노선 이관 대상', 'info'],
  station_osm_lost: ['역 OSM 대응 없어짐', 'danger'],
  station_osm_changed: ['역 OSM 대응 바뀜', 'warn'],
  station_osm_gained: ['역 OSM 대응 생김', 'good'],
  facility_osm_lost: ['시설 OSM 대응 없어짐', 'danger'],
  facility_osm_changed: ['시설 OSM 대응 바뀜', 'warn'],
  facility_osm_gained: ['시설 OSM 대응 생김', 'good'],
};
const KIND_ORDER = Object.keys(KIND);
const STATUS: Record<string, [string, Tone]> = {
  running: ['실행 중', 'info'],
  done: ['완료', 'good'],
  failed: ['실패', 'danger'],
};
const QUALITY: Record<string, string> = {
  osm_construction: 'OSM 공사',
  osm_existing: '기존 노선 구간',
  osm_proposed: 'OSM 계획',
  official: '공식 도면',
  traced: '도면 추출',
  schematic: '개략',
};

interface RunsResponse {
  items: OsmRunRow[];
  osm_base: string | null;
  queued: { id: string; state: string; created_at: string | null }[];
}
interface ChangesResponse {
  run_id: number;
  items: OsmRunChange[];
  geojson: FeatureCollection;
}

const fmt = (s: string | null) => (s ? new Date(s).toLocaleString('ko-KR', { hour12: false }) : '-');
const dur = (a: string, b: string | null) => {
  const ms = (b ? new Date(b) : new Date()).getTime() - new Date(a).getTime();
  const m = Math.floor(ms / 60000);
  return `${m}분 ${Math.round((ms % 60000) / 1000)}초`;
};
const km = (v: unknown) => (typeof v === 'number' || typeof v === 'string' ? `${Number(v).toFixed(1)}km` : '없음');
const refs = (v: unknown) => (Array.isArray(v) && v.length ? v.join(', ') : '없음');

/** 바뀐 점 한 줄 설명 */
function describe(c: OsmRunChange): string {
  const d = c.detail;
  switch (c.kind) {
    case 'line_lost':
    case 'line_gained':
    case 'line_changed': {
      const con =
        d.construction_before !== d.construction_after && d.construction_before != null && d.construction_after != null
          ? ` · 공사 중 ${d.construction_before ? '있음' : '없음'} → ${d.construction_after ? '있음' : '없음'}`
          : '';
      return `${km(d.km_before)} → ${km(d.km_after)}${con}`;
    }
    case 'ref_missing':
      return `${String(d.ref)}(${String(d.field)}) ${d.new ? '이번에 OSM 에서 없어짐' : '전에도 없음'}`;
    case 'plan_shape':
      return `${QUALITY[String(d.quality_before)] ?? d.quality_before ?? '없음'} ${km(d.km_before)} → ${
        QUALITY[String(d.quality_after)] ?? d.quality_after ?? '없음'
      } ${km(d.km_after)}`;
    case 'plan_transfer':
      return `→ 노선 ${String(d.line_id)}`;
    default:
      return `${refs(d.refs_before)} → ${refs(d.refs_after)}`;
  }
}

function RunHeader({ runs }: { runs: RunsResponse | undefined }) {
  const qc = useQueryClient();
  const start = useMutation({
    mutationFn: () => api('/v1/admin/osm/runs', { method: 'POST' }),
    onSuccess: async () => {
      toast.success('OSM 수집을 요청했습니다(약 10분)');
      await qc.invalidateQueries({ queryKey: ['osm-runs'] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const last = runs?.items[0];
  const running = last?.status === 'running' ? last : null;
  const queued = runs?.queued.length ?? 0;
  const p = running?.progress as { phase?: string; done?: number; total?: number; message?: string } | null | undefined;
  const lastDone = runs?.items.find((r) => r.status === 'done');
  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="osm-run-header">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">OSM 수집</h1>
        <span className="text-sm text-fg-muted">
          지금 데이터: OSM 기준 {runs?.osm_base ?? '미기록'} · 마지막 완료 {fmt(lastDone?.finished_at ?? null)}
        </span>
        <Button
          className="ml-auto"
          data-testid="osm-run-start"
          disabled={!!running || queued > 0 || start.isPending}
          onClick={() => {
            if (
              window.confirm(
                'Overpass(OSM 공개 서버)에서 전국 철도 데이터를 다시 받습니다. 약 10분 걸리고, 끝나면 철도 노선·계획·역 지도가 곧바로 새 데이터로 바뀝니다. 진행할까요?',
              )
            )
              start.mutate();
          }}
        >
          <Download className="size-4" /> OSM 다시 받기
        </Button>
      </div>
      {running ? (
        <div className="flex flex-col gap-1 text-sm" data-testid="osm-run-progress">
          <div className="flex items-center gap-2">
            <Badge tone="info">실행 중</Badge> 시작 {fmt(running.started_at)} · 경과 {dur(running.started_at, null)}
          </div>
          {p?.phase === 'fetch' && p.total ? (
            <>
              <div className="h-2 w-full overflow-hidden rounded bg-muted">
                <div
                  className="h-full bg-primary"
                  style={{ width: `${Math.round(((p.done ?? 0) / p.total) * 100)}%` }}
                />
              </div>
              <span className="text-xs text-fg-muted">
                Overpass 질의 {p.done ?? 0}/{p.total} — {p.message}
              </span>
            </>
          ) : (
            <span className="text-xs text-fg-muted">{p?.message ?? '준비 중'}</span>
          )}
        </div>
      ) : queued ? (
        <p className="text-sm text-fg-muted">수집 작업이 대기 중입니다(worker 가 곧 시작).</p>
      ) : null}
      <p className="text-xs text-fg-muted">
        받은 데이터는 osm 스키마만 교체합니다(자체 데이터에는 쓰지 않음, ODbL). 실행마다 교체 전·후를 비교한 바뀐 점은
        [실행·바뀐 점]에, 받아 둔 역·철도 노선·시설 객체는 [OSM 객체]에 있습니다.
      </p>
    </Card>
  );
}

export function OsmRuns() {
  const runs = useQuery({
    queryKey: ['osm-runs'],
    queryFn: () => api<RunsResponse>('/v1/admin/osm/runs'),
    refetchInterval: (q) =>
      q.state.data?.items[0]?.status === 'running' || (q.state.data?.queued.length ?? 0) > 0 ? 5000 : false,
  });
  const [runId, setRunId] = useState<number | null>(null);
  const shownRun = runId ?? runs.data?.items.find((r) => r.status === 'done')?.id ?? null;
  const [kind, setKind] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const changes = useQuery({
    queryKey: ['osm-run-changes', shownRun],
    enabled: shownRun != null,
    queryFn: () => api<ChangesResponse>(`/v1/admin/osm/runs/${shownRun}/changes`),
  });
  const run = runs.data?.items.find((r) => r.id === shownRun);
  const items = useMemo(
    () =>
      (changes.data?.items ?? [])
        .filter((c) => !kind || c.kind === kind)
        .sort(
          (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.label.localeCompare(b.label, 'ko'),
        ),
    [changes.data, kind],
  );
  const geo = useMemo<FeatureCollection | undefined>(() => {
    if (!changes.data) return undefined;
    if (!kind) return changes.data.geojson;
    return {
      type: 'FeatureCollection',
      features: changes.data.geojson.features.filter((f) => f.properties?.kind === kind),
    };
  }, [changes.data, kind]);
  const counts = run?.changes ?? {};
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  const search = useSearch({ from: '/osm' });
  const navigate = useNavigate({ from: '/osm' });
  const view = search.view ?? 'runs';
  const tab = (v: 'runs' | 'objects' | 'mapping', label: string) => (
    <button
      data-testid={`osm-view-${v}`}
      className={`-mb-px border-b-2 px-3 py-2 text-sm ${
        view === v ? 'border-primary text-fg' : 'border-transparent text-fg-muted hover:text-fg'
      }`}
      onClick={() => void navigate({ search: v === 'runs' ? {} : { view: v } })}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-4" data-testid="osm-runs-page">
      <RunHeader runs={runs.data} />
      <div className="flex gap-1 border-b border-border">
        {tab('runs', '실행·바뀐 점')}
        {tab('objects', 'OSM 객체')}
        {tab('mapping', 'OSM 매핑 점검')}
      </div>
      {view === 'mapping' ? (
        <div className="relative h-[calc(100vh-15rem)] min-h-[520px] overflow-hidden rounded-md border border-border">
          <Suspense fallback={<Empty>지도 불러오는 중…</Empty>}>
            <OsmMappingCheck
              lineId={search.line ?? null}
              onLineChange={(id) =>
                void navigate({ search: { view: 'mapping', line: id ?? undefined }, replace: true })
              }
            />
          </Suspense>
        </div>
      ) : view === 'objects' ? (
        <Suspense fallback={<Empty>불러오는 중…</Empty>}>
          <OsmObjects />
        </Suspense>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
          <Card className="p-0">
            <div className="flex items-center border-b border-border px-3 py-2 text-sm font-semibold">
              실행 기록
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto h-7"
                title="새로 고침"
                onClick={() => void runs.refetch()}
              >
                <RefreshCw className="size-3.5" />
              </Button>
            </div>
            {runs.isLoading ? (
              <Empty>불러오는 중…</Empty>
            ) : !runs.data?.items.length ? (
              <Empty>실행 기록이 없습니다</Empty>
            ) : (
              <table className="w-full text-xs" data-testid="osm-run-list">
                <tbody>
                  {runs.data.items.map((r) => {
                    const [st, tone] = STATUS[r.status] ?? [r.status, 'neutral'];
                    const n = Object.values(r.changes).reduce((a, b) => a + b, 0);
                    return (
                      <tr
                        key={r.id}
                        className={`cursor-pointer border-t border-border hover:bg-muted ${r.id === shownRun ? 'bg-muted' : ''}`}
                        onClick={() => {
                          setRunId(r.id);
                          setKind(null);
                          setSelected(null);
                        }}
                      >
                        <td className="px-3 py-1.5">#{r.id}</td>
                        <td className="px-2 py-1.5">{fmt(r.started_at)}</td>
                        <td className="px-2 py-1.5">
                          <Badge tone={tone}>{st}</Badge>
                        </td>
                        <td className="px-2 py-1.5 text-right">{r.status === 'done' ? `바뀐 점 ${n}` : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {run ? (
              <div className="border-t border-border px-3 py-2 text-xs text-fg-muted" data-testid="osm-run-summary">
                <div>
                  #{run.id} · {run.trigger === 'manual' ? '수동' : run.trigger} · 소요{' '}
                  {dur(run.started_at, run.finished_at)}
                </div>
                {run.error ? <div className="text-danger">{run.error.slice(0, 300)}</div> : null}
                <div>
                  way {String(run.summary.ways ?? '-')}(공사 중 {String(run.summary.ways_construction ?? '-')}) ·
                  relation {String(run.summary.relations ?? '-')} · 역·시설 객체 {String(run.summary.features ?? '-')}
                </div>
                <div>
                  노선 선형 {String(run.summary.lines_with_geometry ?? '-')}/{String(run.summary.lines_mapped ?? '-')} ·
                  OSM 대응 역 그룹 {String(run.summary.stations_with_osm ?? '-')} · 시설{' '}
                  {String(run.summary.facilities_with_osm ?? '-')}
                </div>
              </div>
            ) : null}
          </Card>

          <Card className="p-0">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-2 text-xs">
              <span className="mr-1 text-sm font-semibold">바뀐 점 {total}</span>
              <button
                className={`rounded border px-2 py-0.5 ${!kind ? 'border-primary bg-primary/10' : 'border-border'}`}
                onClick={() => setKind(null)}
              >
                전체
              </button>
              {KIND_ORDER.filter((k) => counts[k]).map((k) => (
                <button
                  key={k}
                  data-testid={`osm-kind-${k}`}
                  className={`rounded border px-2 py-0.5 ${kind === k ? 'border-primary bg-primary/10' : 'border-border'}`}
                  onClick={() => {
                    setKind(k);
                    setSelected(null);
                  }}
                >
                  {KIND[k]![0]} {counts[k]}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 lg:h-[620px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
              <div className="max-h-[420px] overflow-auto lg:max-h-none" data-testid="osm-change-list">
                {shownRun == null ? (
                  <Empty>완료된 실행이 없습니다</Empty>
                ) : changes.isLoading ? (
                  <Empty>불러오는 중…</Empty>
                ) : !items.length ? (
                  <Empty>바뀐 점이 없습니다</Empty>
                ) : (
                  <table className="w-full text-xs">
                    <tbody>
                      {items.map((c) => {
                        const [kl, tone] = KIND[c.kind] ?? [c.kind, 'neutral'];
                        return (
                          <tr
                            key={c.id}
                            data-testid="osm-change-row"
                            className={`cursor-pointer border-t border-border align-top hover:bg-muted ${
                              selected === c.id ? 'bg-muted' : ''
                            }`}
                            onClick={() => setSelected(c.id)}
                          >
                            <td className="px-3 py-1.5">
                              <Badge tone={tone}>{kl}</Badge>
                            </td>
                            <td className="px-2 py-1.5">
                              <Link
                                to="/data/$type/$id"
                                params={{ type: toSlug(c.entity_type as EntityType), id: c.entity_id }}
                                search={
                                  c.entity_type === 'station' || c.entity_type === 'facility' ? { tab: 'osm' } : {}
                                }
                                className="font-medium hover:underline"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {c.label}
                              </Link>
                              {c.deleted ? <span className="ml-1 text-fg-muted">(삭제됨)</span> : null}
                              <div className="text-fg-muted">{describe(c)}</div>
                            </td>
                            <td className="px-2 py-1.5 text-right text-fg-muted">
                              {c.has_before || c.has_after ? '지도' : ''}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
              <div className="h-[420px] border-t border-border lg:h-full lg:border-l lg:border-t-0">
                <Suspense fallback={<Empty>지도 불러오는 중…</Empty>}>
                  <OsmChangeMap data={geo} selected={selected} onSelect={setSelected} />
                </Suspense>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
