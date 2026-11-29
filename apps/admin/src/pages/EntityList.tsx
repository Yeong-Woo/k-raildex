/** 개체 목록(FR-ADM-010~014): 검색·상태·검수 필터, 서버 페이지네이션, URL 상태 */
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { codeLabel, entityUiMeta, isCode } from '@k-raildex/contracts';
import { GEOMETRY_QUALITY_LABELS } from '@k-raildex/map';
import { Badge, Button, Card, Empty, Input, Select } from '@k-raildex/ui';
import { Plus } from 'lucide-react';
import { api, qs } from '../lib/api';
import { fromSlug } from '../lib/entity-types';
import { LIST_FILTERS, ListFilters } from './ListFilters';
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
  /** 계획만(2026-11-29): 사업 유형·이어진 노선·상위 계획·표시 선형 */
  plan?: {
    roles: string[];
    lines: { id: string; name_ko: string; role: string }[];
    programs: { id: string; name_ko: string }[];
    shape: string | null;
  };
}

/** 표시 선형 품질 배지 색: OSM·공식 = 초록, 도면 추출 = 파랑, 개략 = 주황, 없음 = 빨강 */
const SHAPE_TONE: Record<string, 'good' | 'info' | 'warn'> = {
  osm_construction: 'good',
  osm_existing: 'good',
  official: 'good',
  traced: 'info',
  schematic: 'warn',
};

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
  const query = useQuery({
    queryKey: ['list', type, search],
    enabled: !!type,
    queryFn: () =>
      api<{ items: ListItem[]; total: number }>(
        `/v1/admin/${slug}${qs({ ...extra, q: search.q, status: search.status, review_status: search.review_status, sort: search.sort, offset: search.offset ?? 0, limit: LIMIT })}`,
      ),
  });
  if (!type) return <Empty>알 수 없는 개체 종류</Empty>;
  const meta = entityUiMeta[type];
  const offset = search.offset ?? 0;
  const total = query.data?.total ?? 0;
  const statusDomain = type === 'plan' ? 'planStage' : 'status';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h1 className="text-lg font-bold">{meta.label}</h1>
        <span className="text-sm text-fg-muted">{total.toLocaleString()}건</span>
        <Link to="/data/$type/$id" params={{ type: slug, id: 'new' }} search={{}} className="ml-auto">
          <Button>
            <Plus className="size-4" /> 새로 만들기
          </Button>
        </Link>
      </div>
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
          value={search.status ?? ''}
          onChange={(e) =>
            void navigate({ search: { ...search, status: e.target.value || undefined, offset: undefined } })
          }
        >
          <option value="">{type === 'plan' ? '모든 단계' : '모든 상태'}</option>
          {(statusDomain === 'planStage'
            ? [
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
            : ['operating', 'suspended', 'under_construction', 'planned', 'abandoned', 'closed']
          ).map((v) => (
            <option key={v} value={v}>
              {isCode(statusDomain, v) ? codeLabel(statusDomain, v) : v}
            </option>
          ))}
        </Select>
        <Select
          className="w-32"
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
                <th className="px-3 py-2">이름</th>
                <th className="px-3 py-2">id</th>
                <th className="px-3 py-2">{type === 'plan' ? '현재 단계' : '상태'}</th>
                {type === 'plan' ? (
                  <>
                    <th className="px-3 py-2">사업 유형 · 노선</th>
                    <th className="px-3 py-2">상위 계획</th>
                    <th className="px-3 py-2">표시 선형</th>
                  </>
                ) : null}
                <th className="px-3 py-2">검수</th>
                <th className="px-3 py-2">수정</th>
              </tr>
            </thead>
            <tbody>
              {query.data.items.map((it) => (
                <Row key={it.id} slug={slug} it={it} />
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
    </div>
  );
}

function Row({ slug, it }: { slug: string; it: ListItem }) {
  const st = it.stage ?? it.status;
  const domain = it.stage ? 'planStage' : 'status';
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
      <td className="px-3 py-1.5">{st ? (isCode(domain, st) ? codeLabel(domain, st) : st) : '-'}</td>
      {it.plan ? <PlanCells p={it.plan} /> : null}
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

function PlanCells({ p }: { p: NonNullable<ListItem['plan']> }) {
  return (
    <>
      <td className="px-3 py-1.5 text-xs" data-testid="plan-roles">
        {p.lines.length === 0 ? (
          <span className="text-fg-muted">노선 연결 없음</span>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {p.lines.map((l) => (
              <li key={`${l.role}:${l.id}`} className="flex items-center gap-1">
                <Badge tone={l.role === 'new' ? 'info' : l.role === 'extends' ? 'good' : 'neutral'}>
                  {isCode('planLineRole', l.role) ? codeLabel('planLineRole', l.role) : l.role}
                </Badge>
                <Link to="/data/$type/$id" params={{ type: 'line', id: l.id }} search={{}} className="hover:underline">
                  {l.name_ko}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </td>
      <td className="px-3 py-1.5 text-xs">
        {p.programs.length === 0 ? (
          <span className="text-fg-muted">-</span>
        ) : (
          p.programs.map((g) => g.name_ko).join(' · ')
        )}
      </td>
      <td className="px-3 py-1.5 text-xs" data-testid="plan-shape">
        {p.shape ? (
          <Badge tone={SHAPE_TONE[p.shape] ?? 'neutral'}>{GEOMETRY_QUALITY_LABELS[p.shape] ?? p.shape}</Badge>
        ) : (
          <Badge tone="danger">없음</Badge>
        )}
      </td>
    </>
  );
}
