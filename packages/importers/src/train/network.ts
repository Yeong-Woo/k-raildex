/**
 * 열차 단위 시간표 수집기가 쓰는 망 정보와 해석기.
 * - 정거장 해석(ST-33): 자료 역명을 정규화(공백·끝 "역"·괄호 부역명·"(출발)/(도착)" 제거)해 후보 운행 노선의 철도 노선 위 정거장의
 *   역 그룹 이름·정거장 이름·별칭(alias·former·sub·source_raw — 역 그룹·정거장 둘 다)과 맞춘다. 한 이름에 정거장이 여럿이면
 *   앞뒤 정차역과 같은 노선을 고른다. 못 맞추면 NULL(보고서에 원문·건수·비슷한 이름).
 * - 운행 노선 배정(ST-15): 운행 노선 대응표(service_source_route — 자료 종류·코드 → 후보 운행 노선 여럿)에서 해석된 정차역이 운행 노선의 철도 노선에
 *   가장 많은 쪽. 대응이 없으면 운행 노선 없이 전체 노선으로 정거장만 해석한다.
 * - 열차번호대(train_number_range): 번호 접두·끝 숫자가 범위 안인 가장 좁은 번호대 — 주 운행 노선(ST-23)·등급·방향(홀짝 규칙).
 */
import type { Queryable } from '@k-raildex/domain';
import { baseKey } from '../timetable/names';

export interface TLineStation {
  id: string;
  line_id: string;
  station_id: string;
  seq: number;
  status: string;
  line_role: string | null;
  /** 여객 정거장이 아님(역 그룹 종류 operational·freight·depot·junction, 코레일 등급 조차장·신호장·신호소) */
  non_passenger?: boolean;
}

export interface TService {
  id: string;
  name_ko: string;
  kind: string;
  line_ids: string[];
}

export interface TRange {
  id: string;
  operator_id: string;
  code_prefix: string | null;
  range_from: number;
  range_to: number;
  train_class_id: string | null;
  parity_rule: string | null;
  service_ids: string[];
}

export interface TrainNetwork {
  lineStations: Map<string, TLineStation>;
  stationNames: Map<string, string>;
  lineNames: Map<string, string>;
  services: Map<string, TService>;
  /** `${dataset_key}|${source_code}` → 후보 운행 노선(ord 순) */
  sourceRoutes: Map<string, string[]>;
  /** 이름 키 → 정거장 id */
  nameIndex: Map<string, Set<string>>;
  /** 열차 등급·차량 형식 이름 키 → id */
  classByName: Map<string, string>;
  stockByName: Map<string, string>;
  ranges: TRange[];
  /** 노선코드(external_ref 역할 line_code) → 노선 */
  lineCodeLines: Map<string, string[]>;
  /** 노선 → 운영기관(ord 순, role operator) */
  lineOperators: Map<string, string[]>;
  operators: Map<string, string>;
  sources: Set<string>;
}

const add = <K, V>(m: Map<K, Set<V>>, k: K, v: V) => {
  const s = m.get(k) ?? new Set<V>();
  m.set(k, s);
  s.add(v);
};

/** 등급·차량 형식 이름 키: 공백·하이픈·밑줄·끝 "호" 제거, 소문자(KTX_산천 = KTX-산천, 무궁화 = 무궁화호) */
export const looseKey = (s: string): string =>
  s
    .replace(/[\s\-_·]/g, '')
    .replace(/호$/, '')
    .toLowerCase();

/** 역명 키 후보: 정규화 이름(괄호·"(출발)/(도착)"·끝 "역"·공백 제거). 끝 숫자("미아4"·"청라언덕3")는 노선 구분이라 떼지 않는다 */
export function nameKeys(raw: string): string[] {
  return [baseKey(raw.replace(/\((출발|도착)\)\s*$/, ''))];
}

export async function loadTrainNetwork(db: Queryable): Promise<TrainNetwork> {
  const ls = await db.query<TLineStation & { ls_name: string | null; st_name: string; line_name: string }>(
    `SELECT ls.id, ls.line_id, ls.station_id, ls.seq, ls.status, l.line_role, ls.name_ko AS ls_name,
            (s.kind <> 'station' OR coalesce(ls.korail_class IN ('yard', 'signal_station', 'signal_post'), false)) AS non_passenger,
            s.name_ko AS st_name, l.name_ko AS line_name
       FROM line_station ls JOIN line l ON l.id = ls.line_id JOIN station s ON s.id = ls.station_id
      WHERE ls.deleted_at IS NULL AND l.deleted_at IS NULL AND s.deleted_at IS NULL`,
  );
  const lineStations = new Map<string, TLineStation>();
  const stationNames = new Map<string, string>();
  const lineNames = new Map<string, string>();
  const byStation = new Map<string, string[]>();
  const nameIndex = new Map<string, Set<string>>();
  for (const r of ls.rows) {
    lineStations.set(r.id, {
      id: r.id,
      line_id: r.line_id,
      station_id: r.station_id,
      seq: r.seq,
      status: r.status,
      line_role: r.line_role,
      non_passenger: r.non_passenger,
    });
    stationNames.set(r.station_id, r.st_name);
    lineNames.set(r.line_id, r.line_name);
    (byStation.get(r.station_id) ?? byStation.set(r.station_id, []).get(r.station_id)!).push(r.id);
    add(nameIndex, baseKey(r.st_name), r.id);
    if (r.ls_name) add(nameIndex, baseKey(r.ls_name), r.id);
  }
  const names = await db.query<{ entity_id: string; name: string }>(
    `SELECT n.entity_id, n.name FROM entity_name n
      WHERE n.kind IN ('alias', 'former', 'sub', 'source_raw') AND n.lang = 'ko'
        AND (n.entity_id LIKE 'stn-%' OR n.entity_id LIKE 'ls-%')`,
  );
  for (const n of names.rows) {
    const k = baseKey(n.name);
    if (!k) continue;
    if (lineStations.has(n.entity_id)) add(nameIndex, k, n.entity_id);
    else for (const id of byStation.get(n.entity_id) ?? []) add(nameIndex, k, id);
  }
  const sv = await db.query<{ id: string; name_ko: string; kind: string; line_ids: string[] | null }>(
    `SELECT s.id, s.name_ko, s.kind,
            (SELECT array_agg(sl.line_id ORDER BY sl.seq) FROM service_line sl WHERE sl.service_id = s.id) AS line_ids
       FROM service s WHERE s.deleted_at IS NULL`,
  );
  const services = new Map(sv.rows.map((r) => [r.id, { ...r, line_ids: r.line_ids ?? [] }]));
  const sr = await db.query<{ dataset_key: string; source_code: string; service_id: string }>(
    `SELECT r.dataset_key, r.source_code, r.service_id FROM service_source_route r
       JOIN service s ON s.id = r.service_id AND s.deleted_at IS NULL
      ORDER BY r.dataset_key, r.source_code, r.ord, r.service_id`,
  );
  const sourceRoutes = new Map<string, string[]>();
  for (const r of sr.rows) {
    const k = `${r.dataset_key}|${r.source_code}`;
    (sourceRoutes.get(k) ?? sourceRoutes.set(k, []).get(k)!).push(r.service_id);
  }
  const named = async (table: string, prefix: string) => {
    const r = await db.query<{ id: string; name: string }>(
      `SELECT t.id, t.name_ko AS name FROM ${table} t WHERE t.deleted_at IS NULL
       UNION ALL
       SELECT n.entity_id, n.name FROM entity_name n JOIN ${table} t ON t.id = n.entity_id AND t.deleted_at IS NULL
        WHERE n.kind IN ('alias', 'former', 'abbr', 'source_raw') AND n.entity_id LIKE '${prefix}%'`,
    );
    const m = new Map<string, string>();
    for (const x of r.rows) if (!m.has(looseKey(x.name))) m.set(looseKey(x.name), x.id);
    return m;
  };
  const classByName = await named('train_class', 'tc-');
  const stockByName = await named('rolling_stock_model', 'rsm-');
  const rg = await db.query<TRange & { service_ids: string[] | null }>(
    `SELECT r.id, r.operator_id, r.code_prefix, r.range_from, r.range_to, r.train_class_id, r.parity_rule,
            (SELECT array_agg(s.service_id ORDER BY s.service_id) FROM train_number_range_service s WHERE s.range_id = r.id) AS service_ids
       FROM train_number_range r WHERE r.deleted_at IS NULL`,
  );
  const ranges = rg.rows.map((r) => ({ ...r, service_ids: r.service_ids ?? [] }));
  const lc = await db.query<{ code: string; line_id: string }>(
    `SELECT DISTINCT e.code, e.entity_id AS line_id FROM external_ref e
       JOIN ref_external_system x ON x.code = e.system
       JOIN line l ON l.id = e.entity_id AND l.deleted_at IS NULL
      WHERE x.code_role = 'line_code' ORDER BY 1, 2`,
  );
  const lineCodeLines = new Map<string, string[]>();
  for (const r of lc.rows) (lineCodeLines.get(r.code) ?? lineCodeLines.set(r.code, []).get(r.code)!).push(r.line_id);
  const lo = await db.query<{ line_id: string; operator_id: string }>(
    `SELECT line_id, operator_id FROM line_operator WHERE role = 'operator' ORDER BY line_id, ord, operator_id`,
  );
  const lineOperators = new Map<string, string[]>();
  for (const r of lo.rows)
    (lineOperators.get(r.line_id) ?? lineOperators.set(r.line_id, []).get(r.line_id)!).push(r.operator_id);
  const op = await db.query<{ id: string; name_ko: string }>(
    `SELECT id, name_ko FROM operator WHERE deleted_at IS NULL`,
  );
  const src = await db.query<{ id: string }>(`SELECT id FROM source WHERE deleted_at IS NULL`);
  return {
    lineStations,
    stationNames,
    lineNames,
    services,
    sourceRoutes,
    nameIndex,
    classByName,
    stockByName,
    ranges,
    lineCodeLines,
    lineOperators,
    operators: new Map(op.rows.map((r) => [r.id, r.name_ko])),
    sources: new Set(src.rows.map((r) => r.id)),
  };
}

// ---------------------------------------------------------------- 열차번호대

/** 열차번호 → 맞는 번호대 중 가장 좁은 것(운영기관을 주면 그 기관만) */
export function rangeOf(net: Pick<TrainNetwork, 'ranges'>, trainNo: string, operatorId?: string): TRange | null {
  const m = /^([A-Za-z]*)\D*?(\d+)$/.exec(trainNo);
  if (!m) return null;
  const prefix = (m[1] ?? '').toUpperCase();
  const n = Number(m[2]);
  let best: TRange | null = null;
  for (const r of net.ranges) {
    if (operatorId && r.operator_id !== operatorId) continue;
    if ((r.code_prefix ?? '').toUpperCase() !== prefix) continue;
    if (n < r.range_from || n > r.range_to) continue;
    if (!best || r.range_to - r.range_from < best.range_to - best.range_from) best = r;
  }
  return best;
}

/**
 * 열차번호 접두 → 그 열차의 운영기관(ST-42): 접두가 train_number_range.code_prefix 로 등록된 운영기관.
 * 번호가 범위 안인 번호대가 있으면 가장 좁은 것의 운영기관, 없으면 그 접두를 쓰는 운영기관이 하나뿐일 때 그 기관.
 * 접두가 없거나(숫자만) 대응이 없으면 null(호출 쪽이 판 운영기관을 쓴다).
 */
export function prefixOperator(
  net: Pick<TrainNetwork, 'ranges'>,
  trainNo: string,
  preferOperator?: string | null,
): string | null {
  const m = /^([A-Za-z]+)\D*?(\d+)$/.exec(trainNo);
  if (!m) return null;
  const prefix = m[1]!.toUpperCase();
  const withPrefix = net.ranges.filter((r) => (r.code_prefix ?? '').toUpperCase() === prefix);
  // 자료를 낸 쪽(노선 운영기관)이 그 접두를 쓰면 그 기관 — 번호가 등록 범위를 벗어나도(9호선 E9902 가 코레일의 E 1~9999 임시 번호대로 가지 않게)
  if (preferOperator && withPrefix.some((r) => r.operator_id === preferOperator)) return preferOperator;
  const byNo = rangeOf(net, trainNo);
  if (byNo && (byNo.code_prefix ?? '').toUpperCase() === prefix) return byNo.operator_id;
  const ops = new Set(withPrefix.map((r) => r.operator_id));
  return ops.size === 1 ? [...ops][0]! : null;
}

/**
 * 숫자만 있는 열차번호를 그 운영기관 번호대의 접두로 맞춘다(2026-12-02): 서울교통공사 시각표는 자기 열차의 접두를 생략한다
 * (3018 — 번호대·코레일 자료는 S3018, 5호선 SMRT5001). 접두 없는 번호대에 드는 번호(KTX 101 등)와, 접두가 하나로 정해지지 않는 번호는 그대로.
 */
export function canonicalTrainNo(net: Pick<TrainNetwork, 'ranges'>, operatorId: string, trainNo: string): string {
  if (!/^\d+$/.test(trainNo)) return trainNo;
  const n = Number(trainNo);
  const hit = net.ranges.filter((r) => r.operator_id === operatorId && n >= r.range_from && n <= r.range_to);
  if (!hit.length || hit.some((r) => !r.code_prefix)) return trainNo;
  const prefixes = new Set(hit.map((r) => r.code_prefix!));
  return prefixes.size === 1 ? `${[...prefixes][0]!}${trainNo}` : trainNo;
}

/**
 * 방향이 없는 자료의 기본 규칙(2026-12-02 사용자 결정): 열차번호 짝수 = 상행, 홀수 = 하행.
 * 서울교통공사 시각표(방향 있음)의 10,916개 운행에서 100% 일치 — 코레일 광역 운행정보(방향 칸 없음)에 쓴다.
 */
export function evenUpDirection(trainNo: string): 'up' | 'down' | null {
  const m = /(\d+)$/.exec(trainNo);
  return m ? (Number(m[1]) % 2 === 0 ? 'up' : 'down') : null;
}

/** 번호대 홀짝 규칙 → 방향 */
export function parityDirection(range: TRange | null, trainNo: string): 'up' | 'down' | null {
  const m = /(\d+)$/.exec(trainNo);
  if (!range || !m) return null;
  const odd = Number(m[1]) % 2 === 1;
  if (range.parity_rule === 'odd_down_even_up') return odd ? 'down' : 'up';
  if (range.parity_rule === 'odd_up_even_down') return odd ? 'up' : 'down';
  return null;
}

// ---------------------------------------------------------------- 정거장 해석

export type StopFlag = 'ok' | 'prefix' | 'off_service' | 'ambiguous' | 'unresolved';

export interface ResolvedSeq {
  ids: (string | null)[];
  flags: StopFlag[];
}

const LIVE = new Set(['operating', 'suspended']);

export class StopResolver {
  private cache = new Map<string, TLineStation[]>();
  constructor(private readonly net: TrainNetwork) {}

  /** 이름 → 후보 정거장(노선 묶음 안). 운영 중 정거장이 있으면 그것만 */
  candidates(raw: string, lines: Set<string> | null, cacheKey = ''): TLineStation[] {
    const ck = `${cacheKey}|${raw}`;
    const hit = this.cache.get(ck);
    if (hit) return hit;
    let out: TLineStation[] = [];
    for (const k of nameKeys(raw)) {
      const ids = this.net.nameIndex.get(k);
      if (!ids) continue;
      const c = [...ids].map((id) => this.net.lineStations.get(id)!).filter((x) => !lines || lines.has(x.line_id));
      if (c.length) {
        const live = c.filter((x) => LIVE.has(x.status));
        out = live.length ? live : c;
        // 여객 정거장이 있으면 조차장·신호장 등은 뺀다(대전 = 대전조차장 이름 "대전")
        const pax = out.filter((x) => !x.non_passenger);
        if (pax.length) out = pax;
        break;
      }
    }
    this.cache.set(ck, out);
    return out;
  }

  /**
   * 줄임 이름(운행정보 "가락시"·"1동대"·"4이촌" — 앞 숫자·"지하"를 떼고) → 운행 노선의 철도 노선 위에서 이름이 그것으로 시작하는 역 그룹이
   * 하나뿐일 때 그 정거장들(기존 kric-train-ops 의 접두 일치 규칙). 보고서에 "접두 일치"로 따로 보인다.
   */
  prefixCandidates(raw: string, lines: Set<string>, cacheKey: string): TLineStation[] {
    const ck = `prefix|${cacheKey}|${raw}`;
    const hit = this.cache.get(ck);
    if (hit) return hit;
    const k = nameKeys(raw)[0]!.replace(/^[1-9]|^지하/, '');
    let out: TLineStation[] = [];
    if (k.length >= 2) {
      const pick = (keys: string[]) => {
        const c = new Map<string, TLineStation>();
        for (const key of keys)
          for (const id of this.net.nameIndex.get(key) ?? []) {
            const x = this.net.lineStations.get(id)!;
            if (lines.has(x.line_id) && LIVE.has(x.status) && !x.non_passenger) c.set(id, x);
          }
        return [...c.values()];
      };
      // 뗀 이름이 그대로 있으면 그것("4서울" = 서울), 없으면 그것으로 시작하는 이름
      let list = pick([k]);
      if (!list.length) list = pick([...this.net.nameIndex.keys()].filter((key) => key.startsWith(k)));
      if (new Set(list.map((x) => x.station_id)).size === 1) out = list;
    }
    this.cache.set(ck, out);
    return out;
  }

  /**
   * 정차 이름 순서 → 정거장. lines 가 있으면 그 노선 위에서 먼저 찾고, 없으면 전체 노선에서 찾아 off_service 로 표시.
   * 후보가 여럿이면 앞뒤 정차역의 노선과 같은 것(앞 정차역 우선), 그래도 여럿이면 같은 역 그룹 안에서 기지선 등을 뺀 하나.
   */
  resolve(names: string[], lineOrder: string[] | null): ResolvedSeq {
    const lines = lineOrder ? new Set(lineOrder) : null;
    const cacheKey = lineOrder ? lineOrder.join(',') : '*';
    const ord = (lineId: string) => {
      const i = lineOrder ? lineOrder.indexOf(lineId) : -1;
      return i < 0 ? 1e6 : i;
    };
    const cand: TLineStation[][] = [];
    const flags: StopFlag[] = [];
    for (const n of names) {
      let c = lines ? this.candidates(n, lines, cacheKey) : [];
      let f: StopFlag = 'ok';
      if (!c.length && lines) {
        c = this.prefixCandidates(n, lines, cacheKey);
        if (c.length) f = 'prefix';
      }
      if (!c.length) {
        c = this.candidates(n, null, '*');
        if (lines && c.length) f = 'off_service';
      }
      if (!c.length) f = 'unresolved';
      cand.push(c);
      flags.push(f);
    }
    const ids: (string | null)[] = cand.map((c) => (c.length === 1 ? c[0]!.id : null));
    const lineOf = (i: number) => (ids[i] ? this.net.lineStations.get(ids[i])!.line_id : null);
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 0; i < cand.length; i++) {
        if (ids[i] || cand[i]!.length < 2) continue;
        const prev = i > 0 ? lineOf(i - 1) : null;
        const next = i < cand.length - 1 ? lineOf(i + 1) : null;
        const prevC = i > 0 && !ids[i - 1] ? new Set(cand[i - 1]!.map((x) => x.line_id)) : null;
        const nextC = i < cand.length - 1 && !ids[i + 1] ? new Set(cand[i + 1]!.map((x) => x.line_id)) : null;
        const scored = cand[i]!.map((x) => ({
          x,
          s:
            (x.line_id === prev ? 3 : prevC?.has(x.line_id) ? 1 : 0) +
            (x.line_id === next ? 2 : nextC?.has(x.line_id) ? 1 : 0) -
            (x.line_role ? 0.5 : 0),
        }));
        scored.sort((a, b) => b.s - a.s);
        const top = scored[0]!;
        if (top.s > 0 && (scored.length < 2 || scored[1]!.s < top.s)) {
          ids[i] = top.x.id;
          changed = true;
        }
      }
    }
    // 남은 것: 모두 같은 역 그룹이면 기지선 등을 뺀 하나(그래도 여럿이면 노선 순서 첫 정거장)
    for (let i = 0; i < cand.length; i++) {
      if (ids[i] || cand[i]!.length < 2) continue;
      const stns = new Set(cand[i]!.map((x) => x.station_id));
      if (stns.size === 1) {
        const main = cand[i]!.filter((x) => !x.line_role);
        // 운행 노선의 철도 노선 순서, 없으면 노선 id 순
        const pick = [...(main.length ? main : cand[i]!)].sort(
          (a, b) => ord(a.line_id) - ord(b.line_id) || a.line_id.localeCompare(b.line_id),
        )[0]!;
        ids[i] = pick.id;
      } else flags[i] = 'ambiguous';
    }
    return { ids, flags };
  }

  /** 못 맞춘 이름의 비슷한 이름(역 그룹 이름) — 부분 문자열 또는 한 글자 차이 */
  similar(raw: string, limit = 4): string[] {
    const k = nameKeys(raw)[0]!;
    const out = new Set<string>();
    if (k.length < 2) return [];
    const variants = [k, k.replace(/^(신|지하)/, ''), k.replace(/\d+$/, '')].filter((v) => v.length >= 2);
    for (const [key, ids] of this.net.nameIndex) {
      if (out.size >= limit) break;
      const near =
        variants.some((v) => key === v || (key.length >= 2 && (key.includes(v) || v.includes(key)))) ||
        (Math.abs(key.length - k.length) <= 1 && editDistance(key, k) <= 1);
      if (!near) continue;
      const first = this.net.lineStations.get([...ids][0]!)!;
      out.add(`${this.net.stationNames.get(first.station_id)}(${first.station_id})`);
    }
    return [...out];
  }
}

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}
