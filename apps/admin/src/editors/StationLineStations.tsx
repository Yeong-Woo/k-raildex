/**
 * 역 그룹 상세 [노선별] 탭(FR-ADM-051): 이 역 그룹에 속한 정거장 카드(운영기관·코레일 정거장 등급·관리역·위치·주소 — 0072) + 계산된 상태(읽기 전용).
 * 카드의 [고치기]를 누르면 그 자리에서 정거장 폼이 열린다(2026-12-03 품질 검토 U-7·U-15 — 역 그룹에서 찾아 들어와 정거장 값을 바로 고친다).
 */
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { codeLabel, formatFuzzy, isCode, type FuzzyDate } from '@k-raildex/contracts';
import { useState } from 'react';
import { toast } from 'sonner';
import { entityContracts } from '@k-raildex/contracts';
import { Badge, Button, Card, CardHeader, Empty } from '@k-raildex/ui';
import { ExternalLink } from 'lucide-react';
import { api, ApiError, errorText, qs, type EntityResponse } from '../lib/api';
import { changedFields } from '../lib/diff';
import { FormEngine } from '../form/FormEngine';
import { useLabel } from '../form/widgets/RefInput';
import { korailClassText } from './ManagedStations';

type Obj = Record<string, unknown>;

const fz = (v: unknown) => (v ? formatFuzzy(v as FuzzyDate) : '-');
const statusText = (v: unknown) => (typeof v === 'string' && isCode('status', v) ? codeLabel('status', v) : '-');

export function StationLineStations({ stationId, derived }: { stationId: string; derived: Obj }) {
  const list = useQuery({
    queryKey: ['list', 'line_station', { station_id: stationId }],
    queryFn: () =>
      api<{ items: { id: string }[]; total: number }>(
        `/v1/admin/line-station${qs({ station_id: stationId, limit: 100 })}`,
      ),
  });
  const details = useQueries({
    queries: (list.data?.items ?? []).map((it) => ({
      queryKey: ['entity', 'line_station', it.id],
      queryFn: () => api<EntityResponse>(`/v1/admin/line-station/${encodeURIComponent(it.id)}`),
    })),
  });

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardHeader title="역 그룹 상태(정거장에서 계산 — 읽기 전용)" />
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 p-4 text-sm sm:grid-cols-4" data-testid="station-derived">
          <dt className="text-fg-muted">상태</dt>
          <dd>{statusText(derived.status)}</dd>
          <dt className="text-fg-muted">개통</dt>
          <dd>{fz(derived.opened)}</dd>
          <dt className="text-fg-muted">폐지</dt>
          <dd>{fz(derived.closed)}</dd>
          <dt className="text-fg-muted">철도 노선 수</dt>
          <dd>{String(derived.line_count ?? '-')}</dd>
        </dl>
      </Card>
      {list.isLoading ? (
        <Empty>불러오는 중…</Empty>
      ) : list.error ? (
        <Empty>{errorText(list.error)}</Empty>
      ) : !list.data?.items.length ? (
        <Card>
          <Empty>
            정거장이 없는 역 그룹입니다. 상태·개통일은 [정보] 탭의 단독 상태(own_status·own_opened·own_closed) 칸에
            입력하세요.
          </Empty>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {details.map((d, i) => {
            const id = list.data.items[i]!.id;
            if (!d.data)
              return (
                <Card key={id} className="p-4 text-sm text-fg-muted">
                  {d.error ? errorText(d.error) : '불러오는 중…'}
                </Card>
              );
            return (
              <LineStationCard
                key={id}
                data={d.data.data}
                derived={d.data.derived}
                version={d.data.version}
                stationId={stationId}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function LineStationCard({
  data,
  derived,
  version,
  stationId,
}: {
  data: Obj;
  derived: Obj;
  version: number;
  stationId: string;
}) {
  const [editing, setEditing] = useState(false);
  const lineId = String(data.line_id);
  const line = useLabel('line', lineId);
  const opId = (derived.operator_id as string | null | undefined) ?? null;
  const op = useLabel('operator', opId);
  const mgrId = (data.managed_by_id as string | null | undefined) ?? null;
  const mgr = useLabel('line_station', mgrId);
  const ext = (data.external_refs as { system: string; code: string }[] | undefined) ?? [];
  const geom = data.geom as { lat: number; lng: number } | null;
  // 0072: 정거장 위치(자기 좌표 또는 빌린 좌표)·주소는 계산값
  const pt = (derived.point as { lat: number; lng: number } | null | undefined) ?? null;
  const borrowed = (derived.borrowed_from_id as string | null | undefined) ?? null;
  return (
    <Card className={`p-4 text-sm ${editing ? 'md:col-span-2' : ''}`} data-testid="line-station-card">
      <div className="mb-2 flex items-center gap-2">
        <Link
          to="/data/$type/$id"
          params={{ type: 'line', id: lineId }}
          search={{ tab: 'stations' }}
          className="font-semibold hover:underline"
        >
          {line.data?.label ?? lineId}
        </Link>
        {data.station_code ? <Badge tone="info">{String(data.station_code)}</Badge> : null}
        <Badge tone={data.status === 'operating' ? 'good' : data.status === 'closed' ? 'neutral' : 'warn'}>
          {statusText(data.status)}
        </Badge>
        <Button
          size="sm"
          variant={editing ? 'secondary' : 'outline'}
          className="ml-auto h-6 px-2 text-xs"
          data-testid="ls-inline-edit"
          onClick={() => setEditing((e) => !e)}
        >
          {editing ? '닫기' : '고치기'}
        </Button>
        <Link
          to="/data/$type/$id"
          params={{ type: 'line-station', id: String(data.id) }}
          search={{}}
          className="text-fg-muted"
          title="정거장 상세(이력·OSM·지도)"
        >
          <ExternalLink className="size-3.5" />
        </Link>
      </div>
      <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-y-0.5">
        <dt className="text-fg-muted">운영기관</dt>
        <dd data-testid="ls-operator">
          {opId ? (op.data?.label ?? opId) : <span className="text-warn">미정</span>}
          {derived.operator_basis === 'line' ? <span className="text-fg-muted"> (노선 운영기관)</span> : null}
        </dd>
        {opId === 'op-korail' ? (
          <>
            <dt className="text-fg-muted">정거장 등급</dt>
            <dd>
              {korailClassText(data.korail_class as string | null)}
              {data.korail_mgmt_grade ? ` ${String(data.korail_mgmt_grade)}급` : ''}
              {mgrId ? <span className="text-fg-muted"> · {mgr.data?.label ?? mgrId} 소속</span> : null}
            </dd>
          </>
        ) : null}
        <dt className="text-fg-muted">정거장 이름</dt>
        <dd>{data.name_ko ? String(data.name_ko) : <span className="text-fg-muted">역 이름과 같음</span>}</dd>
        <dt className="text-fg-muted">순서</dt>
        <dd>
          {String(data.seq)}
          {data.branch ? ` · 지선 ${String(data.branch)}` : ''}
          {data.km != null ? ` · ${String(data.km)} km` : ''}
          {data.order_confirmed === false ? ' · 순서 미확인' : ''}
        </dd>
        <dt className="text-fg-muted">개통·폐지</dt>
        <dd>
          {fz(data.opened)} ~ {data.closed ? fz(data.closed) : ''}
        </dd>
        <dt className="text-fg-muted">외부 코드</dt>
        <dd>{ext.length ? ext.map((e) => `${e.system}:${e.code}`).join(', ') : '-'}</dd>
        <dt className="text-fg-muted">좌표</dt>
        <dd data-testid="ls-coord">
          {pt ? `${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}` : <span className="text-warn">없음</span>}
          {borrowed ? (
            <span className="text-fg-muted"> (같은 역 그룹 정거장 {borrowed} 에서 빌림)</span>
          ) : geom && derived.coord_basis ? (
            <span className="text-fg-muted"> (근사)</span>
          ) : null}
        </dd>
        <dt className="text-fg-muted">주소</dt>
        <dd>
          {[derived.address_road, derived.address_jibun].filter(Boolean).join(' · ') || (
            <span className="text-fg-muted">-</span>
          )}
        </dd>
      </dl>
      {editing ? (
        <InlineStopEditor data={data} version={version} stationId={stationId} onDone={() => setEditing(false)} />
      ) : null}
    </Card>
  );
}

const META_KEYS = ['version', 'created_at', 'updated_at', 'deleted_at', 'last_changeset_id', 'reviewed_at'];

/** 정거장 폼을 카드 안에서 연다 — 저장은 정거장 상세와 같은 경로(PATCH + If-Match → 변경 묶음 하나) */
function InlineStopEditor({
  data,
  version,
  stationId,
  onDone,
}: {
  data: Obj;
  version: number;
  stationId: string;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const id = String(data.id);
  const original = Object.fromEntries(Object.entries(data).filter(([k]) => !META_KEYS.includes(k)));
  const [draft, setDraft] = useState<Obj>(original);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const changed = changedFields(original, draft);
  const save = useMutation({
    mutationFn: () =>
      api<{ changeset_id: string | null }>(`/v1/admin/line-station/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        json: Object.fromEntries(changed.map((k) => [k, draft[k]])),
        ifMatch: version,
      }),
    onSuccess: async (r) => {
      toast.success(`저장했습니다 (${r.changeset_id ?? '변경 없음'})`);
      await qc.invalidateQueries({ queryKey: ['entity', 'line_station', id] });
      await qc.invalidateQueries({ queryKey: ['entity', 'station', stationId] });
      onDone();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409)
        toast.error('다른 곳에서 먼저 수정했습니다. 닫았다가 다시 열어 주세요.');
      else toast.error(errorText(e));
      if (e instanceof ApiError && e.body.details)
        setErrors(Object.fromEntries(e.body.details.map((d) => [d.path ?? '_', d.message])));
    },
  });
  const onSave = () => {
    const r = entityContracts.line_station.create.safeParse(draft);
    if (!r.success) {
      setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.') || '_', i.message])));
      toast.error('입력값을 확인하세요');
      return;
    }
    setErrors({});
    save.mutate();
  };
  return (
    <div className="mt-3 border-t border-border pt-3" data-testid="ls-inline-editor">
      <FormEngine type="line_station" value={draft} onChange={setDraft} errors={errors} mode="edit" />
      <div className="mt-3 flex items-center gap-2">
        <Button size="sm" disabled={!changed.length || save.isPending} onClick={onSave} data-testid="ls-inline-save">
          {save.isPending ? '저장 중…' : `저장 (${changed.length})`}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          취소
        </Button>
        <span className="text-xs text-fg-muted">바뀐 칸만 저장합니다 — 변경 묶음 하나</span>
      </div>
    </div>
  );
}
