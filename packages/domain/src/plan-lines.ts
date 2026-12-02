/**
 * 계획에 노선 더하기(LG.6, 2026-11-30): [새 노선 만들기]·[다른 안 추가] — 노선 만들기와 계획 연결을 **한 변경 묶음**으로.
 * 착공 전 노선(상태 비움)은 신설·연장 계획 연결이 있어야 하므로(V-H21) 노선만 먼저 만들 수 없다.
 * - 새 노선: 계획 출처를 노선 출처로, 역할·대표 여부와 함께 계획 노선 목록 끝에 넣는다
 * - 다른 안: 기준 안(같은 계획의 신설·연장 노선)의 이름·범주·분류·합칠 철도 노선·시·도·출처를 물려받고 대표가 아닌 안으로 넣는다.
 *   정거장 복사를 고르면 기준 안의 정거장 역 그룹을 새 안의 정거장으로(역 그룹은 함께 쓰고 정거장은 노선마다, LG 결정).
 *   기준 안에 안 이름이 없으면 함께 붙인다(예: A안)
 */
import type { EntityType } from '@k-raildex/contracts';
import type { Op } from './applier';
import type { Queryable } from './db';
import { DomainError } from './errors';
import { readEntity } from './repo';

type AnyObject = Record<string, unknown>;

export interface PlanAddLineInput {
  /** 계획 version(If-Match) */
  plan_version: number;
  line: {
    id: string;
    name_ko?: string;
    name_en?: string | null;
    alternative_name?: string | null;
    category?: string | null;
    rail_class?: string | null;
    /** null = 착공 전(계획에서 계산, LG-2) */
    status?: 'under_construction' | null;
    parent_line_id?: string | null;
  };
  link: { role: string; is_representative?: boolean; note?: string | null };
  /** 다른 안: 기준 안 노선 id, 기준 안에 붙일 안 이름(비어 있을 때만), 정거장 복사 */
  alternative_of?: { line_id: string; base_alternative_name?: string | null; copy_stops?: boolean } | null;
  /** 다른 안: 대표 안의 근거(대표 아닌 안이 생기면 필수, V-H22) — 근거가 비어 있는 대표 연결에만 넣는다 */
  representative?: { source_id?: string | null; note?: string | null } | null;
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

export async function planAddLineOps(db: Queryable, planId: string, input: PlanAddLineInput): Promise<Op[]> {
  const plan = (await readEntity(db, 'plan', planId)) as AnyObject | null;
  if (!plan) throw new DomainError('not_found', `계획 ${planId} 가 없음`);
  const links = arr<AnyObject>(plan.lines);
  const alt = input.alternative_of ?? null;
  let base: AnyObject | null = null;
  if (alt) {
    const baseLink = links.find((l) => l.line_id === alt.line_id && (l.role === 'new' || l.role === 'extends'));
    if (!baseLink)
      throw new DomainError('validation', `기준 안 ${alt.line_id} 는 이 계획의 신설·연장 노선이 아님`, {
        violations: [
          { rule: 'schema', path: 'alternative_of.line_id', message: '이 계획의 신설·연장 노선을 고르세요' },
        ],
      });
    base = (await readEntity(db, 'line', alt.line_id)) as AnyObject;
    input = { ...input, link: { ...input.link, role: String(baseLink.role), is_representative: false } };
  }
  const planSources = arr<AnyObject>(plan.sources);
  const seen = new Set<string>();
  const sources = (base ? arr<AnyObject>(base.sources) : planSources)
    .filter((s) => (seen.has(String(s.source_id)) ? false : (seen.add(String(s.source_id)), true)))
    .map((s) => ({ source_id: s.source_id, locator: s.locator ?? null, note: s.note ?? null }));
  const L = input.line;
  const status = L.status ?? null;
  const data: AnyObject = {
    id: L.id,
    name_ko: (L.name_ko ?? '').trim() || (base?.name_ko as string | undefined) || String(plan.name_ko),
    name_en: L.name_en ?? base?.name_en ?? null,
    alternative_name: L.alternative_name?.trim() || null,
    category: L.category ?? base?.category ?? null,
    rail_class: L.rail_class ?? base?.rail_class ?? null,
    status,
    parent_line_id: L.parent_line_id ?? base?.parent_line_id ?? null,
    regions: base ? arr(base.regions) : arr(plan.regions),
    checked_at: new Date().toISOString().slice(0, 10),
    sources,
  };
  const ops: Op[] = [{ op: 'create', entity_type: 'line', data }];
  if (alt && base) {
    if (!base.alternative_name && alt.base_alternative_name?.trim())
      ops.push({
        op: 'update',
        entity_type: 'line',
        id: String(base.id),
        data: { alternative_name: alt.base_alternative_name.trim() },
      });
    if (alt.copy_stops) {
      const { rows } = await db.query<{ station_id: string; seq: number; branch: string | null }>(
        `SELECT station_id, seq, branch FROM line_station WHERE line_id = $1 AND deleted_at IS NULL ORDER BY seq`,
        [base.id],
      );
      const { rows: taken } = await db.query<{ id: string }>(`SELECT id FROM entity WHERE type = 'line_station'`);
      const used = new Set(taken.map((r) => r.id));
      const suffix = L.id.replace(/^line-/, '');
      for (const r of rows.filter((x) => !x.branch)) {
        let id = `ls-${suffix}--${r.station_id.replace(/^stn-/, '')}`;
        for (let n = 2; used.has(id); n++) id = `ls-${suffix}--${r.station_id.replace(/^stn-/, '')}-${n}`;
        used.add(id);
        ops.push({
          op: 'create',
          entity_type: 'line_station' as EntityType,
          data: {
            id,
            line_id: L.id,
            station_id: r.station_id,
            seq: r.seq,
            status: status === 'under_construction' ? 'under_construction' : 'planned',
            order_confirmed: false,
          },
        });
      }
    }
  }
  const rep = input.representative ?? null;
  const kept = links.map((l) =>
    alt &&
    rep &&
    (l.role === 'new' || l.role === 'extends') &&
    l.is_representative !== false &&
    !l.representative_source_id &&
    !String(l.representative_note ?? '').trim()
      ? { ...l, representative_source_id: rep.source_id || null, representative_note: rep.note?.trim() || null }
      : l,
  );
  ops.push({
    op: 'update',
    entity_type: 'plan',
    id: planId,
    expected_version: input.plan_version,
    data: {
      lines: [
        ...kept,
        {
          line_id: L.id,
          role: input.link.role,
          from_line_station_id: null,
          to_line_station_id: null,
          note: input.link.note ?? null,
          is_representative: input.link.is_representative ?? true,
          representative_source_id: null,
          representative_note: null,
          dropped: null,
          dropped_source_id: null,
        },
      ],
    },
  });
  return ops;
}
