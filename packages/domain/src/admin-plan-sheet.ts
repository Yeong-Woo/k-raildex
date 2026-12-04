/**
 * 관리 앱 엑셀식 표(0011, docs/design/plan-program-page.md 5b절): 반영 항목 표·계획 사업 표 자료.
 * 상위 계획은 여러 개를 고를 수 있다(합집합 — 사용자 결정 2026-12-04). 삭제된 항목·사업·상위 계획은 뺀다.
 */
import type { AdminPlanItemSheet, AdminPlanSheet } from '@k-raildex/contracts';
import type { Queryable } from './db';
import { DomainError } from './errors';
import { programIds } from './list';

const PROGRAM_SQL = `
SELECT pp.id, pp.short, pp.name_ko, pp.kind, pp.round, pp.ord, pp.version,
       coalesce((SELECT json_agg(json_build_object('no', d.no, 'name', d.name, 'task_name', d.task_name,
                                                   'locator', d.locator, 'note', d.note) ORDER BY d.no)
                   FROM plan_program_direction d WHERE d.program_id = pp.id), '[]'::json) AS directions,
       coalesce((SELECT array_agg(DISTINCT x.source_id ORDER BY x.source_id) FROM (
                   SELECT rs.source_id FROM record_source rs WHERE rs.entity_id = pp.id
                   UNION SELECT i.source_id FROM plan_item i WHERE i.program_id = pp.id AND i.deleted_at IS NULL) x), '{}') AS source_ids
  FROM plan_program pp
 WHERE pp.deleted_at IS NULL`;

async function programsOf(db: Queryable, ids: string[] | null): Promise<AdminPlanItemSheet['programs']> {
  const r = ids
    ? await db.query(`${PROGRAM_SQL} AND pp.id = ANY($1) ORDER BY pp.ord, pp.id`, [ids])
    : await db.query(`${PROGRAM_SQL} ORDER BY pp.ord, pp.id`);
  if (ids) {
    const found = new Set(r.rows.map((x: { id: string }) => x.id));
    const missing = ids.filter((x) => !found.has(x));
    if (missing.length)
      throw new DomainError('not_found', `상위 계획 없음: ${missing.join(', ')}`, {
        violations: [{ rule: 'query', path: 'program', message: missing.join(', ') }],
      });
  }
  return r.rows as AdminPlanItemSheet['programs'];
}

/** 반영 항목 표 — program 은 필수(쉼표로 여러 개) */
export async function adminPlanItemSheet(db: Queryable, program: string): Promise<AdminPlanItemSheet> {
  const ids = programIds(program);
  if (!ids.length)
    throw new DomainError('validation', '상위 계획을 하나 이상 고를 것', {
      violations: [{ rule: 'query', path: 'program', message: '비어 있음' }],
    });
  const programs = await programsOf(db, ids);
  const items = await db.query(
    `SELECT i.id, i.version, i.program_id, i.ord, i.edition, i.title, i.line_name, i.section, i.content, i.class, i.category,
            i.timing, i.direction_no, i.length_km::float8 AS length_km, i.cost_100m_krw::float8 AS cost_100m_krw,
            i.source_id, i.locator, i.note, i.review_status, l.lineage,
            coalesce((SELECT json_agg(json_build_object('id', a.id, 'program_short', apg.short, 'section', coalesce(a.title, a.section),
                                                        'class', a.class) ORDER BY apg.round DESC, a.ord, a.id)
                        FROM unnest(l.from_item_ids) fid JOIN plan_item a ON a.id = fid AND a.deleted_at IS NULL
                        JOIN plan_program apg ON apg.id = a.program_id), '[]'::json) AS from_items,
            coalesce((SELECT json_agg(json_build_object('id', p.id, 'name_ko', p.name_ko, 'stage', st.stage, 'part', ip.part)
                               ORDER BY ip.ord, p.id)
                        FROM plan_item_plan ip JOIN plan p ON p.id = ip.plan_id AND p.deleted_at IS NULL
                        LEFT JOIN v_plan_stage st ON st.plan_id = p.id
                       WHERE ip.item_id = i.id), '[]'::json) AS plans
       FROM plan_item i JOIN plan_program pp ON pp.id = i.program_id
       LEFT JOIN v_plan_item_lineage l ON l.item_id = i.id
      WHERE i.deleted_at IS NULL AND i.program_id = ANY($1)
      ORDER BY pp.ord, pp.id, i.ord, i.id`,
    [ids],
  );
  return { programs, items: items.rows as AdminPlanItemSheet['items'] };
}

/** 계획 사업 표 — program 이 비면 모든 사업, 있으면 고른 상위 계획 가운데 하나 이상에 실린 사업 */
export async function adminPlanSheet(db: Queryable, program?: string): Promise<AdminPlanSheet> {
  const ids = program ? programIds(program) : [];
  const programs = await programsOf(db, ids.length ? ids : null);
  const filter = ids.length ? 'AND r.program_id = ANY($1)' : '';
  const params = ids.length ? [ids] : [];
  const plans = await db.query(
    `WITH refs AS (
       SELECT r.plan_id, json_agg(json_build_object('item_id', r.id, 'program_id', r.program_id, 'program_short', pp.short,
                'class', r.class, 'direction_no', r.direction_no, 'direction_name', r.direction_name, 'section', r.section)
                ORDER BY pp.ord, pp.id, r.seq) AS refs
         FROM plan_ref r JOIN plan_program pp ON pp.id = r.program_id AND pp.deleted_at IS NULL
        WHERE true ${filter}
        GROUP BY r.plan_id)
     SELECT p.id, p.name_ko, p.scope, p.delivery, st.stage, t.value AS target_open, coalesce(pa.areas, '{}') AS areas, p.review_status,
            (SELECT count(*)::int FROM record_source rs WHERE rs.entity_id = p.id) AS source_count,
            coalesce(f.refs, '[]'::json) AS refs
       FROM plan p
       LEFT JOIN v_plan_stage st ON st.plan_id = p.id
       LEFT JOIN v_plan_area pa ON pa.plan_id = p.id
       LEFT JOIN v_plan_target_open t ON t.plan_id = p.id
       ${ids.length ? 'JOIN' : 'LEFT JOIN'} refs f ON f.plan_id = p.id
      WHERE p.deleted_at IS NULL
      ORDER BY p.name_ko, p.id`,
    params,
  );
  return { programs, plans: plans.rows as AdminPlanSheet['plans'] };
}
