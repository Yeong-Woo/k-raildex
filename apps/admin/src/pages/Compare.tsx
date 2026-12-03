/**
 * 자료 대조(docs/design/data-compare-review.md DC-1~DC-6): 외부 기준 자료(ext)와 도감 값이 엇갈린 칸을 사람이 고른다.
 * 값 종류 탭 → 줄마다 도감 값과 자료별 후보·출처. [이 값으로] = 그 값 + 그 데이터셋 출처로 변경 묶음,
 * [도감 유지] = 판정 기록(자료 값이 바뀌면 다시 오른다), [직접 입력] = 값과 출처를 손으로. 여러 줄을 골라 한꺼번에도.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { codeLabel, codes, type CompareItem, type CompareList } from '@k-raildex/contracts';
import { Badge, Button, Card, CardHeader, cn, Empty, Input } from '@k-raildex/ui';
import { toast } from 'sonner';
import { api, errorText, qs } from '../lib/api';
import { toSlug } from '../lib/entity-types';

const LIMIT = 50;
type Kind = (typeof codes.compareKind.values)[number];
type Pick = {
  kind: string;
  target_type: string;
  target_id: string;
  field: string;
  value: string;
  source_id: string;
  locator?: string | null;
};

const keyOf = (it: CompareItem) => `${it.kind}|${it.target_type}|${it.target_id}|${it.field}`;
const ident = (it: CompareItem) => ({
  kind: it.kind,
  target_type: it.target_type,
  target_id: it.target_id,
  field: it.field,
});

export function Compare() {
  const search = useSearch({ from: '/compare' });
  const navigate = useNavigate({ from: '/compare' });
  const qc = useQueryClient();
  const kind: Kind = (search.kind as Kind | undefined) ?? 'address';
  const offset = search.offset ?? 0;
  const [q, setQ] = useState(search.q ?? '');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const data = useQuery({
    queryKey: ['compare', kind, search.q ?? '', offset],
    queryFn: () => api<CompareList>(`/v1/admin/compare${qs({ kind, q: search.q, limit: LIMIT, offset })}`),
  });
  const done = () => {
    setSel(new Set());
    void qc.invalidateQueries({ queryKey: ['compare'] });
  };
  const pick = useMutation({
    mutationFn: (picks: Pick[]) =>
      api<{ changeset_id: string }>('/v1/admin/compare/pick', { method: 'POST', json: { picks } }),
    onSuccess: (r) => {
      toast.success(`반영함 — 변경 묶음 ${r.changeset_id}`);
      done();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const keep = useMutation({
    mutationFn: (items: CompareItem[]) =>
      api<{ kept: number }>('/v1/admin/compare/keep', {
        method: 'POST',
        json: { items: items.map((it) => ({ ...ident(it), candidates_sha: it.candidates_sha })) },
      }),
    onSuccess: (r) => {
      toast.success(`도감 값 유지 ${r.kept}칸`);
      done();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const items = data.data?.items ?? [];
  const chosen = items.filter((it) => sel.has(keyOf(it)));
  const first = (it: CompareItem) => it.candidates.find((c) => c.source_id) ?? null;
  const busy = pick.isPending || keep.isPending;

  return (
    <div className="flex flex-col gap-3" data-testid="compare-page">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-lg font-semibold">자료 대조</h1>
        <p className="text-sm text-fg-muted">
          외부 기준 자료와 도감 값이 엇갈린 칸입니다. 고르면 그 값과 자료 출처로 변경 묶음이 되고, 도감 유지는 자료 값이
          바뀔 때까지 목록에서 빠집니다.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="값 종류">
        {codes.compareKind.values.map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={k === kind}
            onClick={() => {
              setSel(new Set());
              void navigate({ search: { kind: k, q: search.q } });
            }}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm',
              k === kind ? 'bg-primary text-primary-fg' : 'bg-muted text-fg hover:bg-muted/70',
            )}
          >
            {codeLabel('compareKind', k)} <span className="tabular-nums opacity-80">{data.data?.counts[k] ?? 0}</span>
          </button>
        ))}
        <form
          className="ml-auto flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            void navigate({ search: { kind, q: q || undefined } });
          }}
        >
          <Input
            className="h-8 w-56"
            placeholder="이름·id·철도 노선"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="찾기"
          />
          <Button size="sm" variant="secondary" type="submit">
            찾기
          </Button>
        </form>
      </div>
      <Card>
        <CardHeader
          title={`${codeLabel('compareKind', kind)} ${data.data?.total ?? 0}칸`}
          actions={
            <div className="flex gap-1">
              <Button
                size="sm"
                variant="secondary"
                disabled={!chosen.length || busy}
                onClick={() =>
                  pick.mutate(
                    chosen.flatMap((it) => {
                      const c = first(it);
                      return c
                        ? [{ ...ident(it), value: c.value, source_id: c.source_id!, locator: c.record_key }]
                        : [];
                    }),
                  )
                }
              >
                고른 {chosen.length}칸 — 우선순위 자료 값으로
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!chosen.length || busy}
                onClick={() => keep.mutate(chosen)}
              >
                고른 {chosen.length}칸 — 도감 유지
              </Button>
            </div>
          }
        />
        {data.isLoading ? <p className="p-4 text-sm text-fg-muted">불러오는 중…</p> : null}
        {data.isError ? <p className="p-4 text-sm text-danger">{errorText(data.error)}</p> : null}
        {data.data && !items.length ? <Empty>엇갈린 칸이 없습니다.</Empty> : null}
        {items.length ? (
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-fg-muted">
              <tr>
                <th className="w-8 px-2 py-1.5">
                  <input
                    type="checkbox"
                    aria-label="모두 고르기"
                    checked={chosen.length === items.length}
                    onChange={(e) => setSel(e.target.checked ? new Set(items.map(keyOf)) : new Set())}
                  />
                </th>
                <th className="px-2 py-1.5 text-left">개체</th>
                <th className="px-2 py-1.5 text-left">칸</th>
                <th className="px-2 py-1.5 text-left">도감 값</th>
                <th className="px-2 py-1.5 text-left">자료 값(우선순위 순)</th>
                <th className="px-2 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <Row
                  key={keyOf(it)}
                  it={it}
                  checked={sel.has(keyOf(it))}
                  busy={busy}
                  onCheck={(on) =>
                    setSel((s) => {
                      const n = new Set(s);
                      if (on) n.add(keyOf(it));
                      else n.delete(keyOf(it));
                      return n;
                    })
                  }
                  onPick={(p) => pick.mutate([p])}
                  onKeep={() => keep.mutate([it])}
                />
              ))}
            </tbody>
          </table>
        ) : null}
        {data.data && data.data.total > LIMIT ? (
          <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-2 text-xs">
            <Button
              size="sm"
              variant="ghost"
              disabled={offset === 0}
              onClick={() => void navigate({ search: { kind, q: search.q, offset: Math.max(0, offset - LIMIT) } })}
            >
              앞
            </Button>
            <span className="tabular-nums">
              {offset + 1}–{Math.min(offset + LIMIT, data.data.total)} / {data.data.total}
            </span>
            <Button
              size="sm"
              variant="ghost"
              disabled={offset + LIMIT >= data.data.total}
              onClick={() => void navigate({ search: { kind, q: search.q, offset: offset + LIMIT } })}
            >
              뒤
            </Button>
          </div>
        ) : null}
      </Card>
    </div>
  );
}

function Row({
  it,
  checked,
  busy,
  onCheck,
  onPick,
  onKeep,
}: {
  it: CompareItem;
  checked: boolean;
  busy: boolean;
  onCheck: (on: boolean) => void;
  onPick: (p: Pick) => void;
  onKeep: () => void;
}) {
  const [manual, setManual] = useState(false);
  const [value, setValue] = useState(it.ours ?? '');
  const [source, setSource] = useState(it.candidates.find((c) => c.source_id)?.source_id ?? '');
  const target = `/data/${toSlug(it.target_type)}/${encodeURIComponent(it.target_id)}`;
  return (
    <tr className="border-t border-border align-top" data-testid="compare-row">
      <td className="px-2 py-1.5 text-center">
        <input
          type="checkbox"
          aria-label={`${it.name_ko ?? it.target_id} 고르기`}
          checked={checked}
          onChange={(e) => onCheck(e.target.checked)}
        />
      </td>
      <td className="px-2 py-1.5">
        <Link to={target} className="font-medium hover:underline">
          {it.name_ko ?? it.target_id}
        </Link>
        <div className="text-xs text-fg-muted">
          {it.target_type === 'station' ? '역 그룹' : (it.line_name ?? it.line_id)} · {it.target_id}
        </div>
      </td>
      <td className="px-2 py-1.5 whitespace-nowrap">{codeLabel('compareField', it.field)}</td>
      <td className="px-2 py-1.5">{it.ours ?? <span className="text-fg-muted">(비어 있음)</span>}</td>
      <td className="px-2 py-1.5">
        <ul className="flex flex-col gap-1">
          {it.candidates.map((c) => (
            <li key={`${c.dataset_id}|${c.record_key}`} className="flex flex-wrap items-center gap-1.5">
              <span className={cn(c.status === 'same' && 'text-fg-muted')}>{c.value}</span>
              {c.distance_m !== null ? <Badge>{c.distance_m}m</Badge> : null}
              {c.status === 'same' ? <Badge>도감과 같음</Badge> : null}
              <span className="text-xs text-fg-muted" title={c.record_key}>
                {c.dataset_name ?? c.dataset_id}
              </span>
              {c.source_id && c.status !== 'same' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-xs"
                  disabled={busy}
                  onClick={() =>
                    onPick({ ...ident(it), value: c.value, source_id: c.source_id!, locator: c.record_key })
                  }
                >
                  이 값으로
                </Button>
              ) : null}
              {!c.source_id ? <span className="text-xs text-warn">출처 없는 자료</span> : null}
            </li>
          ))}
        </ul>
        {manual ? (
          <form
            className="mt-1 flex flex-wrap gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (value && source) onPick({ ...ident(it), value, source_id: source });
            }}
          >
            <Input
              className="h-7 w-64 text-xs"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-label="직접 입력 값"
            />
            <Input
              className="h-7 w-56 text-xs"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              aria-label="출처 id"
              placeholder="src-…"
            />
            <Button size="sm" className="h-7 text-xs" type="submit" disabled={busy || !value || !source}>
              저장
            </Button>
          </form>
        ) : null}
      </td>
      <td className="px-2 py-1.5 whitespace-nowrap">
        <div className="flex flex-col gap-1">
          <Button size="sm" variant="secondary" className="h-7 text-xs" disabled={busy} onClick={onKeep}>
            도감 유지
          </Button>
          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setManual((m) => !m)}>
            직접 입력
          </Button>
        </div>
      </td>
    </tr>
  );
}
