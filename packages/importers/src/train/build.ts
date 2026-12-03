/**
 * 자료 조각 → 판별 열차 운행(순수 함수, DB 는 망 정보만 읽음).
 * - 조각마다 운영기관·운행 노선(대응표 + 정차 정거장 검사, ST-15)·정거장(ST-33)을 정한다.
 * - 같은 (운영기관, 열차번호, 요일 원문) 조각을 합친다(ST-23): KTX·일반열차는 늘 합치고(여러 노선축 시트에 실린 열차),
 *   운행정보·서울 시각표는 이어지는 조각만(앞 조각 끝 역 = 다음 조각 첫 역, 1시간 안) 합친다 — 이어지지 않으면 다른 열차로 보고
 *   열차 키가 겹치므로 요일 원문 뒤에 " #<자료 코드>" 를 붙이고 보고서에 남긴다.
 * - 주 운행 노선 = 열차번호대가 가리키는 운행 노선(조각 운행 노선 중), 없으면 정차역이 가장 많은 조각의 운행 노선. 나머지 = 경유 운행 노선.
 *   번호대가 조각에 없는 운행 노선 하나만 가리키면 그 운행 노선이 주 운행 노선(시트를 걸치는 순환 운행 노선 — 2026-12-04).
 */
import { baseKey } from '../timetable/names';
import {
  opsDays,
  seoulDays,
  stopTime,
  timetableDays,
  unwrapMidnight,
  type ParsedFile,
  type RawPiece,
  type RawStop,
  type TrainFormat,
  type TripDays,
  type TripDirection,
  type TripRunType,
} from './model';
import {
  looseKey,
  canonicalTrainNo,
  evenUpDirection,
  parityDirection,
  prefixOperator,
  rangeOf,
  StopResolver,
  type StopFlag,
  type TrainNetwork,
} from './network';

export interface BuildOptions {
  format: TrainFormat;
  /** 운행 노선 대응표의 자료 종류(service_source_route.dataset_key) */
  datasetKey: string;
  /** 판 운영기관(표준데이터는 노선코드로 기관별 판을 나눈다) */
  operatorId: string;
  splitByOperator?: boolean;
  /** KTX 시간표: 편성이 등급 이름과 맞지 않을 때의 등급 이름 */
  defaultClassName?: string;
}

export interface BuiltStop {
  seq: number;
  line_station_id: string | null;
  raw_name: string;
  arr_sec: number | null;
  dep_sec: number | null;
  /** false = 통과(자료가 밝힌 경우만) */
  stops: boolean;
}

export interface BuiltTrip {
  operator_id: string;
  train_no: string;
  service_id: string | null;
  via_service_ids: string[];
  train_class_id: string | null;
  rolling_stock_model_id: string | null;
  run_type: TripRunType;
  direction: TripDirection | null;
  days: number;
  special_days: string[];
  days_raw: string;
  origin_raw: string | null;
  dest_raw: string | null;
  note: string | null;
  source_ref: string;
  stops: BuiltStop[];
}

export interface NameStat {
  count: number;
  routes: Set<string>;
  /** 이 이름이 나온 조각의 운행 노선(별칭 제안 후보 노선 — ST-39) */
  services: Set<string>;
  /** 해석한 정거장 → 건수(접두 일치) */
  resolved?: Map<string, number>;
}

export interface Diagnostics {
  pieces: number;
  merged_trips: number;
  unresolved: Map<string, NameStat>;
  ambiguous: Map<string, NameStat>;
  off_service: Map<string, NameStat>;
  prefix: Map<string, NameStat & { station?: string }>;
  /** 자료 코드 → 배정 실패 이유·조각 수 */
  assign_fail: Map<string, { reason: string; pieces: number; label: string }>;
  assign_ok: Map<string, Map<string, number>>;
  day_fail: Map<string, number>;
  class_unmapped: Map<string, number>;
  stock_unmapped: Map<string, number>;
  key_collisions: string[];
  notes: string[];
}

export interface BuiltEdition {
  operator_id: string;
  trips: BuiltTrip[];
  data_as_of: string | null;
  diag: Diagnostics;
}

const newDiag = (): Diagnostics => ({
  pieces: 0,
  merged_trips: 0,
  unresolved: new Map(),
  ambiguous: new Map(),
  off_service: new Map(),
  prefix: new Map(),
  assign_fail: new Map(),
  assign_ok: new Map(),
  day_fail: new Map(),
  class_unmapped: new Map(),
  stock_unmapped: new Map(),
  key_collisions: [],
  notes: [],
});

const bump = <K>(m: Map<K, number>, k: K) => m.set(k, (m.get(k) ?? 0) + 1);
const bumpName = (m: Map<string, NameStat>, k: string, route: string, service: string | null, ls?: string | null) => {
  const s = m.get(k) ?? { count: 0, routes: new Set<string>(), services: new Set<string>() };
  m.set(k, s);
  s.count++;
  s.routes.add(route);
  if (service) s.services.add(service);
  if (ls) {
    s.resolved ??= new Map();
    s.resolved.set(ls, (s.resolved.get(ls) ?? 0) + 1);
  }
};

interface RStop extends RawStop {
  ls: string | null;
  station: string | null;
  /** 조각이 겹친 접속역에서 다른 조각이 고른 정거장 */
  alt?: string | null;
}
interface RPiece {
  p: RawPiece;
  operator_id: string;
  service_id: string | null;
  stops: RStop[];
}

export function daysOf(format: TrainFormat, raw: string): TripDays | null {
  if (format === 'ops') return opsDays(raw);
  if (format === 'seoul') return seoulDays(raw);
  return timetableDays(raw);
}

export function buildTrips(parsed: ParsedFile, net: TrainNetwork, opts: BuildOptions): BuiltEdition[] {
  const resolver = new StopResolver(net);
  const editions = new Map<string, { pieces: RPiece[]; diag: Diagnostics; asOf: string | null }>();
  const edOf = (op: string) => {
    let e = editions.get(op);
    if (!e) editions.set(op, (e = { pieces: [], diag: newDiag(), asOf: null }));
    return e;
  };
  const noOperator = new Map<string, number>();

  // 자료 코드 → 운영기관 후보(표준데이터: 노선코드의 노선 · 대응표 운행 노선의 노선 → 노선 운영기관)
  const routeOperators = (code: string): string[] => {
    const lines = new Set(net.lineCodeLines.get(code) ?? []);
    for (const s of net.sourceRoutes.get(`${opts.datasetKey}|${code}`) ?? [])
      for (const l of net.services.get(s)?.line_ids ?? []) lines.add(l);
    const ops: string[] = [];
    for (const l of lines) for (const o of net.lineOperators.get(l) ?? []) if (!ops.includes(o)) ops.push(o);
    return ops;
  };
  // 판 운영기관 = 자료를 낸 곳(표준데이터는 노선코드의 노선 운영기관별로 판을 나눈다)
  const editionOperatorOf = (p: RawPiece): string | null => {
    if (!opts.splitByOperator) return opts.operatorId;
    const ops = routeOperators(p.route_code);
    if (!ops.length) return null;
    if (ops.length === 1) return ops[0]!;
    const byRange = ops.filter((o) => rangeOf(net, p.train_no, o));
    return byRange[0] ?? ops[0]!;
  };
  // 열차 운영기관 = 자료가 밝힌 기관 · 열차번호 접두의 번호대 운영기관(ST-42 — K 코레일, S 서울교통공사) · 판 운영기관
  // 그 노선(운행 노선)을 운영하는 기관 가운데 접두를 쓰는 기관이 하나면 그 기관을 먼저(9호선 E9902 — 범위 밖 번호가 코레일 임시 번호대로 가지 않게)
  const tripOperatorOf = (p: RawPiece, editionOp: string): string => {
    if (p.operator_id) return p.operator_id;
    const onRoute = routeOperators(p.route_code).filter((o) => prefixOperator(net, p.train_no, o) === o);
    return (onRoute.length === 1 ? onRoute[0]! : prefixOperator(net, p.train_no)) ?? editionOp;
  };

  const scoreCache = new Map<string, string | null>();
  for (const p of parsed.pieces) {
    const edOp = editionOperatorOf(p);
    if (!edOp) {
      bump(noOperator, `${p.route_code} ${p.route_label ?? ''}`.trim());
      continue;
    }
    const op = tripOperatorOf(p, edOp);
    p.train_no = canonicalTrainNo(net, op, p.train_no);
    const ed = edOf(edOp);
    ed.diag.pieces++;
    if (p.data_as_of && (!ed.asOf || p.data_as_of > ed.asOf)) ed.asOf = p.data_as_of;
    unwrapMidnight(p.stops);
    // 자정 넘김으로 범위(47:59:59)를 넘은 시각은 버렸다 — 시각이 하나도 없는 정차는 뺀다
    const before = p.stops.length;
    p.stops = p.stops.filter((s) => s.arr !== null || s.dep !== null);
    if (p.stops.length < before)
      ed.diag.notes.push(`시각 범위 밖 정차 ${before - p.stops.length}개 뺌: ${p.source_ref}`);
    if (!p.stops.length) continue;
    // 운행 노선 배정은 서는 정거장만으로(통과하는 운전 정거장이 점수를 흐리지 않게)
    const stopNames = p.stops.filter((s) => !s.pass).map((s) => s.name);
    const names = p.stops.map((s) => s.name);
    const cands = net.sourceRoutes.get(`${opts.datasetKey}|${p.route_code}`) ?? [];
    let serviceId: string | null = null;
    const label = p.route_label ?? '';
    if (!cands.length) {
      const f = ed.diag.assign_fail.get(p.route_code) ?? { reason: '대응표 없음', pieces: 0, label };
      ed.diag.assign_fail.set(p.route_code, f);
      f.pieces++;
    } else {
      const sk = `${p.route_code}|${stopNames.join(',')}`;
      if (!scoreCache.has(sk)) {
        const scored = cands
          .map((id, ord) => {
            const lines = new Set(net.services.get(id)?.line_ids ?? []);
            return { id, ord, n: stopNames.filter((n) => resolver.candidates(n, lines, id).length > 0).length };
          })
          // 같은 점수면 철도 노선 범위가 좁은 운행 노선(대경선 열차가 경부선 전체를 가진 1호선으로 가지 않게), 그다음 대응표 순서
          .sort(
            (a, b) =>
              b.n - a.n ||
              (net.services.get(a.id)?.line_ids.length ?? 0) - (net.services.get(b.id)?.line_ids.length ?? 0) ||
              a.ord - b.ord,
          );
        const top = scored[0]!;
        scoreCache.set(sk, top.n === 0 ? null : top.id);
      }
      serviceId = scoreCache.get(sk) ?? null;
      if (!serviceId) {
        const f = ed.diag.assign_fail.get(p.route_code) ?? {
          reason: `정차역이 후보 운행 노선(${cands.join(', ')}) 노선에 없음`,
          pieces: 0,
          label,
        };
        ed.diag.assign_fail.set(p.route_code, f);
        f.pieces++;
      } else {
        const m = ed.diag.assign_ok.get(p.route_code) ?? new Map<string, number>();
        ed.diag.assign_ok.set(p.route_code, m);
        bump(m, serviceId);
      }
    }
    const lineOrder = serviceId ? (net.services.get(serviceId)?.line_ids ?? []) : null;
    const r = resolver.resolve(names, lineOrder);
    const stops: RStop[] = p.stops.map((s, i) => {
      const ls = r.ids[i] ?? null;
      const f: StopFlag = r.flags[i]!;
      if (f === 'unresolved') bumpName(ed.diag.unresolved, s.name, p.route_code, serviceId);
      else if (f === 'ambiguous') bumpName(ed.diag.ambiguous, s.name, p.route_code, serviceId);
      else if (f === 'off_service') bumpName(ed.diag.off_service, s.name, p.route_code, serviceId);
      else if (f === 'prefix') {
        bumpName(ed.diag.prefix, s.name, p.route_code, serviceId, ls);
        if (ls) ed.diag.prefix.get(s.name)!.station = net.stationNames.get(net.lineStations.get(ls)!.station_id);
      }
      return { ...s, ls, station: ls ? net.lineStations.get(ls)!.station_id : null };
    });
    ed.pieces.push({ p, operator_id: op, service_id: serviceId, stops });
  }

  const out: BuiltEdition[] = [];
  for (const [edOp, ed] of [...editions.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const groups = new Map<string, RPiece[]>();
    // 일반열차 시간표: 다른 시트(경유 노선)의 조각에 비고(운행일)가 빠져 있으면 같은 열차의 하나뿐인 운행일을 따른다
    // (동해선 1804 "월화수목금" + 대구선 1804 "" → 한 열차. 안 그러면 경유 구간만 가진 열차가 따로 생긴다)
    const daysOfTrain = new Map<string, Set<string>>();
    if (opts.format === 'intercity')
      for (const rp of ed.pieces) {
        const k = `${rp.operator_id}|${rp.p.train_no}`;
        if (rp.p.days_raw) (daysOfTrain.get(k) ?? daysOfTrain.set(k, new Set()).get(k)!).add(rp.p.days_raw);
      }
    for (const rp of ed.pieces) {
      const only = daysOfTrain.get(`${rp.operator_id}|${rp.p.train_no}`);
      if (!rp.p.days_raw && only?.size === 1) {
        rp.p = { ...rp.p, days_raw: [...only][0]! };
        ed.diag.notes.push(
          `운행일이 빈 조각을 같은 열차의 운행일로: ${rp.p.train_no} ${rp.p.source_ref} → "${rp.p.days_raw}"`,
        );
      }
      const k = `${rp.operator_id}|${rp.p.train_no}|${rp.p.days_raw}`;
      (groups.get(k) ?? groups.set(k, []).get(k)!).push(rp);
    }
    const trips: BuiltTrip[] = [];
    const seenKey = new Set<string>();
    for (const [k, ps] of groups) {
      const chains = opts.format === 'ktx' || opts.format === 'intercity' ? [ps] : chainPieces(ps);
      for (const [ci, chain] of chains.entries()) {
        const t = combine(chain, net, opts, ed.diag);
        if (!t) continue;
        if (chain.length > 1) ed.diag.merged_trips++;
        let key = `${t.operator_id}|${t.train_no}|${t.days_raw}`;
        if (ci > 0 || seenKey.has(key)) {
          t.days_raw = `${t.days_raw} #${chain[0]!.p.route_code}`;
          ed.diag.key_collisions.push(`${k} → "${t.days_raw}" (${t.source_ref})`);
          key = `${t.operator_id}|${t.train_no}|${t.days_raw}`;
        }
        seenKey.add(key);
        trips.push(t);
      }
    }
    trips.sort(
      (a, b) =>
        a.operator_id.localeCompare(b.operator_id) ||
        a.train_no.localeCompare(b.train_no, undefined, { numeric: true }) ||
        a.days_raw.localeCompare(b.days_raw),
    );
    for (const [k, v] of noOperator) ed.diag.notes.push(`운영기관을 정하지 못한 자료 코드 ${k} (열차 ${v}) — 건너뜀`);
    out.push({ operator_id: edOp, trips, data_as_of: ed.asOf ?? parsed.data_as_of, diag: ed.diag });
  }
  return out;
}

const firstT = (rp: RPiece) => Math.min(...rp.stops.map(stopTime).filter((x) => x >= 0));
const lastT = (rp: RPiece) => Math.max(...rp.stops.map((s) => s.arr ?? s.dep ?? -1));
const stopKey = (s: RStop) => s.station ?? `raw:${baseKey(s.name)}`;

/** 이어지는 조각끼리 사슬로(앞 조각 끝 역 = 다음 조각 첫 역, 1시간 안) */
function chainPieces(ps: RPiece[]): RPiece[][] {
  if (ps.length === 1) return [ps];
  const sorted = [...ps].sort((a, b) => firstT(a) - firstT(b));
  const chains: RPiece[][] = [];
  for (const rp of sorted) {
    const ch = chains.find((c) => {
      const last = c[c.length - 1]!;
      const gap = firstT(rp) - lastT(last);
      return gap >= -60 && gap <= 3600 && stopKey(last.stops[last.stops.length - 1]!) === stopKey(rp.stops[0]!);
    });
    if (ch) ch.push(rp);
    else chains.push([rp]);
  }
  return chains;
}

function combine(chain: RPiece[], net: TrainNetwork, opts: BuildOptions, diag: Diagnostics): BuiltTrip | null {
  const head = chain[0]!;
  // 다른 조각에 모두 들어 있는 조각(경유 노선 시트의 일부 구간)인데 같은 역의 시각이 5분 넘게 다르면 자료 오류 —
  // 더 온전한 조각의 시각을 쓰고 이 조각의 정차는 버린다(운행 노선 배정에는 그대로 센다)
  const dropped = new Set<RPiece>();
  const tOf = (s: RStop) => s.dep ?? s.arr ?? 0;
  for (const a of chain)
    for (const b of chain) {
      if (a === b || dropped.has(b) || a.stops.length >= b.stops.length) continue;
      const bt = new Map<string, number[]>();
      for (const s of b.stops) (bt.get(stopKey(s)) ?? bt.set(stopKey(s), []).get(stopKey(s))!).push(tOf(s) % 86400);
      if (!a.stops.every((s) => bt.has(stopKey(s)))) continue;
      const far = a.stops.filter((s) => bt.get(stopKey(s))!.every((t) => Math.abs(t - (tOf(s) % 86400)) > 300));
      if (far.length) {
        dropped.add(a);
        diag.notes.push(
          `다른 조각과 시각이 어긋나는 부분 조각을 버림: ${a.p.train_no} ${a.p.source_ref} (${far.map((s) => s.name).join('·')}) — ${b.p.source_ref} 를 따름`,
        );
        break;
      }
    }
  let all: (RStop & { from: RPiece })[] = chain
    .filter((rp) => !dropped.has(rp))
    .flatMap((rp) => rp.stops.map((s) => ({ ...s, from: rp })));
  if (!all.length) return null;
  if (chain.length > 1) {
    // 조각마다 자정 넘김을 따로 폈으므로, 합친 운행의 폭이 18시간을 넘으면 이른 시각을 다음 날로
    const ts = all.flatMap((s) => [s.arr, s.dep]).filter((x): x is number => x !== null);
    if (Math.max(...ts) - Math.min(...ts) > 18 * 3600)
      all = all.map((s) => ({
        ...s,
        arr: s.arr !== null && s.arr < 43200 ? s.arr + 86400 : s.arr,
        dep: s.dep !== null && s.dep < 43200 ? s.dep + 86400 : s.dep,
      }));
    all.sort(
      (a, b) =>
        Math.min(a.arr ?? Infinity, a.dep ?? Infinity) - Math.min(b.arr ?? Infinity, b.dep ?? Infinity) ||
        stopTime(a) - stopTime(b),
    );
  }
  // 이웃한 같은 역(조각이 겹치는 접속역)은 한 정차로
  const merged: (RStop & { from: RPiece })[] = [];
  for (const s of all) {
    const prev = merged[merged.length - 1];
    if (prev && prev.from !== s.from && stopKey(prev) === stopKey(s)) {
      const ts = [prev.arr, prev.dep, s.arr, s.dep].filter((x): x is number => x !== null);
      const lo = Math.min(...ts);
      const hi = Math.max(...ts);
      if (lo !== hi) {
        prev.arr = lo;
        prev.dep = hi;
      } else if (prev.dep === null && s.dep !== null) prev.dep = s.dep;
      if (!prev.ls && s.ls) {
        prev.ls = s.ls;
        prev.station = s.station;
      } else if (prev.ls && s.ls && prev.ls !== s.ls) prev.alt = s.ls;
      continue;
    }
    merged.push({ ...s });
  }
  // 접속역 정거장: 다음 정차역 노선과 같은 쪽(조각 경계)
  const lineOf = (id: string | null | undefined) => (id ? net.lineStations.get(id)?.line_id : undefined);
  merged.forEach((s, i) => {
    const nextLine = lineOf(merged[i + 1]?.ls);
    if (s.alt && nextLine && lineOf(s.alt) === nextLine && lineOf(s.ls) !== nextLine) s.ls = s.alt;
  });
  const stops: BuiltStop[] = merged.map((s, i) => ({
    seq: i + 1,
    line_station_id: s.ls,
    raw_name: s.name,
    arr_sec: s.arr,
    dep_sec: s.dep,
    stops: !s.pass,
  }));
  const last = stops[stops.length - 1]!;
  if (stops.length > 1 && last.arr_sec === null) {
    last.arr_sec = last.dep_sec;
    last.dep_sec = null;
  }
  for (const s of stops)
    if (s.arr_sec !== null && s.dep_sec !== null && s.dep_sec < s.arr_sec) {
      diag.notes.push(`도착보다 이른 출발(바꿔 넣음): ${head.p.train_no} ${s.raw_name}`);
      [s.arr_sec, s.dep_sec] = [s.dep_sec, s.arr_sec];
    }

  // 주 운행 노선·경유 운행 노선
  const range = rangeOf(net, head.p.train_no, head.operator_id);
  const svcStops = new Map<string, number>();
  for (const rp of chain)
    if (rp.service_id) svcStops.set(rp.service_id, (svcStops.get(rp.service_id) ?? 0) + rp.stops.length);
  const bySize = [...svcStops.entries()].sort((a, b) => b[1] - a[1]);
  const viaRange = bySize.find(([id]) => range?.service_ids.includes(id));
  // 번호대가 가리키는 운행 노선이 조각(시트)의 운행 노선에 없고 하나뿐이면 그 운행 노선(서해·장항선 순환처럼 시트를 걸치는 운행 노선, 2026-12-04).
  // 조각의 운행 노선은 모두 경유로 남는다
  const rangeOnly =
    !viaRange && range?.service_ids.length === 1 && net.services.has(range.service_ids[0]!)
      ? range.service_ids[0]!
      : null;
  const primary = rangeOnly ?? (viaRange ?? bySize[0])?.[0] ?? null;
  const primaryPiece = chain.find((rp) => rp.service_id === primary) ?? head;

  // 운행일
  const days = head.p.days ?? daysOf(opts.format, head.p.days_raw);
  if (!days) bump(diag.day_fail, head.p.days_raw);

  // 등급·차량 형식
  const stockRaw = chain.map((rp) => rp.p.stock_raw).find(Boolean) ?? null;
  const classRaw = chain.map((rp) => rp.p.class_raw).find(Boolean) ?? null;
  let classId: string | null;
  if (opts.format === 'ktx') {
    classId =
      (stockRaw && net.classByName.get(looseKey(stockRaw))) ||
      net.classByName.get(looseKey(opts.defaultClassName ?? 'KTX')) ||
      null;
  } else if (opts.format === 'intercity') {
    classId = classRaw ? (net.classByName.get(looseKey(classRaw)) ?? null) : null;
    if (classRaw && !classId) bump(diag.class_unmapped, classRaw);
  } else classId = range?.train_class_id ?? null;
  const stockId = stockRaw ? (net.stockByName.get(looseKey(stockRaw)) ?? null) : null;
  if (stockRaw && !stockId) bump(diag.stock_unmapped, stockRaw);

  const notes = [...new Set(chain.flatMap((rp) => rp.p.notes))];
  const direction =
    primaryPiece.p.direction ??
    (opts.format === 'ops' ? (parityDirection(range, head.p.train_no) ?? evenUpDirection(head.p.train_no)) : null);
  return {
    operator_id: head.operator_id,
    train_no: head.p.train_no,
    service_id: primary,
    via_service_ids: bySize.map(([id]) => id).filter((id) => id !== primary),
    train_class_id: classId,
    rolling_stock_model_id: stockId,
    run_type: primaryPiece.p.run_type,
    direction,
    days: days?.days ?? 0,
    special_days: days?.special_days ?? [],
    days_raw: head.p.days_raw,
    origin_raw: chain.map((rp) => rp.p.origin_raw).find(Boolean) ?? null,
    dest_raw:
      [...chain]
        .reverse()
        .map((rp) => rp.p.dest_raw)
        .find(Boolean) ?? null,
    note: notes.length ? notes.join(' · ') : null,
    source_ref: chain.map((rp) => rp.p.source_ref).join('; '),
    stops,
  };
}
