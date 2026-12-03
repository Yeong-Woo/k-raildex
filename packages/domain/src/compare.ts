/**
 * 자료 대조(docs/design/data-compare-review.md DC-1~DC-6): 외부 기준 자료(ext)와 도감 값이 엇갈린 칸을 사람이 고른다.
 * - 목록: ext.v_compare_item(0007) — 한 행 = 고칠 개체 하나의 칸 하나 + 자료별 후보.
 * - 고르기: 값 + 그 값의 출처로 op 를 만든다(적용은 호출하는 쪽이 변경 묶음 하나로 — 도메인 적용기). 같은 칸의 옛 출처 연결은 새 출처로 바꾼다.
 * - 도감 유지: ext.compare_decision(대조 상태 — 도감 사실이 아니라 ext 스키마, EXT-2). 후보 지문이 바뀌면 다시 오른다(DC-5).
 */
import type { CompareItem, CompareKeep, ComparePick, CompareList } from '@k-raildex/contracts';
import type { Op } from './applier';
import type { Queryable } from './db';
import { DomainError } from './errors';
import { readEntity } from './repo';

type AnyObject = Record<string, unknown>;

export interface CompareListQuery {
  kind?: string;
  q?: string;
  region?: string;
  dataset?: string;
  limit: number;
  offset: number;
}

export async function compareList(db: Queryable, o: CompareListQuery): Promise<CompareList> {
  const where: string[] = [];
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (o.q) {
    const x = p(`%${o.q}%`);
    where.push(`(name_ko ILIKE ${x} OR target_id ILIKE ${x} OR station_id ILIKE ${x} OR line_name ILIKE ${x})`);
  }
  if (o.region) where.push(`region_code = ${p(o.region)}`);
  if (o.dataset) where.push(`candidates @> ${p(JSON.stringify([{ dataset_id: o.dataset }]))}::jsonb`);
  const base = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const counts = await db.query<{ kind: string; n: number }>(
    `SELECT kind, count(*)::int AS n FROM ext.v_compare_item ${base} GROUP BY kind`,
    params,
  );
  const kindWhere = o.kind ? `${base ? `${base} AND` : 'WHERE'} kind = ${p(o.kind)}` : base;
  const total = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ext.v_compare_item ${kindWhere}`, params);
  const rows = await db.query<CompareItem>(
    `SELECT kind, target_type, target_id, field, ours, candidates, candidates_sha, station_id, name_ko, line_id, line_name, region_code
       FROM ext.v_compare_item ${kindWhere}
      ORDER BY kind, line_name NULLS LAST, name_ko, field
      LIMIT ${p(o.limit)} OFFSET ${p(o.offset)}`,
    params,
  );
  return {
    counts: Object.fromEntries(counts.rows.map((r) => [r.kind, r.n])),
    items: rows.rows.map((r) => ({
      ...r,
      candidates: r.candidates.map((c) => ({ ...c, distance_m: c.distance_m === null ? null : Number(c.distance_m) })),
    })),
    total: total.rows[0]?.n ?? 0,
    limit: o.limit,
    offset: o.offset,
  };
}

const LANG: Record<string, string> = { name_ja: 'ja', name_zh_hans: 'zh-Hans', name_zh_hant: 'zh-Hant' };
const SRC_KEYS = ['source_id', 'field', 'locator', 'note'] as const;

/** 고칠 칸 → 개체 data(+ 그 칸의 출처 연결). 같은 개체를 여러 칸 고르면 한 op 로 합친다 */
export async function comparePickOps(db: Queryable, input: ComparePick): Promise<Op[]> {
  const byTarget = new Map<
    string,
    { type: 'station' | 'line_station'; id: string; data: AnyObject; srcField: Map<string, AnyObject> }
  >();
  for (const pk of input.picks) {
    const allowed: Record<string, string[]> = {
      address: ['address_road', 'address_jibun'],
      coord: ['geom'],
      code: ['station_code'],
      name: ['name_en', 'name_ja', 'name_zh_hans', 'name_zh_hant'],
      km: ['km'],
      opened: ['opened'],
    };
    if (!allowed[pk.kind]?.includes(pk.field))
      throw new DomainError('validation', `${pk.kind} 에서 고칠 수 없는 칸: ${pk.field}`);
    const lsOnly = ['address_road', 'address_jibun', 'geom', 'station_code', 'km', 'opened'];
    if (lsOnly.includes(pk.field) && pk.target_type !== 'line_station')
      throw new DomainError('validation', `${pk.field} 는 정거장(line_station)에만 있다`);
    if (LANG[pk.field] && pk.target_type !== 'station')
      throw new DomainError('validation', `${pk.field} 는 역 그룹 이름(번역)이다`);
    const k = `${pk.target_type}|${pk.target_id}`;
    let t = byTarget.get(k);
    if (!t) {
      const cur = (await readEntity(db, pk.target_type, pk.target_id)) as AnyObject | null;
      if (!cur) throw new DomainError('not_found', `${pk.target_type} ${pk.target_id} 가 없음`);
      t = { type: pk.target_type, id: pk.target_id, data: { __cur: cur }, srcField: new Map() };
      byTarget.set(k, t);
    }
    const cur = t.data.__cur as AnyObject;
    const v = pk.value.trim();
    if (pk.field === 'geom') {
      const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(v);
      if (!m) throw new DomainError('validation', `좌표는 "위도,경도": ${v}`);
      Object.assign(t.data, {
        geom: { lat: Number(m[1]), lng: Number(m[2]) },
        coord_source: 'official',
        coord_basis: null,
        coord_same_as_id: null,
      });
    } else if (pk.field === 'km') {
      const n = Number(v);
      if (!Number.isFinite(n)) throw new DomainError('validation', `거리는 숫자: ${v}`);
      t.data.km = n;
    } else if (pk.field === 'opened') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new DomainError('validation', `개통일은 YYYY-MM-DD: ${v}`);
      t.data.opened = { value: v, precision: 'day' };
    } else if (LANG[pk.field]) {
      const lang = LANG[pk.field]!;
      const names = (
        (t.data.names as AnyObject[] | undefined) ?? ((cur.names as AnyObject[]) ?? []).map((n) => ({ ...n }))
      ).filter((n) => !(n.kind === 'translation' && n.lang === lang));
      names.push({
        name: v,
        kind: 'translation',
        lang,
        valid_from: null,
        valid_to: null,
        source_id: pk.source_id,
        note: pk.locator ?? null,
      });
      t.data.names = names;
    } else t.data[pk.field] = v;
    // 출처: 번역 이름은 이름 항목의 source_id 로 — 그 밖은 field 를 단 출처 연결(같은 칸의 옛 연결을 바꾼다)
    if (!LANG[pk.field])
      t.srcField.set(pk.field, {
        source_id: pk.source_id,
        field: pk.field,
        locator: pk.locator ?? null,
        note: '자료 대조에서 고름',
      });
  }
  const ops: Op[] = [];
  for (const t of byTarget.values()) {
    const { __cur, ...data } = t.data as AnyObject & { __cur: AnyObject };
    if (t.srcField.size) {
      const keep = ((__cur.sources as AnyObject[]) ?? [])
        .filter((s) => !t.srcField.has(String(s.field)))
        .map((s) => Object.fromEntries(SRC_KEYS.map((k) => [k, s[k] ?? null])));
      data.sources = [...keep, ...t.srcField.values()];
    }
    ops.push({
      op: 'update',
      entity_type: t.type,
      id: t.id,
      data,
      ...(typeof __cur.version === 'number' ? { expected_version: __cur.version } : {}),
    } as Op);
  }
  return ops;
}

/** 고른 칸의 옛 판정(도감 유지)을 지운다 — 다음 대조는 새 값 기준 */
export async function compareClearDecisions(db: Queryable, picks: ComparePick['picks']): Promise<void> {
  for (const pk of picks)
    await db.query(
      `DELETE FROM ext.compare_decision WHERE kind = $1 AND target_type = $2 AND target_id = $3 AND field = $4`,
      [pk.kind, pk.target_type, pk.target_id, pk.field],
    );
}

/** 도감 값 유지 — 지금 목록의 후보 지문과 같을 때만(그사이 자료가 바뀌었으면 다시 보게) */
export async function compareKeep(db: Queryable, input: CompareKeep, userId: string | null): Promise<{ kept: number }> {
  let kept = 0;
  for (const it of input.items) {
    const cur = await db.query<{ candidates_sha: string }>(
      `SELECT candidates_sha FROM ext.v_compare_item WHERE kind = $1 AND target_type = $2 AND target_id = $3 AND field = $4`,
      [it.kind, it.target_type, it.target_id, it.field],
    );
    if (!cur.rows.length) throw new DomainError('not_found', `대조 목록에 없음: ${it.target_id} ${it.field}`);
    if (cur.rows[0]!.candidates_sha !== it.candidates_sha)
      throw new DomainError('version_conflict', `후보가 바뀜(다시 불러오기): ${it.target_id} ${it.field}`);
    await db.query(
      `INSERT INTO ext.compare_decision (kind, target_type, target_id, field, candidates_sha, decision, note, decided_by)
       VALUES ($1, $2, $3, $4, $5, 'keep_ours', $6, $7)
       ON CONFLICT (kind, target_type, target_id, field)
       DO UPDATE SET candidates_sha = EXCLUDED.candidates_sha, note = EXCLUDED.note, decided_by = EXCLUDED.decided_by, decided_at = now()`,
      [it.kind, it.target_type, it.target_id, it.field, it.candidates_sha, it.note ?? null, userId],
    );
    kept++;
  }
  return { kept };
}
