/**
 * 노선 흡수 미리 보기(LG.7): 적용기(merge_line)가 할 일을 저장 없이 목록으로 — 붙일 위치, 옮길 정거장(새 id), 같은 역 그룹이라
 * 합칠 정거장, A 를 가리키는 행 수. 실제 적용은 같은 규칙의 applier mergeLine(dry_run 으로 결과도 미리 볼 수 있다).
 */
import type { Queryable } from './db';
import { DomainError } from './errors';

export interface MergeLinePreview {
  from: { id: string; name_ko: string; status: string | null; parent_line_id: string | null };
  into: { id: string; name_ko: string; status: string | null };
  /** 받을 노선의 이 정거장 뒤에 붙인다(null = 맨 앞) */
  after: { id: string; name: string } | null;
  /** 옮길 정거장(받을 노선 규칙의 새 id) */
  moving: { id: string; new_id: string; station_id: string; name: string; status: string }[];
  /** 받을 노선에 같은 역 그룹이 있어 하나로 합칠 정거장 */
  twins: { id: string; into_id: string; station_id: string; name: string }[];
  /** A 를 가리키는 행 수(표별) */
  references: { table: string; count: number }[];
  warnings: string[];
}

export async function mergeLinePreview(
  db: Queryable,
  fromId: string,
  intoId: string,
  afterId?: string | null,
): Promise<MergeLinePreview> {
  if (fromId === intoId) throw new DomainError('validation', '같은 노선으로 합칠 수 없음');
  const line = async (id: string) =>
    (
      await db.query<{ id: string; name_ko: string; status: string | null; parent_line_id: string | null }>(
        `SELECT id, name_ko, status, parent_line_id FROM line WHERE id = $1 AND deleted_at IS NULL`,
        [id],
      )
    ).rows[0];
  const from = await line(fromId);
  const into = await line(intoId);
  if (!from) throw new DomainError('not_found', `노선 ${fromId} 가 없음`);
  if (!into) throw new DomainError('not_found', `노선 ${intoId} 가 없음`);
  type Stop = { id: string; station_id: string; seq: number; branch: string | null; name: string; status: string };
  const stops = async (id: string) =>
    (
      await db.query<Stop>(
        `SELECT x.id, x.station_id, x.seq, x.branch, coalesce(x.name_ko, s.name_ko) AS name, x.status
           FROM line_station x JOIN station s ON s.id = x.station_id
          WHERE x.line_id = $1 AND x.deleted_at IS NULL ORDER BY x.seq`,
        [id],
      )
    ).rows;
  const a = await stops(fromId);
  const b = await stops(intoId);
  const byStation = new Map(b.map((x) => [x.station_id, x]));
  let after: Stop | undefined;
  if (afterId) {
    after = b.find((x) => x.id === afterId);
    if (!after) throw new DomainError('validation', `${afterId} 는 ${intoId} 의 정거장이 아님`);
  } else {
    const twins = a.map((x) => byStation.get(x.station_id)).filter((x): x is Stop => !!x);
    after = twins.length ? twins[twins.length - 1] : [...b].reverse().find((x) => !x.branch);
  }
  const { rows: taken } = await db.query<{ id: string }>(
    `SELECT id FROM entity WHERE type = 'line_station' UNION SELECT old_id FROM id_redirect`,
  );
  const used = new Set(taken.map((r) => r.id));
  const suffix = intoId.replace(/^line-/, '');
  const moving: MergeLinePreview['moving'] = [];
  const twins: MergeLinePreview['twins'] = [];
  for (const x of a) {
    const t = byStation.get(x.station_id);
    if (t) {
      twins.push({ id: x.id, into_id: t.id, station_id: x.station_id, name: x.name });
      continue;
    }
    const base = `ls-${suffix}--${x.station_id.replace(/^stn-/, '')}`;
    let id = base;
    for (let k = 2; used.has(id) && id !== x.id; k++) id = `${base}-${k}`;
    used.add(id);
    moving.push({ id: x.id, new_id: id, station_id: x.station_id, name: x.name, status: x.status });
  }
  const refs = await db.query<{ table: string; count: number }>(
    `SELECT t AS table, c::int AS count FROM (
       SELECT 'plan_line' AS t, count(*) AS c FROM plan_line WHERE line_id = $1
       UNION ALL SELECT 'service_line', count(*) FROM service_line WHERE line_id = $1
       UNION ALL SELECT 'facility_line', count(*) FROM facility_line WHERE line_id = $1
       UNION ALL SELECT 'line_operator', count(*) FROM line_operator WHERE line_id = $1
       UNION ALL SELECT 'line_geometry', count(*) FROM line_geometry WHERE line_id = $1 AND deleted_at IS NULL
       UNION ALL SELECT 'line_osm_map', count(*) FROM line_osm_map WHERE line_id = $1
       UNION ALL SELECT 'line(합칠 철도 노선·본선)', count(*) FROM line
                  WHERE (parent_line_id = $1 OR branch_of_id = $1) AND id <> $2 AND deleted_at IS NULL
     ) q WHERE c > 0`,
    [fromId, intoId],
  );
  const warnings: string[] = [];
  if (from.parent_line_id && from.parent_line_id !== intoId)
    warnings.push(`합칠 노선이 ${from.parent_line_id} 로 적혀 있음 — 다른 노선에 합치는지 확인`);
  if (moving.some((m) => m.status !== 'operating'))
    warnings.push('옮길 정거장 중 운영 중이 아닌 것이 있음 — 개통 때는 상태·개통일·역번호를 함께 고친다');
  if (into.status !== 'operating' && into.status !== 'suspended')
    warnings.push(`받을 노선 상태가 ${into.status ?? '착공 전'} — 보통은 운영 중 노선에 합친다`);
  return {
    from,
    into,
    after: after ? { id: after.id, name: after.name } : null,
    moving,
    twins,
    references: refs.rows,
    warnings,
  };
}
