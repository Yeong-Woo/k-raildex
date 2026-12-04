/** 개체 목록(FR-ADM-010~014): 검색·상태·검수 필터, 서버 페이지네이션, URL 상태 */
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { codeLabel, codes, ENTITY_PRESETS, entityUiMeta, isCode, type EntityType } from '@k-raildex/contracts';
import { Badge, Button, Card, Empty, Input, Select } from '@k-raildex/ui';
import { Plus } from 'lucide-react';
import { api, qs } from '../lib/api';
import { fromSlug } from '../lib/entity-types';
import { LIST_FILTERS, ListFilters, MultiRefFilter } from './ListFilters';
import { PlanSheet } from '../sheet/PlanSheet';
import { INFO_HEADERS, InfoCells } from './ListInfo';
import { ReviewTag, type ReviewIssue, type ReviewListItem, type ReviewType } from '../map/ReviewPicker';
import type { ListSearch } from '../router';

interface ListItem {
  id: string;
  name_ko: string | null;
  name_en: string | null;
  status: string | null;
  stage: string | null;
  review_status: string | null;
  version: number;
  updated_at: string;
  deleted_at: string | null;
  /** 한눈에 보기 열(2026-11-29, 역 그룹·정거장·철도 노선·운행 노선·시설·계획 — ListInfo.tsx) */
  info?: Record<string, unknown>;
}

/** 품질 규칙(점검) 열이 있는 종류 = GET /v1/admin/quality/entities/:type */
const REVIEW_TYPES: readonly string[] = ['station', 'line', 'plan', 'facility'] satisfies ReviewType[];

const LIMIT = 50;

export function EntityList() {
  const { type: slug } = useParams({ from: '/data/$type' });
  const search = useSearch({ from: '/data/$type' });
  const navigate = useNavigate({ from: '/data/$type' });
  const type = fromSlug(slug);
  const [q, setQ] = useState(search.q ?? '');
  const extra: Record<string, string | undefined> = {};
  for (const d of (type && LIST_FILTERS[type]) || []) {
    const v = search[d.key];
    if (typeof v === 'string') extra[d.key] = v;
  }
  // 계획 사업 [표로 보기](엑셀식 표 — 상위 계획 여러 개 고르기만 반영, docs/design/plan-program-page.md 5b절)
  const sheet = type === 'plan' && search.view === 'sheet';
  const query = useQuery({
    queryKey: ['list', type, search],
    enabled: !!type && !sheet,
    queryFn: () =>
      api<{ items: ListItem[]; total: number }>(
        `/v1/admin/${slug}${qs({ ...extra, q: search.q, status: search.status, review_status: search.review_status, sort: search.sort, offset: search.offset ?? 0, limit: LIMIT })}`,
      ),
  });
  const review = useQuery({
    queryKey: ['quality', 'entities', type],
    enabled: !!type && REVIEW_TYPES.includes(type),
    staleTime: 30_000,
    queryFn: () => api<{ items: ReviewListItem[] }>(`/v1/admin/quality/entities/${type}`),
  });
  const issues = new Map((review.data?.items ?? []).map((r) => [r.id, r.issues]));
  if (!type) return <Empty>알 수 없는 개체 종류</Empty>;
  const infoHeaders = INFO_HEADERS[type] ?? [];
  const hasReview = REVIEW_TYPES.includes(type);
  const meta = entityUiMeta[type];
  const offset = search.offset ?? 0;
  const total = query.data?.total ?? 0;
  // 계획 = 현재 단계, 반영 항목 = 분류(신규·이월·기시행·추가검토 — 원문 표기, 0011), 그 밖 = 상태
  const statusDomain = type === 'plan' ? 'planStage' : type === 'plan_item' ? 'planItemGroup' : 'status';
  const statusLabel = type === 'plan' ? '단계' : type === 'plan_item' ? '분류' : '상태';

  /** 열 제목 정렬(품질 검토 A-8): 누를 때마다 오름차순 → 내림차순 → 기본 순서 */
  const sortTh = (field: string, label: string) => {
    const dir = search.sort === field ? 'asc' : search.sort === `-${field}` ? 'desc' : null;
    const next = dir === null ? field : dir === 'asc' ? `-${field}` : undefined;
    return (
      <th
        key={field}
        className="px-3 py-2"
        aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1 hover:text-fg"
          title={`${label} 기준 정렬`}
          onClick={() => void navigate({ search: { ...search, sort: next, offset: undefined } })}
        >
          {label}
          <span aria-hidden="true">{dir === 'asc' ? '▲' : dir === 'desc' ? '▼' : '↕'}</span>
        </button>
      </th>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h1 className="text-lg font-bold">{meta.label}</h1>
        {sheet ? null : <span className="text-sm text-fg-muted">{total.toLocaleString()}건</span>}
        {type === 'plan' ? (
          <span className="ml-2 inline-flex overflow-hidden rounded-md border border-border text-sm" role="group">
            <button
              type="button"
              className={`px-2 py-1 ${sheet ? '' : 'bg-accent-soft text-accent-soft-fg'}`}
              aria-pressed={!sheet}
              onClick={() => void navigate({ search: { ...search, view: undefined } })}
            >
              목록
            </button>
            <button
              type="button"
              className={`border-l border-border px-2 py-1 ${sheet ? 'bg-accent-soft text-accent-soft-fg' : ''}`}
              aria-pressed={sheet}
              data-testid="plan-sheet-toggle"
              onClick={() => void navigate({ search: { ...search, view: 'sheet', offset: undefined } })}
            >
              표로 보기
            </button>
          </span>
        ) : null}
        <span className="ml-auto" />
        {(ENTITY_PRESETS[type] ?? []).map((p) => (
          <Link
            key={p.key}
            to="/data/$type/$id"
            params={{ type: slug, id: 'new' }}
            search={{ preset: p.key }}
            title={p.description}
            data-testid={`preset-${p.key}`}
          >
            <Button variant="outline">
              <Plus className="size-4" /> {p.label}
            </Button>
          </Link>
        ))}
        <Link to="/data/$type/$id" params={{ type: slug, id: 'new' }} search={{}}>
          <Button>
            <Plus className="size-4" /> 새로 만들기
          </Button>
        </Link>
      </div>
      {sheet ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <MultiRefFilter
              label="상위 계획"
              target="plan_program"
              value={typeof search.program === 'string' ? search.program : ''}
              onChange={(v) => void navigate({ search: { ...search, program: v || undefined } })}
            />
            <span className="text-xs text-fg-muted">
              표 보기는 상위 계획 고르기만 씁니다 — 나머지는 표의 칸 거르기로
            </span>
          </div>
          <PlanSheet program={typeof search.program === 'string' ? search.program : undefined} />
        </>
      ) : (
        <>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void navigate({ search: { ...search, q: q || undefined, offset: undefined } });
            }}
          >
            <Input
              className="max-w-xs"
              placeholder="이름·별칭·id·역번호"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Select
              className="w-40"
              aria-label={statusLabel}
              value={search.status ?? ''}
              onChange={(e) =>
                void navigate({ search: { ...search, status: e.target.value || undefined, offset: undefined } })
              }
            >
              <option value="">{type === 'plan' ? '모든 단계' : `모든 ${statusLabel}`}</option>
              {(statusDomain === 'planStage'
                ? [
                    'review_listed',
                    'concept',
                    'plan_listed',
                    'prefeasibility',
                    'feasibility',
                    'basic_plan',
                    'detail_design',
                    'construction',
                    'trial_run',
                    'opened',
                    'abandoned',
                    'dormant',
                  ]
                : statusDomain === 'planItemGroup'
                  ? [...codes.planItemGroup.values]
                  : ['operating', 'suspended', 'under_construction', 'planned', 'abandoned', 'closed']
              ).map((v) => (
                <option key={v} value={v}>
                  {isCode(statusDomain, v) ? codeLabel(statusDomain, v) : v}
                </option>
              ))}
            </Select>
            <Select
              className="w-32"
              aria-label="검수 상태"
              value={search.review_status ?? ''}
              onChange={(e) =>
                void navigate({ search: { ...search, review_status: e.target.value || undefined, offset: undefined } })
              }
            >
              <option value="">검수 전체</option>
              <option value="verified">검수 완료</option>
              <option value="unverified">검수 전</option>
              <option value="flagged">이의 있음</option>
            </Select>
            <ListFilters
              type={type}
              values={search}
              onChange={(k, v) => void navigate({ search: { ...search, [k]: v, offset: undefined } })}
            />
            <Button type="submit" variant="secondary">
              검색
            </Button>
            {Object.keys(extra).length ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  const next: ListSearch = { ...search, offset: undefined };
                  for (const k of Object.keys(extra)) delete next[k];
                  void navigate({ search: next });
                }}
              >
                필터 지우기
              </Button>
            ) : null}
          </form>
          <Card>
            {query.isLoading ? (
              <Empty>불러오는 중…</Empty>
            ) : !query.data?.items.length ? (
              <Empty>없음</Empty>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-fg-muted">
                  <tr>
                    {sortTh('name_ko', '이름')}
                    {sortTh('id', 'id')}
                    {sortTh(type === 'plan' ? 'stage' : 'status', type === 'plan' ? '현재 단계' : statusLabel)}
                    {infoHeaders.map((h) => (
                      <th key={h} className="px-3 py-2">
                        {h}
                      </th>
                    ))}
                    {hasReview ? <th className="px-3 py-2">점검</th> : null}
                    <th className="px-3 py-2">검수</th>
                    {sortTh('updated_at', '수정')}
                  </tr>
                </thead>
                <tbody>
                  {query.data.items.map((it) => (
                    <Row
                      key={it.id}
                      slug={slug}
                      type={type}
                      it={it}
                      issues={hasReview ? (review.data ? (issues.get(it.id) ?? []) : null) : undefined}
                    />
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <div className="flex items-center gap-2 text-sm">
            <Button
              variant="secondary"
              size="sm"
              disabled={offset === 0}
              onClick={() => void navigate({ search: { ...search, offset: Math.max(0, offset - LIMIT) } })}
            >
              이전
            </Button>
            <span className="text-fg-muted">
              {total === 0 ? 0 : offset + 1}–{Math.min(offset + LIMIT, total)} / {total}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={offset + LIMIT >= total}
              onClick={() => void navigate({ search: { ...search, offset: offset + LIMIT } })}
            >
              다음
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function Row({
  slug,
  type,
  it,
  issues,
}: {
  slug: string;
  type: EntityType;
  it: ListItem;
  /** undefined = 점검 열 없음, null = 불러오는 중 */
  issues?: ReviewIssue[] | null;
}) {
  const st = it.stage ?? it.status;
  const domain = it.stage ? 'planStage' : type === 'plan_item' ? 'planItemGroup' : 'status';
  return (
    <tr className="border-t border-border hover:bg-muted/50">
      <td className="px-3 py-1.5">
        <Link
          to="/data/$type/$id"
          params={{ type: slug, id: it.id }}
          search={{}}
          className="font-medium hover:underline"
        >
          {it.name_ko ?? it.id}
        </Link>
        {it.name_en ? <span className="ml-2 text-xs text-fg-muted">{it.name_en}</span> : null}
        {it.deleted_at ? (
          <Badge tone="danger" className="ml-2">
            휴지통
          </Badge>
        ) : null}
      </td>
      <td className="px-3 py-1.5">
        <code className="text-xs text-fg-muted">{it.id}</code>
      </td>
      <td className="whitespace-nowrap px-3 py-1.5" data-testid="list-status">
        {st ? (
          type === 'plan_item' ? (
            <Badge
              tone={st === 'review' ? 'warn' : st === 'continued' ? 'neutral' : st === 'carried' ? 'info' : 'good'}
            >
              {isCode(domain, st) ? codeLabel(domain, st) : st}
            </Badge>
          ) : isCode(domain, st) ? (
            codeLabel(domain, st)
          ) : (
            st
          )
        ) : (
          '-'
        )}
      </td>
      <InfoCells type={type} info={it.info} />
      {issues === undefined ? null : (
        <td className="px-3 py-1.5" data-testid="info-review">
          {issues === null ? <span className="text-xs text-fg-muted">…</span> : <ReviewTag issues={issues} />}
        </td>
      )}
      <td className="px-3 py-1.5">
        {it.review_status ? (
          <Badge tone={it.review_status === 'verified' ? 'good' : it.review_status === 'flagged' ? 'danger' : 'warn'}>
            {codeLabel('reviewStatus', it.review_status as 'verified')}
          </Badge>
        ) : null}
      </td>
      <td className="px-3 py-1.5 text-xs text-fg-muted">{it.updated_at.slice(0, 16).replace('T', ' ')}</td>
    </tr>
  );
}
