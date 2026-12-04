/**
 * 관리 앱 계획 계보 화면(0009 PL): 회차가 있는 상위 계획 종류 하나의 반영 항목·계보 간선(v_plan_item_edge).
 * 삭제된 항목·사업은 뺀다. 화면이 연결 요소(분할·통합 묶음)를 나눠 그린다.
 */
import type { AdminPlanLineage, Code } from '@k-raildex/contracts';
import type { Queryable } from './db';
import { DomainError } from './errors';

export async function adminPlanLineage(db: Queryable, kind: string): Promise<AdminPlanLineage> {
  const kinds = (
    await db.query<{ kind: Code<'planProgramKind'> }>(
      `SELECT DISTINCT kind FROM plan_program WHERE deleted_at IS NULL AND round IS NOT NULL ORDER BY kind`,
    )
  ).rows.map((r) => r.kind);
  if (!kinds.includes(kind as Code<'planProgramKind'>))
    throw new DomainError('validation', `회차가 있는 상위 계획 종류가 아님: ${kind}`, {
      violations: [{ rule: 'query', path: 'kind', message: `가능: ${kinds.join(', ')}` }],
    });
  const [programs, items, edges] = await Promise.all([
    db.query(
      `SELECT id, short, name_ko, round FROM plan_program
        WHERE deleted_at IS NULL AND kind = $1 AND round IS NOT NULL ORDER BY round, ord, id`,
      [kind],
    ),
    db.query(
      `SELECT i.id, i.program_id, pp.round, i.ord, i.title, i.section, i.content, i.class, l.lineage,
              coalesce((SELECT json_agg(json_build_object('id', p.id, 'name_ko', p.name_ko, 'stage', st.stage, 'part', ip.part)
                                 ORDER BY ip.ord, p.id)
                          FROM plan_item_plan ip JOIN plan p ON p.id = ip.plan_id AND p.deleted_at IS NULL
                          LEFT JOIN v_plan_stage st ON st.plan_id = p.id
                         WHERE ip.item_id = i.id), '[]'::json) AS plans
         FROM plan_item i JOIN plan_program pp ON pp.id = i.program_id AND pp.deleted_at IS NULL
         LEFT JOIN v_plan_item_lineage l ON l.item_id = i.id
        WHERE i.deleted_at IS NULL AND pp.kind = $1 AND pp.round IS NOT NULL
        ORDER BY pp.round, i.ord, i.id`,
      [kind],
    ),
    db.query(
      `SELECT e.from_item_id AS "from", e.to_item_id AS "to", e.basis, e.note
         FROM v_plan_item_edge e
         JOIN plan_item a ON a.id = e.from_item_id JOIN plan_program pa ON pa.id = a.program_id
        WHERE pa.kind = $1
        ORDER BY 1, 2`,
      [kind],
    ),
  ]);
  return {
    kind: kind as Code<'planProgramKind'>,
    kinds,
    programs: programs.rows as AdminPlanLineage['programs'],
    items: items.rows as AdminPlanLineage['items'],
    edges: edges.rows as AdminPlanLineage['edges'],
  };
}
