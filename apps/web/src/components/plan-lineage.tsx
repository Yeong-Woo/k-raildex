/** 반영 항목 계보 표시(0009 PL — L6): 문서 표기와 함께 "2차에서 이월"·"1차 「평택-원주」에서 분리" + 앞 회차 항목 링크 */
import { codeLabel, type Code } from '@k-raildex/contracts';
import { fromItemLabel, lineageText, type FromItem } from '@/lib/plans';
import { paths } from '@/lib/urls';

export function LineageNote({ lineage, from }: { lineage: Code<'planItemLineage'> | null; from: readonly FromItem[] }) {
  const text = lineageText(lineage, from);
  if (!text) return null;
  return (
    <span className="name-sub lineage-note">
      {text} ←{' '}
      {from.map((f, i) => (
        <span key={f.item_id}>
          {i ? ' · ' : null}
          <a href={`${paths.planProgram(f.program_id)}#${f.item_id}`}>{fromItemLabel(f)}</a>
        </span>
      ))}
    </span>
  );
}

/** 사업 사이 계보 한 묶음(앞 사업 → 이 사업 → 뒤 사업) */
export function PlanLineage({
  lineage,
  ended,
}: {
  lineage: readonly {
    plan_id: string;
    name_ko: string;
    kind: 'split' | 'merge' | 'succession';
    direction: 'in' | 'out';
    program_short: string | null;
    section: string | null;
  }[];
  ended: {
    kind: Code<'planEndKind'>;
    program_short: string | null;
    successors: readonly { id: string; name_ko: string }[];
  } | null;
}) {
  const before = lineage.filter((g) => g.direction === 'in');
  const after = lineage.filter((g) => g.direction === 'out');
  if (!before.length && !after.length && !ended) return null;
  // 조사(와/과·을/를)를 피해서 괄호로 종류를 적는다
  const kindKo = (k: 'split' | 'merge' | 'succession') => (k === 'split' ? '분리' : k === 'merge' ? '통합' : '승계');
  return (
    <div className="note lineage-box">
      {ended ? (
        <p>
          <b>
            {ended.program_short ?? '다음 회차'} 계획에서 {codeLabel('planEndKind', ended.kind)}되어 이 사업으로는 더
            실리지 않았습니다.
          </b>{' '}
          이어지는 사업:{' '}
          {ended.successors.map((s, i) => (
            <span key={s.id}>
              {i ? ', ' : null}
              <a href={paths.plan(s.id)}>{s.name_ko}</a>
            </span>
          ))}
        </p>
      ) : null}
      {before.length ? (
        <p>
          {before[0]!.program_short ?? ''} 계획에서 앞 사업을 이음 —{' '}
          {before.map((g, i) => (
            <span key={`${g.plan_id}-${g.kind}`}>
              {i ? ', ' : null}
              <a href={paths.plan(g.plan_id)}>{g.name_ko}</a>
              {g.section ? `「${g.section}」` : ''}
              {` (${kindKo(g.kind)})`}
            </span>
          ))}
        </p>
      ) : null}
      {after.length && !ended ? (
        <p>
          {after[0]!.program_short ?? ''} 계획에서 뒤 사업으로 —{' '}
          {after.map((g, i) => (
            <span key={`${g.plan_id}-${g.kind}`}>
              {i ? ', ' : null}
              <a href={paths.plan(g.plan_id)}>{g.name_ko}</a>
              {g.section ? `「${g.section}」` : ''}
              {` (${kindKo(g.kind)})`}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}
