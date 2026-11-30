/**
 * 계획 OSM 계획 선로 → 노선 OSM 대응 이관(2026-11-30 사용자 지시, 0056 후속).
 * 계획 상태 노선의 OSM 선로는 계획(plan_osm_map)에 둔다 — 계획 선로(railway=proposed)는 노선에 배정하지 않기 때문(0056).
 * 착공해 노선 상태가 바뀌거나 OSM 이 그 선로를 공사 중·완공으로 고치면 way 이름·id 를 그 노선의 line_osm_map 으로 옮긴다
 * (계획 쪽은 비운다). 노선 OSM 대응은 계획 선로를 배정하지 않으므로 미리 옮겨도 노선 지도에 계획 선로가 섞이지 않는다 —
 * 다만 옮기면 계획 선형(osm_proposed)은 그 노선의 OSM 공사 선형이 생길 때까지 사라진다.
 * 미리 보기와 적용 묶음(op 두 개: 노선 update, 계획 update)을 만든다. 쓰기는 적용기(호출자)가 한다.
 */
import type { LineOsmMap, PlanOsmMap } from '@k-raildex/contracts';
import type { Queryable } from './db';
import { DomainError } from './errors';
import type { Op } from './applier';

export interface PlanOsmTransferCandidate {
  line_id: string;
  name_ko: string;
  status: string;
  role: string;
  /** 이관을 권하는 이유(노선 상태가 계획이 아님 · OSM 이 그 이름을 공사 중·완공 선로로 그림) — 없으면 빈 배열 */
  reasons: string[];
}
export interface PlanOsmTransferPreview {
  plan_id: string;
  plan_name: string;
  plan_osm_map: PlanOsmMap | null;
  candidates: PlanOsmTransferCandidate[];
  line_id: string | null;
  line_osm_map_before: LineOsmMap | null;
  line_osm_map_after: LineOsmMap | null;
  /** 계획 way 이름별 OSM 선로 수: 계획 선로 / 그 밖(공사 중·완공) */
  names: { name: string; proposed: number; track: number }[];
}

const EMPTY_LINE_MAP: LineOsmMap = {
  relation_ids: [],
  way_names: [],
  bbox: null,
  priority: 0,
  include_construction: true,
  share_with: [],
  way_ids: [],
  connect_terminals: false,
  note: null,
  exclude_way_ids: [],
  auto: true,
};

const uniq = <T>(xs: T[]) => [...new Set(xs)];

/** 노선 상태·OSM 태그로 본 이관 권고 이유(품질 규칙 X-plan-osm-transfer 와 같은 기준) */
export const PLAN_OSM_TRANSFER_REASON_SQL = `
  CASE WHEN l.status <> 'planned' THEN ARRAY['노선 상태 ' || l.status] ELSE ARRAY[]::text[] END ||
  CASE WHEN EXISTS (SELECT 1 FROM osm.way w
                     WHERE (w.tags->>'name' = ANY (m.way_names) OR w.tags->>'name:ko' = ANY (m.way_names) OR w.id = ANY (m.way_ids)
                            OR w.id IN (SELECT rm.way_id FROM osm.relation_member rm WHERE rm.relation_id = ANY (m.relation_ids)))
                       AND NOT osm.is_proposed_way(w.tags))
       THEN ARRAY['OSM 이 공사 중·완공 선로로 그림'] ELSE ARRAY[]::text[] END`;

export async function planOsmTransferPreview(
  db: Queryable,
  planId: string,
  lineId?: string | null,
): Promise<PlanOsmTransferPreview> {
  const p = await db.query<{ id: string; name_ko: string; m: Record<string, unknown> | null }>(
    `SELECT p.id, p.name_ko, CASE WHEN m.plan_id IS NULL THEN NULL ELSE to_jsonb(m) - 'plan_id' END AS m
       FROM plan p LEFT JOIN plan_osm_map m ON m.plan_id = p.id
      WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [planId],
  );
  const plan = p.rows[0];
  if (!plan) throw new DomainError('not_found', `계획 ${planId} 가 없음`);
  const num = (v: unknown) => (Array.isArray(v) ? v.map(Number) : []);
  const planMap: PlanOsmMap | null = plan.m
    ? {
        way_names: (plan.m.way_names as string[] | null) ?? [],
        way_ids: num(plan.m.way_ids),
        note: (plan.m.note as string | null) ?? null,
        relation_ids: num(plan.m.relation_ids),
        bbox: Array.isArray(plan.m.bbox) ? (plan.m.bbox.map(Number) as [number, number, number, number]) : null,
        include_construction: plan.m.include_construction === true,
        exclude_way_ids: num(plan.m.exclude_way_ids),
        auto: plan.m.auto !== false,
      }
    : null;
  const cand = await db.query<PlanOsmTransferCandidate>(
    `SELECT l.id AS line_id, l.name_ko, l.status, pl.role,
            ${planMap ? PLAN_OSM_TRANSFER_REASON_SQL : 'ARRAY[]::text[]'} AS reasons
       FROM plan_line pl JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
       LEFT JOIN plan_osm_map m ON m.plan_id = pl.plan_id
      WHERE pl.plan_id = $1 AND pl.role IN ('new', 'extends')
      ORDER BY pl.role = 'new' DESC, l.id`,
    [planId],
  );
  const names = planMap?.way_names.length
    ? (
        await db.query<{ name: string; proposed: string; track: string }>(
          `SELECT n.name,
                  count(w.id) FILTER (WHERE osm.is_proposed_way(w.tags)) AS proposed,
                  count(w.id) FILTER (WHERE NOT osm.is_proposed_way(w.tags)) AS track
             FROM unnest($1::text[]) AS n(name)
             LEFT JOIN osm.way w ON w.tags->>'name' = n.name OR w.tags->>'name:ko' = n.name
            GROUP BY n.name ORDER BY n.name`,
          [planMap.way_names],
        )
      ).rows.map((r) => ({ name: r.name, proposed: Number(r.proposed), track: Number(r.track) }))
    : [];
  const chosen = lineId ?? (cand.rows.length === 1 ? cand.rows[0]!.line_id : null);
  if (chosen && !cand.rows.some((c) => c.line_id === chosen))
    throw new DomainError('validation', `노선 ${chosen} 은 계획 ${planId} 의 신설·연장 노선이 아님`, {
      violations: [{ rule: 'plan_osm_transfer', path: 'line_id', message: '계획의 신설·연장 노선만' }],
    });
  let before: LineOsmMap | null = null;
  let after: LineOsmMap | null = null;
  if (chosen) {
    const r = await db.query<{ m: LineOsmMap | null }>(
      `SELECT to_jsonb(m) - 'line_id' AS m FROM line_osm_map m WHERE m.line_id = $1`,
      [chosen],
    );
    before = r.rows[0]?.m ?? null;
    if (before)
      before = { ...before, relation_ids: before.relation_ids.map(Number), way_ids: before.way_ids.map(Number) };
    const base = before ?? EMPTY_LINE_MAP;
    after = {
      ...base,
      way_names: uniq([...base.way_names, ...(planMap?.way_names ?? [])]),
      way_ids: uniq([...base.way_ids, ...(planMap?.way_ids ?? [])]),
      relation_ids: uniq([...base.relation_ids, ...(planMap?.relation_ids ?? [])]),
      // 공사 중 선로를 받아야 계획 선형(osm_construction)이 된다
      include_construction: true,
      note: [base.note, `계획 ${planId} OSM 계획 선로에서 이관`].filter(Boolean).join('\n'),
    };
  }
  return {
    plan_id: plan.id,
    plan_name: plan.name_ko,
    plan_osm_map: planMap,
    candidates: cand.rows,
    line_id: chosen,
    line_osm_map_before: before,
    line_osm_map_after: after,
    names,
  };
}

/** 미리 보기 → 적용 op(노선 osm_map 갱신 + 계획 osm_map 비우기) */
export function planOsmTransferOps(pv: PlanOsmTransferPreview): Op[] {
  const m = pv.plan_osm_map;
  if (!m || (!m.way_names.length && !m.way_ids.length && !m.relation_ids.length))
    throw new DomainError('validation', `계획 ${pv.plan_id} 에 옮길 OSM 계획 선로가 없음`, {
      violations: [{ rule: 'plan_osm_transfer', path: 'osm_map', message: '계획 OSM 계획 선로가 비어 있음' }],
    });
  if (!pv.line_id || !pv.line_osm_map_after)
    throw new DomainError('validation', '옮길 노선을 고르세요(계획의 신설·연장 노선)', {
      violations: [{ rule: 'plan_osm_transfer', path: 'line_id', message: '노선 필요' }],
    });
  return [
    { op: 'update', entity_type: 'line', id: pv.line_id, data: { osm_map: pv.line_osm_map_after } },
    { op: 'update', entity_type: 'plan', id: pv.plan_id, data: { osm_map: null } },
  ];
}
