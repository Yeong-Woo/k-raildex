/**
 * 계획 계보(0009 PL — docs/design/plan-lineage-redesign.md 3절): 상위 계획 종류(국가철도망 등) 하나의 반영 항목을 회차별 열에 놓고
 * 계보 간선으로 잇는다. 실선 = 저장 간선(분할·통합 — 항목 화면의 "앞 회차 항목"), 점선 = 같은 사업의 이월(자동 계산).
 * 묶음 = 간선으로 이어진 항목들. 보기 두 가지: 묶음별(카드, 30개씩) · 전체 한 장(모든 묶음을 띠로 쌓은 그림 하나, 전체 화면 가능).
 * 읽기 전용 — 고치기는 항목·사업 화면에서(변경 묶음).
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { codeLabel, type AdminPlanLineage } from '@k-raildex/contracts';
import { Badge, Button, Card, Empty, Input, Select } from '@k-raildex/ui';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, errorText, qs } from '../lib/api';
import { groupMatches, lineageGroups, type LineageGroup } from '../lib/plan-lineage';

export interface PlanLineageSearch {
  kind?: string;
  q?: string;
  /** 묶음별 보기에서 모든 묶음(기본은 분할·통합이 있는 묶음만 — 찾기 중에는 맞는 묶음 전부) */
  all?: boolean;
  /** whole = 전체 한 장 */
  view?: 'whole';
}

const PAGE = 30;
const PALETTE = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#dc2626', '#0891b2', '#65a30d', '#db2777'];

type Item = AdminPlanLineage['items'][number];
type Programs = AdminPlanLineage['programs'];

/** 찾기 강조: 항목 자체(구간·사업명 표기·id)가 맞는 카드, 사업 이름에 맞거나 사업 id 를 그대로 찾을 때 그 사업의 카드 */
function itemHit(i: Item, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return false;
  return (
    (i.section ?? '').toLowerCase().includes(t) ||
    (i.title ?? '').toLowerCase().includes(t) ||
    i.id.toLowerCase() === t ||
    i.plans.some((p) => p.id.toLowerCase() === t || p.name_ko.toLowerCase().includes(t))
  );
}

export function PlanLineage() {
  const search = useSearch({ from: '/plan-lineage' });
  const navigate = useNavigate({ from: '/plan-lineage' });
  const set = (patch: Partial<PlanLineageSearch>) => void navigate({ search: { ...search, ...patch } });
  const kind = search.kind ?? 'national_rail';
  const whole = search.view === 'whole';
  const [q, setQ] = useState(search.q ?? '');
  const [shown, setShown] = useState(PAGE);
  const data = useQuery({
    queryKey: ['plan-lineage', kind],
    queryFn: () => api<AdminPlanLineage>(`/v1/admin/plan-lineage${qs({ kind })}`),
    staleTime: 30_000,
  });
  const groups = useMemo(() => (data.data ? lineageGroups(data.data.items, data.data.edges) : []), [data.data]);
  const query = search.q ?? '';
  const visible = groups.filter((g) => (query ? groupMatches(g, query) : search.all || g.stored > 0));
  const storedTotal = data.data?.edges.filter((e) => e.basis === 'stored').length ?? 0;
  const hits = whole ? groups.filter((g) => groupMatches(g, query) && query).length : visible.length;

  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-lg font-bold">계획 계보</h1>
      <p className="text-xs text-fg-muted">
        상위 계획 문서의 반영 항목을 회차별로 놓고 잇는다. <b>실선</b> = 분할·통합(다른 사업 사이 — 항목의 &quot;앞 회차
        항목&quot;), <b>점선</b> = 같은 사업이 뒤 회차에 다시 실림(계보 이월·재등장 — 자동 계산). 카드 왼쪽 색은 사업.
        카드의 분류 배지는 원문 구분(신규·이월·기시행·추가검토 — 이월 = 원문 &quot;*&quot;)이고 계보 계산과 다를 수
        있다. 고치기는 항목·사업 화면에서.
      </p>
      <Card className="flex flex-wrap items-end gap-2 p-3 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-fg-muted">상위 계획 종류</span>
          <Select className="h-8 w-56" value={kind} onChange={(e) => set({ kind: e.target.value, q: undefined })}>
            {(data.data?.kinds ?? [kind]).map((k) => (
              <option key={k} value={k}>
                {codeLabel('planProgramKind', k as never)}
              </option>
            ))}
          </Select>
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-fg-muted">보기</span>
          <div className="flex gap-1">
            <Button
              size="sm"
              variant={whole ? 'outline' : 'default'}
              onClick={() => set({ view: undefined })}
              data-testid="lineage-view-groups"
            >
              묶음별
            </Button>
            <Button
              size="sm"
              variant={whole ? 'default' : 'outline'}
              onClick={() => set({ view: 'whole' })}
              data-testid="lineage-view-whole"
            >
              전체 한 장
            </Button>
          </div>
        </div>
        <form
          className="flex flex-col gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            setShown(PAGE);
            set({ q: q.trim() || undefined });
          }}
        >
          <span className="text-xs text-fg-muted">찾기(사업·구간·id) — Enter</span>
          <Input
            className="h-8 w-72"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="여주~원주, plan-…, pi-…"
            data-testid="lineage-q"
          />
        </form>
        {query ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setQ('');
              set({ q: undefined });
            }}
          >
            찾기 지우기
          </Button>
        ) : null}
        {!whole ? (
          <label className="flex items-center gap-1 pb-1 text-xs">
            <input
              type="checkbox"
              checked={!!search.all}
              disabled={!!query}
              onChange={(e) => {
                setShown(PAGE);
                set({ all: e.target.checked || undefined });
              }}
            />
            분할·통합이 없는 묶음도 보기
          </label>
        ) : null}
        {data.data ? (
          <span className="ml-auto pb-1 text-xs text-fg-muted" data-testid="lineage-summary">
            항목 {data.data.items.length} · 분할·통합 간선 {storedTotal} · 묶음 {groups.length}(분할·통합 있는 묶음{' '}
            {groups.filter((g) => g.stored > 0).length})
            {whole ? (query ? ` · 찾은 묶음 ${hits}` : '') : ` · 보이는 묶음 ${visible.length}`}
          </span>
        ) : null}
      </Card>
      {data.isLoading ? <Empty>불러오는 중…</Empty> : null}
      {data.error ? <Empty>{errorText(data.error)}</Empty> : null}
      {data.data && whole ? <WholeView groups={groups} programs={data.data.programs} query={query} /> : null}
      {data.data && !whole && visible.length === 0 ? <Empty>보일 묶음이 없음</Empty> : null}
      {data.data && !whole
        ? visible.slice(0, shown).map((g) => (
            <Card key={g.key} className="overflow-x-auto p-3" data-testid="lineage-group">
              <GroupHead group={g} />
              <LineageGraph groups={[g]} programs={data.data.programs} query={query} />
            </Card>
          ))
        : null}
      {!whole && visible.length > shown ? (
        <button className="self-start text-sm text-accent underline" onClick={() => setShown((n) => n + PAGE)}>
          묶음 {Math.min(PAGE, visible.length - shown)}개 더 보기({visible.length - shown}개 남음)
        </button>
      ) : null}
    </div>
  );
}

/** 전체 한 장: 모든 묶음을 띠로 쌓은 그림 하나. 찾기 = 맞는 카드 강조·나머지 묶음 흐리게·결과 사이 이동. 전체 화면 */
function WholeView({ groups, programs, query }: { groups: LineageGroup[]; programs: Programs; query: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [at, setAt] = useState(0);
  const hitIds = useMemo(
    () => (query ? groups.flatMap((g) => g.items.filter((i) => itemHit(i, query)).map((i) => i.id)) : []),
    [groups, query],
  );
  useEffect(() => setAt(0), [query]);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === wrap.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const go = (n: number) => {
    if (!hitIds.length) return;
    const k = (n + hitIds.length) % hitIds.length;
    setAt(k);
    wrap.current
      ?.querySelector(`[data-item="${CSS.escape(hitIds[k]!)}"]`)
      ?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  };
  // 찾기를 바꾸면 첫 결과로
  useEffect(() => {
    if (hitIds.length) requestAnimationFrame(() => go(0));
  }, [hitIds]);

  return (
    <div
      ref={wrap}
      className={`flex flex-col gap-2 bg-bg ${full ? 'p-3' : ''}`}
      data-testid="lineage-whole"
      style={full ? { overflow: 'hidden' } : undefined}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button
          size="sm"
          variant="outline"
          onClick={() => (full ? void document.exitFullscreen() : void wrap.current?.requestFullscreen())}
          data-testid="lineage-fullscreen"
        >
          {full ? '전체 화면 끝내기(Esc)' : '전체 화면'}
        </Button>
        {query ? (
          <>
            <span className="text-fg-muted">
              「{query}」 맞는 항목 {hitIds.length}
              {hitIds.length ? ` · ${at + 1}번째` : ''}
            </span>
            <Button size="sm" variant="outline" disabled={!hitIds.length} onClick={() => go(at - 1)}>
              ← 이전
            </Button>
            <Button size="sm" variant="outline" disabled={!hitIds.length} onClick={() => go(at + 1)}>
              다음 →
            </Button>
          </>
        ) : (
          <span className="text-fg-muted">
            묶음 {groups.length}개 — 분할·통합이 있는 묶음이 위에, 띠 사이 가는 선이 묶음 경계
          </span>
        )}
      </div>
      <Card className="overflow-auto p-3" style={{ maxHeight: full ? 'calc(100vh - 4rem)' : 'calc(100vh - 16rem)' }}>
        <LineageGraph groups={groups} programs={programs} query={query} dimOthers current={hitIds[at]} />
      </Card>
    </div>
  );
}

function GroupHead({ group }: { group: LineageGroup }) {
  const color = planColors(group);
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
      {group.stored ? <Badge tone="info">분할·통합 {group.stored}</Badge> : <Badge>같은 사업 이어짐만</Badge>}
      {group.planIds.map((id) => {
        const p = group.items.flatMap((i) => i.plans).find((x) => x.id === id);
        return (
          <Link
            key={id}
            to="/data/$type/$id"
            params={{ type: 'plan', id }}
            search={{}}
            className="inline-flex items-center gap-1 hover:underline"
          >
            <span className="inline-block size-2 rounded-full" style={{ background: color.get(id) }} />
            {p?.name_ko ?? id}
          </Link>
        );
      })}
    </div>
  );
}

const planColors = (g: LineageGroup) => new Map(g.planIds.map((id, i) => [id, PALETTE[i % PALETTE.length]!]));

/**
 * 묶음 띠(하나 이상)를 회차 열 격자에 그리고 SVG 로 잇는다. 띠마다 한 행 — 칸 안에 그 회차 항목 카드를 쌓는다.
 * 여러 띠(전체 한 장)는 띠 머리(사업 이름)를 카드 위에 작게 붙인다.
 */
function LineageGraph({
  groups,
  programs,
  query,
  dimOthers = false,
  current,
}: {
  groups: LineageGroup[];
  programs: Programs;
  query: string;
  dimOthers?: boolean;
  current?: string | undefined;
}) {
  const box = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, HTMLDivElement>());
  const [paths, setPaths] = useState<{ d: string; stored: boolean; key: string }[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const rounds = [...new Set(groups.flatMap((g) => g.items.map((i) => i.round)))].sort((a, b) => a - b);
  const cols = programs.filter((p) => rounds.includes(p.round));
  const many = groups.length > 1;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const draw = () => {
      const base = el.getBoundingClientRect();
      const out: { d: string; stored: boolean; key: string }[] = [];
      for (const g of groups)
        for (const e of g.edges) {
          const a = cards.current.get(e.from)?.getBoundingClientRect();
          const b = cards.current.get(e.to)?.getBoundingClientRect();
          if (!a || !b) continue;
          const x1 = a.right - base.left;
          const y1 = a.top + a.height / 2 - base.top;
          const x2 = b.left - base.left;
          const y2 = b.top + b.height / 2 - base.top;
          const dx = Math.max(24, (x2 - x1) / 2);
          out.push({
            d: `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`,
            stored: e.basis === 'stored',
            key: `${e.from}>${e.to}`,
          });
        }
      setPaths(out);
      setSize({ w: el.scrollWidth, h: el.scrollHeight });
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
  }, [groups]);

  return (
    <div
      ref={box}
      className="relative grid gap-x-12"
      style={{ gridTemplateColumns: `repeat(${cols.length}, 13rem)`, minWidth: cols.length * 260 }}
    >
      <svg className="pointer-events-none absolute left-0 top-0" width={size.w} height={size.h} aria-hidden="true">
        {paths.map((p) => (
          <path
            key={p.key}
            d={p.d}
            fill="none"
            stroke={p.stored ? 'var(--color-accent, #2563eb)' : 'var(--color-fg-muted, #94a3b8)'}
            strokeWidth={p.stored ? 2 : 1.25}
            strokeDasharray={p.stored ? undefined : '4 3'}
          />
        ))}
      </svg>
      {cols.map((c) => (
        <Link
          key={c.id}
          to="/data/$type/$id"
          params={{ type: 'plan-program', id: c.id }}
          search={{}}
          className={`pb-1 text-xs font-semibold text-fg-muted hover:underline ${many ? 'sticky z-10' : ''}`}
          // 묶음이 여럿이면 회차 머리를 고정한다 — 카드(p-3) 안쪽 여백까지 덮어 아래 카드가 비치지 않게
          style={
            many ? { top: '-0.75rem', paddingTop: '0.75rem', background: 'var(--color-bg-elevated, #fff)' } : undefined
          }
        >
          {c.short ?? c.name_ko}
        </Link>
      ))}
      {groups.map((g) => {
        const color = planColors(g);
        const dim = dimOthers && !!query && !groupMatches(g, query);
        return cols.map((c, ci) => (
          <div
            key={`${g.key}:${c.id}`}
            className={`flex flex-col gap-2 py-2 ${many ? 'border-t border-border' : ''} ${dim ? 'opacity-30' : ''}`}
          >
            {many && ci === 0 ? (
              <div className="truncate text-[11px] text-fg-muted" title={g.planIds.join(', ')}>
                {g.stored ? '◆ ' : ''}
                {[...new Set(g.items.flatMap((i) => i.plans.map((p) => p.name_ko)))].slice(0, 3).join(' · ')}
              </div>
            ) : null}
            {g.items
              .filter((i) => i.program_id === c.id)
              .map((i) => (
                <ItemCard
                  key={i.id}
                  item={i}
                  color={color.get(i.plans[0]?.id ?? '') ?? '#94a3b8'}
                  hit={itemHit(i, query)}
                  current={current === i.id}
                  setRef={(el) => {
                    if (el) cards.current.set(i.id, el);
                    else cards.current.delete(i.id);
                  }}
                />
              ))}
          </div>
        ));
      })}
    </div>
  );
}

function ItemCard({
  item: i,
  color,
  hit,
  current,
  setRef,
}: {
  item: Item;
  color: string;
  hit: boolean;
  current: boolean;
  setRef: (el: HTMLDivElement | null) => void;
}) {
  return (
    <div
      ref={setRef}
      data-item={i.id}
      className={`relative rounded border bg-bg-elevated p-2 text-xs ${hit ? 'ring-2 ring-accent' : ''} ${current ? 'ring-4' : ''}`}
      style={{ borderLeft: `4px solid ${color}` }}
      data-testid="lineage-item"
    >
      <div className="flex items-center gap-1">
        <Badge
          tone={
            i.class === 'review'
              ? 'warn'
              : i.class === 'continued'
                ? 'neutral'
                : i.class === 'carried'
                  ? 'info'
                  : 'good'
          }
        >
          {codeLabel('planRefClass', i.class)}
        </Badge>
        {i.lineage && i.lineage !== 'first' ? (
          <span className="text-fg-muted">계보 {codeLabel('planItemLineage', i.lineage)}</span>
        ) : null}
      </div>
      <Link
        to="/data/$type/$id"
        params={{ type: 'plan-item', id: i.id }}
        search={{}}
        className="mt-1 block font-medium hover:underline"
        title={`${i.id}\n사업: ${i.plans.map((p) => p.name_ko).join(', ')}`}
      >
        {i.title ?? i.section ?? i.id}
      </Link>
      {i.content ? <div className="text-fg-muted">{i.content}</div> : null}
      {i.plans.length > 1 ? (
        <div className="mt-1 text-fg-muted">
          사업 {i.plans.length}: {i.plans.map((p) => p.name_ko + (p.part ? `(${p.part})` : '')).join(' · ')}
        </div>
      ) : null}
    </div>
  );
}
