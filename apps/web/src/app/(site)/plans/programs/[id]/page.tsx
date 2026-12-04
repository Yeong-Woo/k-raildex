/** 상위 계획 상세: 기간·고시 이력·주요 수치·요지 + 실린 사업 표 + 출처 */
import type { Metadata } from 'next';
import { codeLabel } from '@k-raildex/contracts';
import { ReviewBadge, StageBadge, TargetText } from '@/components/badges';
import { Crumbs, Section, SourcesSection } from '@/components/detail';
import { BreadcrumbLd } from '@/components/json-ld';
import { ProgramFacts } from '@/components/program';
import { getProgram } from '@/lib/data';
import { comparePlans, programItemGroup, PROGRAM_ITEM_GROUPS, type ProgramItemGroup } from '@/lib/plans';
import { LineageNote } from '@/components/plan-lineage';
import type { PublicPlanListItem, PublicPlanProgramItem } from '@k-raildex/contracts';
import { clip, pageMeta } from '@/lib/site';
import { groupSources } from '@/lib/sources';
import { paths } from '@/lib/urls';

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const p = await getProgram(id);
  return pageMeta(
    p.name_ko,
    clip(
      `${p.name_ko} — ${codeLabel('planProgramKind', p.kind)}${p.period_from ? `(${p.period_from}~${p.period_to ?? ''})` : ''}. ${p.summary ?? ''} 실린 사업 ${p.items.length || p.plans.length}건.`,
    ),
    paths.planProgram(p.id),
  );
}

export default async function ProgramPage({ params }: { params: Params }) {
  const { id } = await params;
  const p = await getProgram(id);
  const src = groupSources(p.sources, p.id);
  const srcN = (sid: string | null) => (sid ? (src.find((g) => g.source_id === sid)?.n ?? null) : null);
  const path = paths.planProgram(p.id);
  const plans = new Map(p.plans.map((x) => [x.id, x]));
  const byGroup = new Map<ProgramItemGroup, PublicPlanProgramItem[]>();
  for (const it of p.items) {
    const k = programItemGroup(it.class, it.lineage);
    byGroup.set(k, [...(byGroup.get(k) ?? []), it]);
  }
  return (
    <div className="container" style={{ paddingBottom: 'var(--kr-space-12)' }}>
      <BreadcrumbLd
        items={[
          { label: '계획', path: paths.plans() },
          { label: '상위 계획', path: paths.planPrograms() },
          { label: p.name_ko, path },
        ]}
      />
      <div className="page-head">
        <Crumbs
          items={[
            { href: paths.plans(), label: '계획' },
            { href: paths.planPrograms(), label: '상위 계획' },
            { label: p.name_ko },
          ]}
        />
        <h1>{p.name_ko}</h1>
        {p.name_full && p.name_full !== p.name_ko ? <p className="lead">{p.name_full}</p> : null}
        <div className="badges">
          <span className="badge outline">{codeLabel('planProgramKind', p.kind)}</span>
          <span className="badge outline">{codeLabel('planProgramStatus', p.status)}</span>
          <ReviewBadge status={p.review_status} />
        </div>
      </div>
      <Section id="summary" title="요지">
        <div className="surface" style={{ padding: 'var(--kr-space-4)' }}>
          <ProgramFacts p={p} srcN={srcN} />
        </div>
      </Section>
      {p.items.length === 0 ? (
        <Section id="plans" title="실린 사업" sub={`${p.plans.length}건`}>
          {p.plans.length === 0 ? (
            <p className="note">이 계획에 연결된 사업 자료가 없습니다(미확인).</p>
          ) : (
            <ul className="ulist surface">
              {[...p.plans].sort(comparePlans).map((x) => (
                <li key={x.id}>
                  <a href={paths.plan(x.id)}>{x.name_ko}</a>
                  <StageBadge stage={x.stage} partial={x.partially_open} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : (
        PROGRAM_ITEM_GROUPS.map((g) => {
          const rows = byGroup.get(g.key) ?? [];
          if (!rows.length) return null;
          return (
            <Section key={g.key} id={`items-${g.key}`} title={g.title} sub={`${rows.length}건 · ${g.sub}`}>
              <ProgramItemTable
                rows={rows}
                plans={plans}
                srcN={srcN}
                compact={g.key === 'continued' || g.key === 'review'}
              />
            </Section>
          );
        })
      )}
      <SourcesSection groups={src} title={p.name_ko} path={path} />
    </div>
  );
}

/** 반영 항목 표 — 문서 표기(사업명·구간·내용)와 계보, 가리키는 사업의 단계·개통 예정. 행 앵커 = 항목 id */
function ProgramItemTable({
  rows,
  plans,
  srcN,
  compact,
}: {
  rows: readonly PublicPlanProgramItem[];
  plans: ReadonlyMap<string, PublicPlanListItem>;
  srcN: (sid: string | null) => number | null;
  compact: boolean;
}) {
  return (
    <div className="table-wrap">
      <table className="data cardify">
        <thead>
          <tr>
            <th scope="col">구간·내용(문서 표기)</th>
            <th scope="col">사업</th>
            <th scope="col">단계</th>
            {compact ? null : <th scope="col">개통 예정</th>}
            <th scope="col" className="r">
              연장·사업비
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((it) => {
            const n = srcN(it.source_id);
            const linked = it.plans.map((x) => ({ ...x, plan: plans.get(x.plan_id) })).filter((x) => x.plan);
            return (
              <tr key={it.item_id} id={it.item_id}>
                <td>
                  {it.title ? <span className="name-sub">{it.title}</span> : null}
                  {it.section ?? '—'}
                  {it.content ? <span className="name-sub">{it.content}</span> : null}
                  <LineageNote lineage={it.lineage} from={it.from_items} />
                  {it.class === 'continued' && it.from_items.length === 0 ? (
                    <span className="name-sub">앞 회차 반영 없음(이 계획 이전부터 시행)</span>
                  ) : null}
                </td>
                <td data-label="사업">
                  {linked.length
                    ? linked.map((x, i) => (
                        <span key={x.plan_id}>
                          {i ? <br /> : null}
                          <a href={paths.plan(x.plan_id)}>{x.plan!.name_ko}</a>
                          {x.part ? <span className="name-sub">{x.part}</span> : null}
                        </span>
                      ))
                    : '—'}
                </td>
                <td data-label="단계">
                  {linked.map((x) => (
                    <StageBadge key={x.plan_id} stage={x.plan!.stage} partial={x.plan!.partially_open} />
                  ))}
                </td>
                {compact ? null : (
                  <td data-label="개통 예정">
                    {linked.map((x) => (
                      <TargetText key={x.plan_id} target={x.plan!.target_open} stage={x.plan!.stage} />
                    ))}
                  </td>
                )}
                <td data-label="연장·사업비" className="r num nowrap">
                  {it.length_km != null ? `${it.length_km.toLocaleString('ko-KR')} km` : '—'}
                  <span className="name-sub">
                    {it.cost_100m_krw != null ? `${it.cost_100m_krw.toLocaleString('ko-KR')}억 원` : ''}
                    {n ? (
                      <sup className="ref">
                        <a href={`#src-${n}`} aria-label={`출처 ${n}${it.locator ? `, ${it.locator}` : ''}`}>
                          {n}
                        </a>
                      </sup>
                    ) : null}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
