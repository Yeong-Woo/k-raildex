/** 대시보드(FR-ADM-090): 데이터 판·개체 수·검수 대기·최근 변경 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { codeLabel, entityUiMeta, type EntityType } from '@k-raildex/contracts';
import { Badge, Card, CardHeader, Empty } from '@k-raildex/ui';
import { api, qs } from '../lib/api';
import { toSlug } from '../lib/entity-types';
import { statusTone, type ChangesetRow } from './Changesets';
import { useQualityRules } from './Quality';
import { OpsStatusBanner } from '../ops/OpsStatusBanner';

interface Meta {
  data_version: { version: number; committed_at: string; changeset_id: string | null } | null;
  entities: Record<string, { active: number; deleted: number }>;
}

export function Dashboard() {
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api<Meta>('/v1/meta') });
  const drafts = useQuery({
    queryKey: ['changesets', 'draft'],
    queryFn: () =>
      api<{ items: ChangesetRow[]; total: number }>(`/v1/admin/changesets${qs({ status: 'draft', limit: 10 })}`),
  });
  const recent = useQuery({
    queryKey: ['changesets', 'recent'],
    queryFn: () => api<{ items: ChangesetRow[] }>(`/v1/admin/changesets${qs({ status: 'applied', limit: 10 })}`),
  });
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-bold">대시보드</h1>
      <OpsStatusBanner />
      <Card>
        <CardHeader
          title={`데이터 판 ${meta.data?.data_version?.version ?? '-'}${meta.data?.data_version ? ` · ${meta.data.data_version.committed_at.slice(0, 16).replace('T', ' ')}` : ''}`}
        />
        <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-4 lg:grid-cols-6">
          {Object.entries(meta.data?.entities ?? {}).map(([t, c]) => (
            <Link
              key={t}
              to="/data/$type"
              params={{ type: toSlug(t as EntityType) }}
              search={{}}
              className="rounded-md border border-border p-2 hover:bg-muted"
            >
              <div className="text-xs text-fg-muted">{entityUiMeta[t as EntityType]?.label ?? t}</div>
              <div className="text-lg font-semibold">{c.active.toLocaleString()}</div>
              {c.deleted ? <div className="text-xs text-fg-muted">휴지통 {c.deleted}</div> : null}
            </Link>
          ))}
        </div>
      </Card>
      <QualityCard />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChangesetCard title={`검수 대기 ${drafts.data?.total ?? 0}건`} items={drafts.data?.items} />
        <ChangesetCard title="최근 반영" items={recent.data?.items} />
      </div>
    </div>
  );
}

function ChangesetCard({ title, items }: { title: string; items: ChangesetRow[] | undefined }) {
  return (
    <Card>
      <CardHeader title={title} />
      {!items?.length ? (
        <Empty>없음</Empty>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {items.map((c) => (
            <li key={c.id} className="flex items-center gap-2 px-4 py-2">
              <Link to="/changesets/$id" params={{ id: c.id }} className="truncate hover:underline">
                {c.title}
              </Link>
              <Badge tone={statusTone(c.status)} className="ml-auto shrink-0">
                {codeLabel('changesetStatus', c.status as 'draft')}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** 품질 요약(Soft 규칙별 건수) → 클릭 시 품질 화면 목록 */
function QualityCard() {
  const q = useQualityRules();
  const rules = q.data?.rules ?? [];
  const open = rules.reduce((n, r) => n + r.count, 0);
  // 걸린 것이 없는 규칙은 접어 둔다(39개가 다 나와 확인할 것이 묻혔다 — 품질 검토 U-8)
  const hit = rules.filter((r) => r.count > 0);
  const clear = rules.length - hit.length;
  return (
    <Card>
      <CardHeader
        title={q.data ? `품질 · 확인할 항목 ${open.toLocaleString()}건` : '품질'}
        actions={
          <Link to="/quality" search={{}} className="text-xs text-fg-muted hover:underline">
            전체 보기
          </Link>
        }
      />
      {q.isLoading ? (
        <Empty>불러오는 중…</Empty>
      ) : !q.data ? (
        <Empty>{q.error ? '품질 정보를 불러오지 못했습니다' : '품질 API 가 아직 없습니다'}</Empty>
      ) : (
        <div className="grid grid-cols-1 gap-2 p-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="quality-summary">
          {hit.map((r) => (
            <Link
              key={r.id}
              to="/quality"
              search={{ rule: r.id }}
              className="flex items-start gap-2 rounded-md border border-border p-2 text-sm hover:bg-muted"
            >
              {/* id 는 한 줄, 제목은 두 줄까지(긴 X- id 가 제목을 다 가리지 않게) */}
              <span className="min-w-0 flex-1" title={r.title}>
                <code className="block truncate text-[11px] text-fg-muted">{r.id}</code>
                <span className="line-clamp-2 leading-snug">{r.title}</span>
              </span>
              <Badge tone={r.count === 0 ? 'good' : 'warn'}>{r.count.toLocaleString()}</Badge>
            </Link>
          ))}
          {clear > 0 ? (
            <Link
              to="/quality"
              search={{}}
              className="flex items-center gap-2 rounded-md border border-dashed border-border p-2 text-sm text-fg-muted hover:bg-muted"
              data-testid="quality-clear"
            >
              걸린 것이 없는 규칙 {clear}개 <Badge tone="good">0</Badge>
            </Link>
          ) : null}
        </div>
      )}
    </Card>
  );
}
