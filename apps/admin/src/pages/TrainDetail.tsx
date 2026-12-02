/**
 * 열차 탭(ST-37) — 상세: 운영기관 + 열차번호. 판별 운행(같은 번호가 요일마다 다르면 여럿)·원문·정차·경로·열차번호대(읽기 전용),
 * 미해석 정차의 원문 이름 별칭 제안(draft — 검수 대기), 열차 메모·관계 편집기(운영기관 변경 묶음).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import {
  codeLabel,
  type AdminStopCandidates,
  type AdminTrainDetail,
  type AdminTrainStop,
  type AdminTrainTrip,
} from '@k-raildex/contracts';
import { Badge, Button, Card, CardHeader, Dialog, Empty, Input } from '@k-raildex/ui';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { TrainNotesEditor } from '../editors/TrainNotesEditor';
import { api, ApiError, errorText, qs, type EntityResponse } from '../lib/api';
import { ProblemBadges } from './Trains';

type Obj = Record<string, unknown>;

export function TrainDetail() {
  const { operator, trainNo } = useParams({ from: '/trains/$operator/$trainNo' });
  const q = useQuery({
    queryKey: ['train', operator, trainNo],
    queryFn: () =>
      api<AdminTrainDetail>(`/v1/admin/trains/${encodeURIComponent(operator)}/${encodeURIComponent(trainNo)}`),
    retry: false,
  });
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/trains" search={{}} className="text-sm text-fg-muted hover:underline">
          열차
        </Link>
        <span className="text-fg-muted">/</span>
        <h1 className="text-lg font-bold">
          {q.data?.operator.name_ko ?? operator} {trainNo}
        </h1>
        <Link
          to="/data/$type/$id"
          params={{ type: 'operator', id: operator }}
          search={{}}
          className="text-xs text-fg-muted hover:underline"
        >
          {operator}
        </Link>
      </div>
      {q.isLoading ? (
        <Empty>불러오는 중…</Empty>
      ) : q.error && !(q.error instanceof ApiError && q.error.status === 404) ? (
        <Empty>{errorText(q.error)}</Empty>
      ) : !q.data ? (
        <Empty>이 열차번호의 운행이 없습니다(메모·관계만 적을 수 있음)</Empty>
      ) : (
        q.data.editions.map((e) => (
          <Card key={e.edition.id}>
            <CardHeader
              title={
                <>
                  {e.edition.title} — {e.edition.valid_from}~{e.edition.valid_to ?? ''}
                  <span className="ml-2 text-xs font-normal text-fg-muted">
                    {e.edition.id} ·{' '}
                    {e.edition.state === 'current' ? '현재 판' : e.edition.state === 'past' ? '지난 판' : '다음 판'} ·
                    출처 {e.edition.source_id}
                  </span>
                </>
              }
            />
            <div className="flex flex-col gap-4 p-4">
              {e.trips.map((t) => (
                <TripCard key={t.trip_id} trip={t} />
              ))}
            </div>
          </Card>
        ))
      )}
      <NotesCard operatorId={operator} trainNo={trainNo} />
    </div>
  );
}

function TripCard({ trip: t }: { trip: AdminTrainTrip }) {
  return (
    <div className="rounded border border-border p-3 text-sm" data-testid="train-trip">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Badge>{t.days_label}</Badge>
        <span className="text-xs text-fg-muted">원문 요일 "{t.days_raw}"</span>
        <Badge tone="neutral">{codeLabel('runType', t.run_type)}</Badge>
        <ProblemBadges p={t.problems} />
      </div>
      <dl className="mb-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs md:grid-cols-3">
        <Item k="등급">{t.train_class?.name_ko ?? '—'}</Item>
        <Item k="차량 형식">{t.rolling_stock_model?.name_ko ?? '—'}</Item>
        <Item k="방향(운행 노선 기준)">{codeLabel('direction', t.direction)}</Item>
        <Item k="주 운행 노선">
          {t.service ? (
            <Link to="/data/$type/$id" params={{ type: 'service', id: t.service.id }} search={{}} className="underline">
              {t.service.name_ko}
            </Link>
          ) : (
            <span className="text-danger">미배정</span>
          )}
        </Item>
        <Item k="경유 운행 노선">{t.via_services.map((v) => v.name_ko).join(', ') || '—'}</Item>
        <Item k="원문 기점→종점">
          {t.origin_raw ?? '—'} → {t.dest_raw ?? '—'}
        </Item>
        <Item k="기점→종점">
          {t.origin_name ?? '?'} → {t.dest_name ?? '?'} ({t.first_time ?? '—'}~{t.last_time ?? '—'})
        </Item>
        <Item k="메모(원문)">{t.note ?? '—'}</Item>
        <Item k="자료 위치">{t.source_ref ?? '—'}</Item>
        <Item k="열차번호대">
          {t.number_ranges.length
            ? t.number_ranges.map((r) => (
                <Link
                  key={r.id}
                  to="/data/$type/$id"
                  params={{ type: 'train-number-range', id: r.id }}
                  search={{}}
                  className="mr-2 underline"
                >
                  {r.code_prefix ?? ''}
                  {r.range_from}~{r.range_to}
                  {r.route_text ? ` ${r.route_text}` : ''}
                </Link>
              ))
            : '—'}
        </Item>
        <Item k="경로">
          {t.path
            ? t.path.lines.map((l) => l.name_ko).join(' > ') +
              (t.path.changes.length
                ? ` (바뀌는 자리: ${t.path.changes.map((c) => `${c.from.name_ko}~${c.to.name_ko}`).join(', ')})`
                : '')
            : '—'}
        </Item>
        {t.special_days.length ? (
          <Item k="특수일">{t.special_days.map((d) => codeLabel('specialDay', d)).join(', ')}</Item>
        ) : null}
      </dl>
      <table className="w-full text-xs">
        <thead className="text-left text-fg-muted">
          <tr>
            <th className="px-2 py-1">#</th>
            <th className="px-2 py-1">원문 역명</th>
            <th className="px-2 py-1">정거장</th>
            <th className="px-2 py-1">도착</th>
            <th className="px-2 py-1">출발</th>
            <th className="px-2 py-1">정차</th>
          </tr>
        </thead>
        <tbody>
          {t.stops.map((s) => (
            <tr key={s.seq} className="border-t border-border">
              <td className="px-2 py-1 text-fg-muted">{s.seq}</td>
              <td className="px-2 py-1">{s.raw_name}</td>
              <td className="px-2 py-1">
                {s.line_station_id ? (
                  <Link
                    to="/data/$type/$id"
                    params={{ type: 'line-station', id: s.line_station_id }}
                    search={{}}
                    className="hover:underline"
                  >
                    {s.station?.name_ko ?? s.line_station_id}
                    <span className="ml-1 text-fg-muted">{s.line?.name_ko}</span>
                  </Link>
                ) : (
                  <UnresolvedStop tripId={t.trip_id} stop={s} />
                )}
              </td>
              <td className="px-2 py-1 font-mono">{s.arr_time ?? ''}</td>
              <td className="px-2 py-1 font-mono">{s.dep_time ?? ''}</td>
              <td className="px-2 py-1">{s.stops ? '정차' : '통과'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Item({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 text-fg-muted">{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** 미해석 정차 — [원문 이름 별칭 제안]: 정거장을 골라 draft 변경 묶음을 낸다 */
function UnresolvedStop({ tripId, stop }: { tripId: string; stop: AdminTrainStop }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const qc = useQueryClient();
  const cand = useQuery({
    queryKey: ['stop-candidates', tripId, stop.seq, applied],
    enabled: open,
    queryFn: () =>
      api<AdminStopCandidates>(
        `/v1/admin/trains/stop-candidates${qs({ trip_id: tripId, seq: stop.seq, q: applied || undefined })}`,
      ),
  });
  const m = useMutation({
    mutationFn: () =>
      api<{ changeset_id: string }>('/v1/admin/trains/stop-alias', {
        method: 'POST',
        json: { trip_id: tripId, seq: stop.seq, line_station_id: picked },
      }),
    onSuccess: async (r) => {
      toast.success(`별칭 제안을 검수 대기로 냈습니다(${r.changeset_id})`);
      setOpen(false);
      await qc.invalidateQueries({ queryKey: ['train'] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone="danger">미해석</Badge>
      {stop.pending_aliases.map((p) => (
        <Link key={p.changeset_id} to="/changesets/$id" params={{ id: p.changeset_id }} className="underline">
          <Badge tone="warn">제안 대기 → {p.line_station_id}</Badge>
        </Link>
      ))}
      <Button size="sm" variant="outline" className="h-6 text-xs" onClick={() => setOpen(true)}>
        원문 이름 별칭 제안
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={`"${stop.raw_name}" 을 정거장 원문 이름으로`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              취소
            </Button>
            <Button disabled={!picked || m.isPending} onClick={() => m.mutate()}>
              {m.isPending ? '제출 중…' : '검수 대기로 제안'}
            </Button>
          </>
        }
      >
        <p className="mb-2 text-xs text-fg-muted">
          고른 정거장에 별칭(종류 원문 이름, 출처 = 판의 출처 {cand.data?.source_id ?? ''})을 더하는 변경 묶음을 draft
          로 냅니다. 변경 묶음 화면에서 승인해야 반영됩니다. 후보 = 이 열차 운행 노선의 철도 노선 위 정거장(이름 유사순)
          — 없으면 이름으로 찾으세요.
        </p>
        <form
          className="mb-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(search.trim());
          }}
        >
          <Input
            className="h-8"
            placeholder="정거장 이름으로 찾기(모든 노선)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button type="submit" variant="secondary" className="h-8">
            찾기
          </Button>
        </form>
        <div className="max-h-80 overflow-y-auto">
          {cand.isLoading ? (
            <Empty>불러오는 중…</Empty>
          ) : !cand.data?.items.length ? (
            <Empty>후보 없음</Empty>
          ) : (
            cand.data.items.map((c) => (
              <label
                key={c.line_station_id}
                className="flex cursor-pointer items-center gap-2 border-t border-border px-1 py-1 text-xs"
              >
                <input
                  type="radio"
                  name={`cand-${tripId}-${stop.seq}`}
                  checked={picked === c.line_station_id}
                  onChange={() => setPicked(c.line_station_id)}
                />
                <span className="font-medium">{c.station.name_ko}</span>
                <span className="text-fg-muted">{c.line.name_ko}</span>
                <code className="text-fg-muted">{c.line_station_id}</code>
                {c.aliases.length ? <span className="text-fg-muted">별칭 {c.aliases.join(', ')}</span> : null}
                <span className="ml-auto text-fg-muted">{c.score.toFixed(2)}</span>
              </label>
            ))
          )}
        </div>
      </Dialog>
    </span>
  );
}

/** 열차 메모·관계(이 열차번호만) — 운영기관 레코드의 배열을 통째로 PATCH(다른 열차번호 항목은 그대로) */
function NotesCard({ operatorId, trainNo }: { operatorId: string; trainNo: string }) {
  const qc = useQueryClient();
  const path = `/v1/admin/operator/${encodeURIComponent(operatorId)}`;
  const op = useQuery({ queryKey: ['entity', 'operator', operatorId], queryFn: () => api<EntityResponse<Obj>>(path) });
  const [draft, setDraft] = useState<{ train_notes: Obj[]; train_relations: Obj[] } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (op.data)
      setDraft({
        train_notes: (op.data.data.train_notes as Obj[] | undefined) ?? [],
        train_relations: (op.data.data.train_relations as Obj[] | undefined) ?? [],
      });
  }, [op.data]);
  const dirty =
    !!draft &&
    !!op.data &&
    (JSON.stringify(draft.train_notes) !== JSON.stringify(op.data.data.train_notes ?? []) ||
      JSON.stringify(draft.train_relations) !== JSON.stringify(op.data.data.train_relations ?? []));
  const save = useMutation({
    mutationFn: () =>
      api(`${path}${qs({ rationale: `열차 ${trainNo} 메모·관계` })}`, {
        method: 'PATCH',
        ifMatch: op.data!.version,
        json: draft,
      }),
    onSuccess: async () => {
      toast.success('저장했습니다');
      setErrors({});
      await qc.invalidateQueries({ queryKey: ['entity', 'operator', operatorId] });
      await qc.invalidateQueries({ queryKey: ['train'] });
      await qc.invalidateQueries({ queryKey: ['trains'] });
    },
    onError: (e) => {
      toast.error(errorText(e));
      if (e instanceof ApiError)
        setErrors(Object.fromEntries((e.body.details ?? []).map((d) => [d.path ?? '_', d.message])));
    },
  });
  return (
    <Card>
      <CardHeader
        title={
          <>
            열차 메모 · 관계
            <span className="ml-2 text-xs font-normal text-fg-muted">
              출처가 있는 사실만(첫·마지막 운행, 중련·분할·병결). 저장하면 운영기관 변경 묶음으로 바로 반영됩니다
            </span>
          </>
        }
      />
      <div className="flex flex-col gap-3 p-4">
        {!draft ? (
          <Empty>{op.error ? errorText(op.error) : '불러오는 중…'}</Empty>
        ) : (
          <>
            <TrainNotesEditor
              trainNo={trainNo}
              notes={draft.train_notes}
              relations={draft.train_relations}
              errors={errors}
              onChange={(p) => setDraft({ ...draft, ...(p as Partial<typeof draft>) })}
            />
            <div>
              <Button disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
                {save.isPending ? '저장 중…' : '저장'}
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
