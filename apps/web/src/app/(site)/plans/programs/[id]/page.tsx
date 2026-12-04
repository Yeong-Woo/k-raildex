/**
 * 상위 계획 상세(설계 plan-program-page 4절): 기간·고시 이력·주요 수치·요지
 * → 추진방향이 있으면 요약 표(추진방향 × 신규·이월·기 시행) + 추진방향별 절 + 추가검토 절, 없으면 분류(문서 표기) 묶음 → 출처
 */
import type { Metadata } from 'next';
import { codeLabel, codes } from '@k-raildex/contracts';
import { ReviewBadge, StageBadge, TargetText } from '@/components/badges';
import { Crumbs, Section, SourcesSection } from '@/components/detail';
import { BreadcrumbLd } from '@/components/json-ld';
import { ProgramFacts } from '@/components/program';
import { getProgram } from '@/lib/data';
import {
  comparePlans,
  directionSummary,
  programItemGroup,
  programItemName,
  PROGRAM_ITEM_GROUPS,
  type DirectionCountRow,
  type ProgramItemGroup,
} from '@/lib/plans';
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
    const k = programItemGroup(it.class);
    byGroup.set(k, [...(byGroup.get(k) ?? []), it]);
  }
  const directions = [...p.directions].sort((a, b) => a.no - b.no);
  const summary = directions.length ? directionSummary(p.items, directions) : null;
  const dirNos = new Set(directions.map((d) => d.no));
  const tableProps = { plans, srcN };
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
      ) : summary ? (
        <>
          <Section id="counts" title="추진방향별 사업 수" sub={`${summary.total.all}건`}>
            <DirectionCountTable summary={summary} />
          </Section>
          {directions.map((d) => {
            const rows = p.items.filter((it) => it.class !== 'review' && it.direction_no === d.no);
            return (
              <DirectionSection
                key={d.no}
                id={`dir-${d.no}`}
                title={`(${d.no}) ${d.name}`}
                sub={[d.task_name && d.task_name !== d.name ? d.task_name : null, d.locator, `${rows.length}건`]
                  .filter(Boolean)
                  .join(' · ')}
                note={d.note}
                rows={rows}
                {...tableProps}
              />
            );
          })}
          {summary.unassigned ? (
            <DirectionSection
              id="dir-none"
              title="추진방향 미지정"
              sub={`${summary.unassigned.total}건 · 추진방향 연결이 아직 없는 항목`}
              note={null}
              rows={p.items.filter(
                (it) => it.class !== 'review' && (it.direction_no == null || !dirNos.has(it.direction_no)),
              )}
              {...tableProps}
            />
          ) : null}
          {byGroup.get('review')?.length ? (
            <Section
              id="items-review"
              title="추가검토 사업"
              sub={`${byGroup.get('review')!.length}건 · 여건 변화에 따라 추진을 검토하는 사업(추진방향 없음)`}
            >
              <ProgramItemTable rows={byGroup.get('review')!} {...tableProps} compact />
            </Section>
          ) : null}
        </>
      ) : (
        PROGRAM_ITEM_GROUPS.map((g) => {
          const rows = byGroup.get(g.key) ?? [];
          if (!rows.length) return null;
          return (
            <Section key={g.key} id={`items-${g.key}`} title={g.title} sub={`${rows.length}건 · ${g.sub}`}>
              <ProgramItemTable rows={rows} {...tableProps} compact={g.key === 'continued' || g.key === 'review'} />
            </Section>
          );
        })
      )}
      <SourcesSection groups={src} title={p.name_ko} path={path} />
    </div>
  );
}

const countCell = (n: number) => (n ? n.toLocaleString('ko-KR') : '—');

/** 요약 표: 추진방향 × (신규·이월·기 시행·계) + 추가검토·계 줄(nrp4-projects "건수" 표 모양) */
function DirectionCountTable({ summary }: { summary: ReturnType<typeof directionSummary> }) {
  const row = (r: DirectionCountRow, href: string, label: string) => (
    <tr key={r.key}>
      <th scope="row">
        <a href={href}>{label}</a>
      </th>
      <td data-label={codeLabel('planRefClass', 'new')} className="r num">
        {countCell(r.new)}
      </td>
      <td data-label={codeLabel('planRefClass', 'carried')} className="r num">
        {countCell(r.carried)}
      </td>
      <td data-label={codeLabel('planRefClass', 'continued')} className="r num">
        {countCell(r.continued)}
      </td>
      <td data-label="계" className="r num">
        {countCell(r.total)}
      </td>
    </tr>
  );
  const t = summary.total;
  return (
    <div className="table-wrap">
      <table className="data cardify">
        <thead>
          <tr>
            <th scope="col">추진방향</th>
            <th scope="col" className="r">
              {codeLabel('planRefClass', 'new')}
            </th>
            <th scope="col" className="r">
              {codeLabel('planRefClass', 'carried')}
            </th>
            <th scope="col" className="r">
              {codeLabel('planRefClass', 'continued')}
            </th>
            <th scope="col" className="r">
              계
            </th>
          </tr>
        </thead>
        <tbody>
          {summary.rows.map((r) => row(r, `#dir-${r.no}`, `(${r.no}) ${r.name}`))}
          {summary.unassigned ? row(summary.unassigned, '#dir-none', summary.unassigned.name) : null}
          <tr>
            <th scope="row">
              {summary.review ? (
                <a href="#items-review">({codeLabel('planRefClass', 'review')})</a>
              ) : (
                `(${codeLabel('planRefClass', 'review')})`
              )}
            </th>
            <td className="r num" colSpan={3} aria-hidden="true" />
            <td data-label="계" className="r num">
              {countCell(summary.review)}
            </td>
          </tr>
          <tr>
            <th scope="row">계</th>
            <td data-label={codeLabel('planRefClass', 'new')} className="r num">
              {countCell(t.new)}
            </td>
            <td data-label={codeLabel('planRefClass', 'carried')} className="r num">
              {countCell(t.carried)}
            </td>
            <td data-label={codeLabel('planRefClass', 'continued')} className="r num">
              {countCell(t.continued)}
            </td>
            <td data-label="계" className="r num">
              <b>{countCell(t.all)}</b>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** 추진방향 한 절: 신규·이월 사업 표 → 기 시행 사업 표. 사업이 없으면 이름만 */
function DirectionSection({
  id,
  title,
  sub,
  note,
  rows,
  plans,
  srcN,
}: {
  id: string;
  title: string;
  sub: string;
  note: string | null;
  rows: readonly PublicPlanProgramItem[];
  plans: ReadonlyMap<string, PublicPlanListItem>;
  srcN: (sid: string | null) => number | null;
}) {
  const fresh = rows.filter((it) => it.class === 'new' || it.class === 'carried');
  const cont = rows.filter((it) => it.class === 'continued');
  return (
    <Section id={id} title={title} sub={sub}>
      {note ? <p className="note">{note}</p> : null}
      {rows.length === 0 ? <p className="muted">이 추진방향에 실린 사업 없음</p> : null}
      {fresh.length ? (
        <>
          <h3 className="fp-sub">
            신규·이월 사업 <span className="muted num">{fresh.length}건</span>
          </h3>
          <ProgramItemTable rows={fresh} plans={plans} srcN={srcN} compact={false} />
        </>
      ) : null}
      {cont.length ? (
        <>
          <h3 className="fp-sub">
            기 시행 사업 <span className="muted num">{cont.length}건</span>
          </h3>
          <ProgramItemTable rows={cont} plans={plans} srcN={srcN} compact />
        </>
      ) : null}
    </Section>
  );
}

/**
 * 반영 항목 표 — 원문 표의 칸(노선명·구분·사업구간·사업내용·연장·총사업비) + 가리키는 사업(단계·개통 예정). 행 앵커 = 항목 id.
 * 좁은 화면(카드)에서는 첫 칸이 사업명(노선명 + 사업구간 + 사업내용)이 되고 구간·내용 칸은 숨긴다.
 */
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
            <th scope="col">노선명</th>
            <th scope="col">구분</th>
            <th scope="col">사업구간</th>
            <th scope="col">사업내용</th>
            <th scope="col" className="r">
              연장(km)
            </th>
            <th scope="col" className="r">
              총사업비(억원)
            </th>
            <th scope="col">사업</th>
            {compact ? null : <th scope="col">개통 예정</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((it) => {
            const n = srcN(it.source_id);
            const linked = it.plans.map((x) => ({ ...x, plan: plans.get(x.plan_id) })).filter((x) => x.plan);
            return (
              <tr key={it.item_id} id={it.item_id}>
                <td>
                  <span className="pi-wide">{it.line_name ?? '—'}</span>
                  <b className="pi-narrow">{programItemName(it)}</b>
                  {it.class === 'carried' ? (
                    <>
                      {' '}
                      <span className="badge outline" title={codes.planRefClass.labels.carried.desc}>
                        {codeLabel('planRefClass', 'carried')}
                      </span>
                    </>
                  ) : null}
                  {it.title ? <span className="name-sub pi-wide">{it.title}</span> : null}
                  {it.timing ? <span className="name-sub">{it.timing}</span> : null}
                  {it.note ? <span className="name-sub">※ {it.note}</span> : null}
                  <LineageNote lineage={it.lineage} from={it.from_items} />
                  {it.class === 'continued' && it.from_items.length === 0 ? (
                    <span className="name-sub">앞 회차 반영 없음(이 계획 이전부터 시행)</span>
                  ) : null}
                </td>
                <td data-label="구분">{it.category ? codeLabel('planRefCategory', it.category) : '—'}</td>
                <td data-label="사업구간" className="pi-wide">
                  {it.section ?? '—'}
                </td>
                <td data-label="사업내용" className="pi-wide">
                  {it.content ?? '—'}
                </td>
                <td data-label="연장(km)" className="r num nowrap">
                  {it.length_km != null ? it.length_km.toLocaleString('ko-KR') : '—'}
                </td>
                <td data-label="총사업비(억원)" className="r num nowrap">
                  {it.cost_100m_krw != null ? it.cost_100m_krw.toLocaleString('ko-KR') : '—'}
                  {n ? (
                    <sup className="ref">
                      <a href={`#src-${n}`} aria-label={`출처 ${n}${it.locator ? `, ${it.locator}` : ''}`}>
                        {n}
                      </a>
                    </sup>
                  ) : null}
                </td>
                <td data-label="사업">
                  {linked.length
                    ? linked.map((x, i) => (
                        <span key={x.plan_id}>
                          {i ? <br /> : null}
                          <a href={paths.plan(x.plan_id)}>{x.plan!.name_ko}</a>{' '}
                          <StageBadge stage={x.plan!.stage} partial={x.plan!.partially_open} />
                          {x.part ? <span className="name-sub">{x.part}</span> : null}
                        </span>
                      ))
                    : '—'}
                </td>
                {compact ? null : (
                  <td data-label="개통 예정">
                    {linked.map((x) => (
                      <TargetText key={x.plan_id} target={x.plan!.target_open} stage={x.plan!.stage} />
                    ))}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
