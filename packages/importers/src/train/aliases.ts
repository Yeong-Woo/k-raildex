/**
 * 줄임 역명 → 정거장 원문 이름 별칭 제안(ST-33·ST-39).
 * 미리 보기에서 (a) 못 푼 원문 역명과 (b) 접두 일치(임시 규칙)로 푼 원문 역명마다 후보 정거장을 골라
 * 정거장(line_station)에 entity_name {kind source_raw} 를 더하는 변경 묶음을 **draft 로만** 제출한다(C-8 — 반영은 관리 앱 승인).
 * - (b) 접두 일치: 그 이름으로 해석된 정거장(들).
 * - (a) 못 푼 이름: 그 이름이 나온 조각의 운행 노선의 철도 노선 위 여객 정거장 중 이름 유사도가 가장 높은 역 그룹 — 같은 점수가 둘 이상이거나
 *   후보가 없으면 draft 에 넣지 않고 "수기 확인 필요"로 보고한다.
 * - 정거장에 이미 같은 이름(종류 무관)이 있거나, 아직 처리되지 않은 수집기 draft 가 같은 (정거장, 이름)을 제안했으면 건너뛴다.
 * 승인되면 정거장 해석(network.ts)이 source_raw 별칭을 이름 색인에 넣으므로 다음 수집부터 정확 일치로 풀린다.
 */
import { readEntity, submitDraft, type Queryable } from '@k-raildex/domain';
import type { NameStat } from './build';
import { nameKeys, type TLineStation, type TrainNetwork } from './network';

const LIVE = new Set(['operating', 'suspended']);

/** 변경 묶음 meta.proposal 값(이미 제안됨 검사에 쓴다) */
export const ALIAS_PROPOSAL = 'train_source_raw_alias';

export interface AliasCandidate {
  station_id: string;
  station_name: string;
  score: number;
  basis: string;
}

export interface AliasDecision {
  raw: string;
  kind: 'unresolved' | 'prefix';
  count: number;
  routes: string[];
  /** 확실한 후보 — 별칭을 더할 정거장 */
  line_station_ids: string[];
  station_id: string | null;
  basis: string;
  /** 사람이 볼 후보(상위 몇 개) */
  candidates: AliasCandidate[];
  /** 수기 확인 필요 이유(확실하지 않을 때) */
  manual: string | null;
}

/** 이름 유사도(정규화 키 v → 후보 이름 키 n): 같음 100 · 앞부분 80 · 포함 60 · 글자 순서대로 포함(첫 글자 같음) 40 · 순서대로 포함 30 */
export function nameScore(v: string, n: string): number {
  if (v.length < 2 || !n) return 0;
  if (n === v) return 100;
  if (n.startsWith(v)) return 80;
  if (n.includes(v)) return 60;
  let i = 0;
  for (const ch of n) if (ch === v[i]) i++;
  if (i < v.length) return 0;
  return n[0] === v[0] ? 40 : 30;
}

/** 원문 키 변형과 감점: 앞 숫자(호선)·끝 숫자(호선)·앞 "지하"·앞 "신"(새 정거장 구분)을 뗀 것 */
export function rawVariants(raw: string): { v: string; penalty: number; how: string }[] {
  const k = nameKeys(raw)[0]!;
  const out: { v: string; penalty: number; how: string }[] = [{ v: k, penalty: 0, how: '원문' }];
  const push = (v: string, penalty: number, how: string) => {
    if (v.length >= 2 && !out.some((x) => x.v === v)) out.push({ v, penalty, how });
  };
  push(k.replace(/^[1-9]/, ''), 1, '앞 숫자 뗌');
  push(k.replace(/\d+$/, ''), 1, '끝 숫자 뗌');
  push(k.replace(/^지하/, ''), 1, '앞 "지하" 뗌');
  push(k.replace(/^신/, ''), 2, '앞 "신" 뗌');
  return out;
}

const LEVEL: Record<number, string> = {
  100: '이름 같음',
  80: '이름 앞부분',
  60: '이름에 포함',
  40: '글자 순서대로 포함(첫 글자 같음)',
  30: '글자 순서대로 포함',
};

/** 정거장 → 이름 키(역 그룹 이름·정거장 이름·별칭) */
function keysByLineStation(net: TrainNetwork): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  for (const [key, ids] of net.nameIndex) for (const id of ids) (m.get(id) ?? m.set(id, new Set()).get(id)!).add(key);
  return m;
}

/** 이름 하나의 제안 판단(순수 함수) */
export function decideAlias(
  raw: string,
  stat: NameStat,
  kind: 'unresolved' | 'prefix',
  net: TrainNetwork,
  keyIndex: Map<string, Set<string>> = keysByLineStation(net),
): AliasDecision {
  const base: Omit<AliasDecision, 'line_station_ids' | 'station_id' | 'basis' | 'candidates' | 'manual'> = {
    raw,
    kind,
    count: stat.count,
    routes: [...stat.routes].sort(),
  };
  const stName = (id: string) => net.stationNames.get(id) ?? id;
  if (kind === 'prefix') {
    const ls = [...(stat.resolved?.keys() ?? [])].filter((id) => net.lineStations.has(id)).sort();
    const stns = [...new Set(ls.map((id) => net.lineStations.get(id)!.station_id))];
    if (stns.length !== 1)
      return {
        ...base,
        line_station_ids: [],
        station_id: null,
        basis: '',
        candidates: stns.map((s) => ({ station_id: s, station_name: stName(s), score: 0, basis: '접두 일치' })),
        manual: stns.length ? '접두 일치로 푼 역 그룹이 여럿' : '해석한 정거장 없음',
      };
    const s = stns[0]!;
    return {
      ...base,
      line_station_ids: ls,
      station_id: s,
      basis: `접두 일치 — 운행 노선의 철도 노선 위에서 "${nameKeys(raw)[0]!.replace(/^[1-9]|^지하/, '')}"(으)로 시작하는 역 그룹이 ${stName(s)} 하나`,
      candidates: [{ station_id: s, station_name: stName(s), score: 80, basis: '접두 일치' }],
      manual: null,
    };
  }
  const lines = new Set<string>();
  for (const sv of stat.services) for (const l of net.services.get(sv)?.line_ids ?? []) lines.add(l);
  if (!lines.size)
    return {
      ...base,
      line_station_ids: [],
      station_id: null,
      basis: '',
      candidates: [],
      manual: '운행 노선이 배정되지 않은 조각에서만 나옴(후보 노선 없음)',
    };
  const variants = rawVariants(raw);
  // 역 그룹별 최고 점수
  const best = new Map<string, { score: number; basis: string; ls: Set<string> }>();
  for (const x of net.lineStations.values() as Iterable<TLineStation>) {
    if (!lines.has(x.line_id) || !LIVE.has(x.status) || x.non_passenger) continue;
    let top = 0;
    let basis = '';
    for (const key of keyIndex.get(x.id) ?? [])
      for (const v of variants) {
        const sc = nameScore(v.v, key);
        if (!sc) continue;
        const s = sc - v.penalty;
        if (s > top) {
          top = s;
          basis = `${LEVEL[sc]}: "${v.v}"(${v.how}) ↔ "${key}"`;
        }
      }
    if (!top) continue;
    const e = best.get(x.station_id);
    if (!e || top > e.score)
      best.set(x.station_id, { score: top, basis, ls: new Set([x.id, ...(e && e.score === top ? e.ls : [])]) });
    else if (top === e.score) e.ls.add(x.id);
  }
  const ranked = [...best.entries()]
    .map(([station_id, e]) => ({
      station_id,
      station_name: stName(station_id),
      score: e.score,
      basis: e.basis,
      ls: e.ls,
    }))
    .sort((a, b) => b.score - a.score || a.station_id.localeCompare(b.station_id));
  const candidates = ranked.slice(0, 4).map(({ ls: _ls, ...c }) => c);
  const top = ranked[0];
  if (!top)
    return {
      ...base,
      line_station_ids: [],
      station_id: null,
      basis: '',
      candidates,
      manual: '운행 노선의 철도 노선 위 비슷한 이름 없음',
    };
  if (ranked[1] && ranked[1].score === top.score)
    return {
      ...base,
      line_station_ids: [],
      station_id: null,
      basis: '',
      candidates,
      manual: `같은 점수 후보 ${ranked.filter((r) => r.score === top.score).length}개`,
    };
  return {
    ...base,
    line_station_ids: [...top.ls].sort(),
    station_id: top.station_id,
    basis: top.basis,
    candidates,
    manual: null,
  };
}

export interface AliasProposalInput {
  datasetKey: string;
  sourceId: string;
  editionIds: string[];
  /** 판별 진단의 못 푼 이름·접두 일치 이름(여러 판이면 합친다) */
  unresolved: Map<string, NameStat>[];
  prefix: Map<string, NameStat>[];
  net: TrainNetwork;
  /** 제출하지 않고 판단만(시험·보고) */
  submit?: boolean;
  authorId?: string;
}

export interface AliasProposalResult {
  changeset_id: string | null;
  ops: { line_station_id: string; names: string[] }[];
  proposed: AliasDecision[];
  manual: AliasDecision[];
  skipped: { raw: string; line_station_id: string; reason: string }[];
}

const mergeStats = (ms: Map<string, NameStat>[]): Map<string, NameStat> => {
  const out = new Map<string, NameStat>();
  for (const m of ms)
    for (const [k, v] of m) {
      const e = out.get(k) ?? { count: 0, routes: new Set<string>(), services: new Set<string>() };
      out.set(k, e);
      e.count += v.count;
      for (const r of v.routes) e.routes.add(r);
      for (const s of v.services) e.services.add(s);
      if (v.resolved) {
        e.resolved ??= new Map();
        for (const [ls, n] of v.resolved) e.resolved.set(ls, (e.resolved.get(ls) ?? 0) + n);
      }
    }
  return out;
};

/** 별칭 제안 판단 + (submit 이면) draft 제출. 미리 보기 트랜잭션 밖에서 부른다(submitDraft 가 트랜잭션을 연다) */
export async function proposeSourceRawAliases(db: Queryable, x: AliasProposalInput): Promise<AliasProposalResult> {
  const keyIndex = keysByLineStation(x.net);
  const decisions: AliasDecision[] = [];
  for (const [raw, st] of [...mergeStats(x.unresolved)].sort((a, b) => b[1].count - a[1].count))
    decisions.push(decideAlias(raw, st, 'unresolved', x.net, keyIndex));
  for (const [raw, st] of [...mergeStats(x.prefix)].sort((a, b) => b[1].count - a[1].count))
    decisions.push(decideAlias(raw, st, 'prefix', x.net, keyIndex));
  const manual = decisions.filter((d) => d.manual);
  const sure = decisions.filter((d) => !d.manual);
  const lsIds = [...new Set(sure.flatMap((d) => d.line_station_ids))];
  // 이미 있는 이름(종류 무관)
  const have = new Set(
    (
      await db.query<{ entity_id: string; name: string }>(
        `SELECT entity_id, name FROM entity_name WHERE entity_id = ANY($1::text[])`,
        [lsIds],
      )
    ).rows.map((r) => `${r.entity_id}|${r.name}`),
  );
  // 아직 처리되지 않은 수집기 제안
  const pending = new Set(
    (
      await db.query<{ k: string }>(
        `SELECT (a->>'line_station_id') || '|' || (a->>'name') AS k
           FROM changeset c CROSS JOIN LATERAL jsonb_array_elements(coalesce(c.meta->'aliases', '[]'::jsonb)) a
          WHERE c.status = 'draft' AND c.origin = 'importer' AND c.meta->>'proposal' = $1`,
        [ALIAS_PROPOSAL],
      )
    ).rows.map((r) => r.k),
  );
  const skipped: AliasProposalResult['skipped'] = [];
  const byLs = new Map<string, { name: string; d: AliasDecision }[]>();
  const proposed: AliasDecision[] = [];
  for (const d of sure) {
    let any = false;
    for (const ls of d.line_station_ids) {
      const k = `${ls}|${d.raw}`;
      if (have.has(k)) skipped.push({ raw: d.raw, line_station_id: ls, reason: '정거장에 같은 이름이 이미 있음' });
      else if (pending.has(k))
        skipped.push({ raw: d.raw, line_station_id: ls, reason: '처리 전 수집기 draft 가 이미 제안함' });
      else {
        (byLs.get(ls) ?? byLs.set(ls, []).get(ls)!).push({ name: d.raw, d });
        any = true;
      }
    }
    if (any) proposed.push(d);
  }
  const editions = x.editionIds.join(', ');
  const ops: AliasProposalResult['ops'] = [];
  const changeOps: {
    op: 'update';
    entity_type: 'line_station';
    id: string;
    data: unknown;
    expected_version: number;
  }[] = [];
  for (const [ls, adds] of [...byLs].sort((a, b) => a[0].localeCompare(b[0]))) {
    ops.push({ line_station_id: ls, names: adds.map((a) => a.name) });
    if (!x.submit) continue;
    const cur = await readEntity(db, 'line_station', ls);
    if (!cur) continue;
    const names = (cur.names as Record<string, unknown>[] | undefined) ?? [];
    changeOps.push({
      op: 'update',
      entity_type: 'line_station',
      id: ls,
      expected_version: Number(cur.version),
      data: {
        names: [
          ...names,
          ...adds.map((a) => ({
            name: a.name,
            kind: 'source_raw',
            lang: 'ko',
            source_id: x.sourceId,
            note: `${x.datasetKey} 원문 역명 — 수집기 제안(근거: ${a.d.basis}; ${a.d.count}건, 자료 코드 ${a.d.routes.slice(0, 4).join('·')}; 판 ${editions})`,
          })),
        ],
      },
    });
  }
  let changesetId: string | null = null;
  if (x.submit && changeOps.length) {
    if (!x.authorId) throw new Error('별칭 제안 제출에는 작성자(authorId)가 필요하다');
    changesetId = await submitDraft(db, {
      title: `정거장 원문 이름 별칭 제안 — ${x.datasetKey} (${editions})`,
      rationale:
        `열차 시간표 수집기(train-timetable) 미리 보기에서 정거장으로 정확히 맞지 않은 원문 역명(줄임 이름)을 운행 노선의 철도 노선 위 정거장에 ` +
        `원문 이름(source_raw) 별칭으로 더하자는 제안. 판 ${editions}, 출처 ${x.sourceId}. 승인하면 다음 수집부터 정확 일치로 풀린다(ST-39).`,
      origin: 'importer',
      author_id: x.authorId,
      ops: changeOps,
      meta: {
        proposal: ALIAS_PROPOSAL,
        dataset_key: x.datasetKey,
        editions: x.editionIds,
        source_id: x.sourceId,
        aliases: ops.flatMap((o) =>
          o.names.map((name) => {
            const d = proposed.find((p) => p.raw === name)!;
            return {
              line_station_id: o.line_station_id,
              name,
              kind: d.kind,
              count: d.count,
              routes: d.routes,
              station_id: d.station_id,
              basis: d.basis,
              candidates: d.candidates,
            };
          }),
        ),
        manual: manual.map((d) => ({
          name: d.raw,
          kind: d.kind,
          count: d.count,
          reason: d.manual,
          candidates: d.candidates,
        })),
      },
    });
  }
  return { changeset_id: changesetId, ops, proposed, manual, skipped };
}

/** 보고서 마크다운 절 */
export function aliasReportMarkdown(r: AliasProposalResult, submitted: boolean): string {
  const esc = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|');
  const md: string[] = [
    '## 별칭 제안(--propose-aliases, ST-39)',
    '',
    submitted
      ? r.changeset_id
        ? `- draft 제출: **${r.changeset_id}** (op ${r.ops.length} — 정거장 ${r.ops.length}, 별칭 ${r.ops.reduce((a, o) => a + o.names.length, 0)}). 반영은 관리 앱 승인 뒤.`
        : '- 제출할 새 별칭 없음.'
      : '- 판단만(제출하지 않음).',
    `- 확실한 후보 ${r.proposed.length}종 · 수기 확인 필요 ${r.manual.length}종 · 건너뜀 ${r.skipped.length}건`,
    '',
  ];
  if (r.proposed.length) {
    md.push('| 원문 | 종류 | 건수 | 정거장 | 근거 |', '|---|---|---:|---|---|');
    for (const d of r.proposed)
      md.push(
        `| ${esc(d.raw)} | ${d.kind === 'prefix' ? '접두 일치' : '미해석'} | ${d.count} | ${esc(d.line_station_ids.join(', '))} | ${esc(d.basis)} |`,
      );
    md.push('');
  }
  if (r.manual.length) {
    md.push('### 수기 확인 필요', '', '| 원문 | 종류 | 건수 | 이유 | 후보(점수) |', '|---|---|---:|---|---|');
    for (const d of r.manual)
      md.push(
        `| ${esc(d.raw)} | ${d.kind === 'prefix' ? '접두 일치' : '미해석'} | ${d.count} | ${esc(d.manual)} | ${esc(
          d.candidates.map((c) => `${c.station_name}(${c.station_id}) ${c.score}`).join(', ') || '-',
        )} |`,
      );
    md.push('');
  }
  if (r.skipped.length)
    md.push('### 건너뜀', '', ...r.skipped.map((s) => `- ${esc(s.raw)} → ${s.line_station_id}: ${s.reason}`), '');
  return md.join('\n');
}
