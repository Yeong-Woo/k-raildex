/**
 * 관리 읽기 모델 — 열차 탭(ST-37)·역 그룹 시간표 탭(ST-38), docs/05-admin-app.md 6-2절·docs/04-api.md 4-5절.
 * - 열차 = 운영기관 + 열차번호 키(ST-14). 운행·정차는 기계적 데이터라 읽기만 한다(Q98 A).
 * - 문제 표시는 품질 규칙 X-trip-*(quality.ts)과 같은 조건: 미해석 정차 · 운행 노선 미배정 · 열차번호대 없음(v_trip_number_range) ·
 *   중련 후보(v_trip_coupling_candidate — 열차 관계로 이미 기록한 쌍은 뺀다).
 * - 미해석 정차의 원문 역명은 정거장 별칭 source_raw 제안(draft, ST-33·ST-39)으로 — 즉시 반영하지 않는다.
 * - 역 그룹 시간표: 판을 골라 정거장 × 운행 노선 × 운행 노선 방향 × 요일 구분 발차, 옛 역별 시간표 세트(ST-21)와 대조.
 */
import {
  codes,
  DAY_TYPE_BITS,
  dayTypesOf,
  daysLabel,
  isCode,
  secToHm,
  secToHms,
  type AdminDepartureGroup,
  type AdminLegacySet,
  type AdminStationTimetable,
  type AdminStopCandidates,
  type AdminTimetableCompare,
  type AdminTimetableEdition,
  type AdminTrainDetail,
  type AdminTrainList,
  type AdminTrainProblem,
  type AdminTrainProblems,
  type AdminTrainTrip,
  type AdminTrainTripSummary,
  type Code,
  type EntityName,
} from '@k-raildex/contracts';
import { submitDraft } from './applier';
import type { Queryable } from './db';
import { DomainError } from './errors';
import { readEntity } from './repo';

type Row = Record<string, unknown>;
type Ref = { id: string; name_ko: string };

const TODAY = `(now() AT TIME ZONE 'Asia/Seoul')::date`;
/** 품질 규칙·목록이 보는 판: 오늘 유효하거나 앞으로 시작할 판(지난 판은 빼고) */
export const ACTIVE_EDITION_SQL = (alias: string) => `(${alias}.valid_to IS NULL OR ${alias}.valid_to >= ${TODAY})`;
/** 중련 후보 쌍 중 열차 관계(operator_train_relation)로 이미 기록한 것 */
export const RELATION_RECORDED_SQL = (c: string) =>
  `EXISTS (SELECT 1 FROM operator_train_relation r WHERE r.operator_id = ${c}.operator_id
     AND ((r.train_no = ${c}.train_no AND r.related_train_no = ${c}.other_train_no)
       OR (r.train_no = ${c}.other_train_no AND r.related_train_no = ${c}.train_no)))`;

const REF = (a: string) =>
  `CASE WHEN ${a}.id IS NULL THEN NULL ELSE json_build_object('id', ${a}.id, 'name_ko', ${a}.name_ko) END`;
const NATURAL_ORDER = (col: string) =>
  `substring(${col} FROM '^[^0-9]*'), nullif(substring(${col} FROM '[0-9]+'), '')::numeric NULLS LAST, ${col}`;

const dirOf = (d: unknown): Code<'direction'> => (isCode('direction', d) ? d : 'unknown');
const runTypeOf = (r: unknown): Code<'runType'> => (isCode('runType', r) ? r : 'local');

// ------------------------------------------------------------------ 판

/** 판 목록(조건 SQL — 별칭 e = timetable_edition) */
async function editionsWhere(db: Queryable, cond: string, params: unknown[] = []): Promise<AdminTimetableEdition[]> {
  const { rows } = await db.query<Row>(
    `SELECT e.id, e.title, e.scope, json_build_object('id', o.id, 'name_ko', o.name_ko) AS operator,
            e.valid_from::text AS valid_from, e.valid_to::text AS valid_to, e.valid_basis, e.data_as_of::text AS data_as_of,
            e.source_id, e.import_run_id,
            CASE WHEN ce.id IS NOT NULL THEN 'current' WHEN e.valid_from > ${TODAY} THEN 'future' ELSE 'past' END AS state,
            (SELECT count(*) FROM train_trip t WHERE t.edition_id = e.id)::int AS trip_count
       FROM timetable_edition e JOIN operator o ON o.id = e.operator_id
       LEFT JOIN v_timetable_edition_current ce ON ce.id = e.id
      WHERE ${cond}
      ORDER BY e.valid_from DESC, e.id`,
    params,
  );
  return rows.map((r) => ({
    ...(r as unknown as AdminTimetableEdition),
    import_run_id: r.import_run_id == null ? null : Number(r.import_run_id),
  }));
}

/** 관리 판 목록(모든 판, 최신 먼저) */
export async function adminTimetableEditions(db: Queryable): Promise<AdminTimetableEdition[]> {
  return editionsWhere(db, 'true');
}

/** 판 선택값: 없거나 'current' = 오늘 유효한 판 전부, 'all' = 모든 판, 그 밖 = 그 판 하나 */
async function resolveEditionIds(db: Queryable, edition: string | undefined): Promise<string[]> {
  if (!edition || edition === 'current') {
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM v_timetable_edition_current ORDER BY id`);
    return rows.map((r) => r.id);
  }
  if (edition === 'all') {
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM timetable_edition ORDER BY id`);
    return rows.map((r) => r.id);
  }
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM timetable_edition WHERE id = $1`, [edition]);
  if (!rows[0]) throw new DomainError('not_found', `시간표 판 ${edition} 가 없음`);
  return [edition];
}

// ------------------------------------------------------------------ 운행 요약

/** 운행 요약 열(별칭 v = v_train_trip, t = train_trip) */
const TRIP_COLUMNS = `
  v.trip_id::text AS trip_id, v.edition_id, v.operator_id, v.train_no, v.days, v.days_raw, v.special_days, v.run_type,
  v.service_direction AS direction, ${REF('sv')} AS service,
  coalesce((SELECT json_agg(json_build_object('id', x.id, 'name_ko', x.name_ko) ORDER BY u.n)
              FROM unnest(v.via_service_ids) WITH ORDINALITY AS u(id, n)
              JOIN service x ON x.id = u.id AND x.deleted_at IS NULL), '[]'::json) AS via_services,
  ${REF('c')} AS train_class, ${REF('m')} AS rolling_stock_model, ${REF('so')} AS origin, ${REF('sd')} AS dest,
  coalesce(so.name_ko, t.origin_raw, (SELECT x.raw_name FROM train_trip_stop x WHERE x.trip_id = v.trip_id ORDER BY x.seq LIMIT 1)) AS origin_name,
  coalesce(sd.name_ko, t.dest_raw, (SELECT x.raw_name FROM train_trip_stop x WHERE x.trip_id = v.trip_id ORDER BY x.seq DESC LIMIT 1)) AS dest_name,
  v.first_sec, v.last_sec, coalesce(v.stop_count, 0)::int AS stop_count,
  (SELECT count(*) FROM train_trip_stop x WHERE x.trip_id = v.trip_id AND x.line_station_id IS NULL)::int AS unresolved_stops,
  (v.service_id IS NULL) AS no_service,
  NOT EXISTS (SELECT 1 FROM v_trip_number_range r WHERE r.trip_id = v.trip_id) AS no_number_range,
  t.origin_raw, t.dest_raw, t.note, t.source_ref`;

const TRIP_FROM = `
  FROM v_train_trip v JOIN train_trip t ON t.id = v.trip_id
  LEFT JOIN service sv ON sv.id = v.service_id AND sv.deleted_at IS NULL
  LEFT JOIN train_class c ON c.id = v.train_class_id AND c.deleted_at IS NULL
  LEFT JOIN rolling_stock_model m ON m.id = v.rolling_stock_model_id AND m.deleted_at IS NULL
  LEFT JOIN station so ON so.id = v.origin_station_id AND so.deleted_at IS NULL
  LEFT JOIN station sd ON sd.id = v.dest_station_id AND sd.deleted_at IS NULL`;

type TripRow = Row & {
  trip_id: string;
  edition_id: string;
  operator_id: string;
  train_no: string;
  days: number;
  first_sec: number | null;
  last_sec: number | null;
};

/** (판, 상대 열차번호) 중련 후보 — 열차 관계로 기록한 쌍은 뺀다 */
type Coupling = { edition_id: string; operator_id: string; train_no: string; other: string };

async function couplingFor(db: Queryable, editionIds: string[], keys: { op: string; no: string }[]) {
  if (!keys.length || !editionIds.length) return [] as Coupling[];
  const { rows } = await db.query<Coupling>(
    `WITH k AS (SELECT * FROM unnest($2::text[], $3::text[]) AS k(op, no))
     SELECT c.edition_id, c.operator_id, k.no AS train_no, CASE WHEN c.train_no = k.no THEN c.other_train_no ELSE c.train_no END AS other
       FROM v_trip_coupling_candidate c JOIN k ON k.op = c.operator_id AND (c.train_no = k.no OR c.other_train_no = k.no)
      WHERE c.edition_id = ANY ($1::text[]) AND NOT ${RELATION_RECORDED_SQL('c')}`,
    [editionIds, keys.map((k) => k.op), keys.map((k) => k.no)],
  );
  return rows;
}

function summaryOf(r: TripRow, coupling: Coupling[]): AdminTrainTripSummary {
  return {
    trip_id: r.trip_id,
    edition_id: r.edition_id,
    days: r.days,
    days_label: daysLabel(r.days),
    days_raw: String(r.days_raw),
    run_type: runTypeOf(r.run_type),
    direction: dirOf(r.direction),
    service: (r.service as Ref | null) ?? null,
    via_services: (r.via_services as Ref[]) ?? [],
    train_class: (r.train_class as Ref | null) ?? null,
    rolling_stock_model: (r.rolling_stock_model as Ref | null) ?? null,
    origin: (r.origin as Ref | null) ?? null,
    dest: (r.dest as Ref | null) ?? null,
    origin_name: (r.origin_name as string | null) ?? null,
    dest_name: (r.dest_name as string | null) ?? null,
    first_time: secToHm(r.first_sec),
    last_time: secToHm(r.last_sec),
    stop_count: Number(r.stop_count ?? 0),
    problems: {
      unresolved_stops: Number(r.unresolved_stops ?? 0),
      no_service: Boolean(r.no_service),
      no_number_range: Boolean(r.no_number_range),
      coupling_with: [
        ...new Set(
          coupling
            .filter(
              (c) => c.edition_id === r.edition_id && c.operator_id === r.operator_id && c.train_no === r.train_no,
            )
            .map((c) => c.other),
        ),
      ].sort(),
    },
  };
}

function mergeProblems(list: AdminTrainProblems[]): AdminTrainProblems {
  return {
    unresolved_stops: list.reduce((n, p) => n + p.unresolved_stops, 0),
    no_service: list.some((p) => p.no_service),
    no_number_range: list.some((p) => p.no_number_range),
    coupling_with: [...new Set(list.flatMap((p) => p.coupling_with))].sort(),
  };
}

// ------------------------------------------------------------------ 열차 목록

export interface AdminTrainListQuery {
  /** 판 id · 'current'(기본) · 'all' */
  edition?: string;
  operator_id?: string;
  /** 주 운행 노선 또는 경유 운행 노선 */
  service_id?: string;
  train_class_id?: string;
  /** 열차번호 검색(부분 일치) */
  q?: string;
  problem?: AdminTrainProblem;
  limit: number;
  offset: number;
}

/** 열차 목록 — 운영기관 + 열차번호로 묶는다(같은 번호의 요일별 운행은 한 행 안에) */
export async function adminTrainList(db: Queryable, q: AdminTrainListQuery): Promise<AdminTrainList> {
  const editionIds = await resolveEditionIds(db, q.edition);
  const params: unknown[] = [editionIds];
  const conds: string[] = [];
  if (q.operator_id) conds.push(`v.operator_id = $${params.push(q.operator_id)}`);
  if (q.service_id) {
    const p = params.push(q.service_id);
    conds.push(`(v.service_id = $${p} OR $${p} = ANY (v.via_service_ids))`);
  }
  if (q.train_class_id) conds.push(`v.train_class_id = $${params.push(q.train_class_id)}`);
  if (q.q?.trim()) conds.push(`v.train_no ILIKE '%' || $${params.push(q.q.trim())} || '%'`);
  const problemCond: Record<AdminTrainProblem, string> = {
    any: `(g.unresolved_stops > 0 OR g.no_service OR g.no_number_range OR g.coupled)`,
    unresolved_stop: `g.unresolved_stops > 0`,
    no_service: `g.no_service`,
    no_number_range: `g.no_number_range`,
    coupling: `g.coupled`,
  };
  const pLimit = params.push(q.limit);
  const pOffset = params.push(q.offset);
  const { rows } = await db.query<{
    operator_id: string;
    operator_name: string;
    train_no: string;
    trip_count: number;
    first_sec: number | null;
    total: string;
  }>(
    `WITH tr AS (
       SELECT v.trip_id, v.edition_id, v.operator_id, v.train_no, v.service_id, v.first_sec,
              EXISTS (SELECT 1 FROM train_trip_stop x WHERE x.trip_id = v.trip_id AND x.line_station_id IS NULL) AS unresolved,
              (SELECT count(*) FROM train_trip_stop x WHERE x.trip_id = v.trip_id AND x.line_station_id IS NULL)::int AS unresolved_stops,
              NOT EXISTS (SELECT 1 FROM v_trip_number_range r WHERE r.trip_id = v.trip_id) AS no_range
         FROM v_train_trip v
        WHERE v.edition_id = ANY ($1::text[]) ${conds.map((c) => `AND ${c}`).join(' ')}
     ), cp0 AS (
       SELECT c.edition_id, c.operator_id, c.train_no, c.other_train_no FROM v_trip_coupling_candidate c
        WHERE c.edition_id = ANY ($1::text[]) AND NOT ${RELATION_RECORDED_SQL('c')}
     ), cp AS (
       SELECT edition_id, operator_id, train_no AS a FROM cp0 UNION SELECT edition_id, operator_id, other_train_no FROM cp0
     ), g AS (
       SELECT tr.operator_id, tr.train_no, count(*)::int AS trip_count, min(tr.first_sec) AS first_sec,
              sum(tr.unresolved_stops)::int AS unresolved_stops, bool_or(tr.service_id IS NULL) AS no_service,
              bool_or(tr.no_range) AS no_number_range,
              bool_or(EXISTS (SELECT 1 FROM cp WHERE cp.edition_id = tr.edition_id AND cp.operator_id = tr.operator_id AND cp.a = tr.train_no)) AS coupled
         FROM tr GROUP BY tr.operator_id, tr.train_no
     )
     SELECT g.operator_id, o.name_ko AS operator_name, g.train_no, g.trip_count, g.first_sec, count(*) OVER () AS total
       FROM g JOIN operator o ON o.id = g.operator_id
      WHERE ${q.problem ? problemCond[q.problem] : 'true'}
      ORDER BY o.name_ko, g.operator_id, ${NATURAL_ORDER('g.train_no')}
      LIMIT $${pLimit} OFFSET $${pOffset}`,
    params,
  );
  const keys = rows.map((r) => ({ op: r.operator_id, no: r.train_no }));
  const [trips, coupling] = await Promise.all([
    keys.length
      ? db.query<TripRow>(
          `SELECT ${TRIP_COLUMNS} ${TRIP_FROM}
            WHERE v.edition_id = ANY ($1::text[])
              AND (v.operator_id, v.train_no) IN (SELECT * FROM unnest($2::text[], $3::text[]))
            ORDER BY v.first_sec NULLS LAST, v.days DESC, v.days_raw`,
          [editionIds, keys.map((k) => k.op), keys.map((k) => k.no)],
        )
      : Promise.resolve({ rows: [] as TripRow[] }),
    couplingFor(db, editionIds, keys),
  ]);
  return {
    edition_ids: editionIds,
    items: rows.map((r) => {
      const mine = trips.rows
        .filter((t) => t.operator_id === r.operator_id && t.train_no === r.train_no)
        .map((t) => summaryOf(t, coupling));
      return {
        operator: { id: r.operator_id, name_ko: r.operator_name },
        train_no: r.train_no,
        trip_count: r.trip_count,
        first_time: secToHm(r.first_sec),
        problems: mergeProblems(mine.map((t) => t.problems)),
        trips: mine,
      };
    }),
    total: Number(rows[0]?.total ?? 0),
    limit: q.limit,
    offset: q.offset,
  };
}

// ------------------------------------------------------------------ 열차 상세

/** 열차 상세(모든 판). 운행이 하나도 없으면 null(404) */
export async function adminTrainDetail(
  db: Queryable,
  operatorId: string,
  trainNo: string,
): Promise<AdminTrainDetail | null> {
  const op = await db.query<Ref>(`SELECT id, name_ko FROM operator WHERE id = $1`, [operatorId]);
  if (!op.rows[0]) return null;
  const trips = await db.query<TripRow>(
    `SELECT ${TRIP_COLUMNS} ${TRIP_FROM}
      WHERE v.operator_id = $1 AND v.train_no = $2
      ORDER BY v.first_sec NULLS LAST, v.days DESC, v.days_raw`,
    [operatorId, trainNo],
  );
  if (!trips.rows.length) return null;
  const editionIds = [...new Set(trips.rows.map((r) => r.edition_id))];
  const ids = trips.rows.map((r) => r.trip_id);
  const [editions, coupling, stops, paths, ranges] = await Promise.all([
    editionsWhere(db, `e.id = ANY ($1::text[])`, [editionIds]),
    couplingFor(db, editionIds, [{ op: operatorId, no: trainNo }]),
    db.query<Row & { trip_id: string; raw_name: string; line_station_id: string | null }>(
      `SELECT s.trip_id::text AS trip_id, s.seq, s.raw_name, s.line_station_id, s.arr_sec, s.dep_sec, s.stops,
              ${REF('st')} AS station, ${REF('l')} AS line
         FROM train_trip_stop s
         LEFT JOIN line_station ls ON ls.id = s.line_station_id AND ls.deleted_at IS NULL
         LEFT JOIN station st ON st.id = ls.station_id AND st.deleted_at IS NULL
         LEFT JOIN line l ON l.id = ls.line_id AND l.deleted_at IS NULL
        WHERE s.trip_id = ANY ($1::bigint[]) ORDER BY s.trip_id, s.seq`,
      [ids],
    ),
    db.query<Row & { trip_id: string }>(
      `SELECT p.trip_id::text AS trip_id, p.path_key,
              coalesce((SELECT json_agg(json_build_object('id', l.id, 'name_ko', l.name_ko) ORDER BY u.n)
                          FROM unnest(p.line_ids) WITH ORDINALITY AS u(id, n) JOIN line l ON l.id = u.id), '[]'::json) AS lines,
              coalesce((SELECT json_agg(json_build_object('from', json_build_object('id', f.id, 'name_ko', f.name_ko),
                                                          'to', json_build_object('id', t.id, 'name_ko', t.name_ko)) ORDER BY u.n)
                          FROM unnest(p.change_from_station_ids, p.change_to_station_ids) WITH ORDINALITY AS u(fid, tid, n)
                          JOIN station f ON f.id = u.fid JOIN station t ON t.id = u.tid), '[]'::json) AS changes
         FROM mv_trip_path p WHERE p.trip_id = ANY ($1::bigint[])`,
      [ids],
    ),
    db.query<Row & { trip_id: string }>(
      `SELECT x.trip_id::text AS trip_id, r.id, r.code_prefix, r.range_from, r.range_to, r."group", r.route_text
         FROM v_trip_number_range x JOIN train_number_range r ON r.id = x.range_id
        WHERE x.trip_id = ANY ($1::bigint[]) ORDER BY r.range_from, r.id`,
      [ids],
    ),
  ]);
  const rawNames = [...new Set(stops.rows.filter((s) => !s.line_station_id).map((s) => s.raw_name))];
  const pending = rawNames.length
    ? await db.query<{ id: string; raw_name: string; line_station_id: string }>(
        `SELECT c.id, c.meta->>'raw_name' AS raw_name, c.meta->>'line_station_id' AS line_station_id
           FROM changeset c
          WHERE c.status = 'draft' AND c.meta->>'kind' = 'train_stop_alias' AND c.meta->>'raw_name' = ANY ($1::text[])
          ORDER BY c.submitted_at, c.id`,
        [rawNames],
      )
    : { rows: [] };

  const tripOut = (r: TripRow): AdminTrainTrip => {
    const p = paths.rows.find((x) => x.trip_id === r.trip_id);
    return {
      ...summaryOf(r, coupling),
      special_days: ((r.special_days as string[]) ?? []).filter((d): d is Code<'specialDay'> =>
        isCode('specialDay', d),
      ),
      origin_raw: (r.origin_raw as string | null) ?? null,
      dest_raw: (r.dest_raw as string | null) ?? null,
      note: (r.note as string | null) ?? null,
      source_ref: (r.source_ref as string | null) ?? null,
      stops: stops.rows
        .filter((s) => s.trip_id === r.trip_id)
        .map((s) => ({
          seq: s.seq as number,
          raw_name: s.raw_name,
          line_station_id: s.line_station_id,
          station: (s.station as Ref | null) ?? null,
          line: (s.line as Ref | null) ?? null,
          arr_time: secToHms(s.arr_sec as number | null),
          dep_time: secToHms(s.dep_sec as number | null),
          stops: s.stops as boolean,
          pending_aliases: s.line_station_id
            ? []
            : pending.rows
                .filter((x) => x.raw_name === s.raw_name)
                .map((x) => ({ changeset_id: x.id, line_station_id: x.line_station_id })),
        })),
      path: p
        ? { path_key: p.path_key as string, lines: p.lines as Ref[], changes: p.changes as { from: Ref; to: Ref }[] }
        : null,
      number_ranges: ranges.rows
        .filter((x) => x.trip_id === r.trip_id)
        .map(({ trip_id: _t, ...rest }) => rest as AdminTrainTrip['number_ranges'][number]),
    };
  };
  return {
    operator: op.rows[0],
    train_no: trainNo,
    editions: editions.map((e) => ({
      edition: e,
      trips: trips.rows.filter((t) => t.edition_id === e.id).map(tripOut),
    })),
  };
}

// ------------------------------------------------------------------ 원문 역명 별칭 제안(ST-33·ST-39)

async function stopOf(db: Queryable, tripId: string, seq: number) {
  const { rows } = await db.query<{
    trip_id: string;
    edition_id: string;
    source_id: string;
    raw_name: string;
    line_station_id: string | null;
    service_ids: string[];
  }>(
    `SELECT t.id::text AS trip_id, t.edition_id, e.source_id, s.raw_name, s.line_station_id,
            array_remove(ARRAY[t.service_id] || t.via_service_ids, NULL) AS service_ids
       FROM train_trip t JOIN timetable_edition e ON e.id = t.edition_id
       JOIN train_trip_stop s ON s.trip_id = t.id AND s.seq = $2
      WHERE t.id = $1::bigint`,
    [tripId, seq],
  );
  if (!rows[0]) throw new DomainError('not_found', `열차 운행 ${tripId} 의 정차 ${seq} 가 없음`);
  return rows[0];
}

/**
 * 미해석 정차의 정거장 후보: 그 운행의 주·경유 운행 노선의 철도 노선(service_line)과 이미 해석된 정차의 노선 위 정거장, 이름 유사순(pg_trgm
 * + 앞부분 일치 — 줄임 역명). q 가 있으면 노선 제한 없이 이름으로 찾는다.
 */
export async function adminStopCandidates(
  db: Queryable,
  tripId: string,
  seq: number,
  q?: string,
): Promise<AdminStopCandidates> {
  const stop = await stopOf(db, tripId, seq);
  const search = q?.trim() || null;
  const { rows } = await db.query<Row & { line_station_id: string; score: number }>(
    `WITH ln AS (
       SELECT sl.line_id FROM service_line sl JOIN service sv ON sv.id = sl.service_id AND sv.deleted_at IS NULL
        WHERE sl.service_id = ANY ($2::text[])
       UNION
       SELECT ls.line_id FROM train_trip_stop x JOIN line_station ls ON ls.id = x.line_station_id WHERE x.trip_id = $1::bigint
     )
     SELECT ls.id AS line_station_id, json_build_object('id', st.id, 'name_ko', st.name_ko) AS station,
            json_build_object('id', l.id, 'name_ko', l.name_ko) AS line,
            coalesce((SELECT array_agg(n.name ORDER BY n.ord) FROM entity_name n WHERE n.entity_id IN (ls.id, st.id) AND n.lang = 'ko'), '{}') AS aliases,
            greatest(similarity(st.name_ko, $3), similarity(coalesce(ls.name_ko, ''), $3),
                     coalesce((SELECT max(similarity(n.name, $3)) FROM entity_name n WHERE n.entity_id IN (ls.id, st.id)), 0),
                     CASE WHEN left(st.name_ko, length($3)) = $3 OR left($3, length(st.name_ko)) = st.name_ko THEN 0.6 ELSE 0 END)::float8 AS score
       FROM line_station ls
       JOIN line l ON l.id = ls.line_id AND l.deleted_at IS NULL
       JOIN station st ON st.id = ls.station_id AND st.deleted_at IS NULL
      WHERE ls.deleted_at IS NULL
        AND CASE WHEN $4::text IS NULL THEN ls.line_id IN (SELECT line_id FROM ln)
                 ELSE (st.name_ko ILIKE '%' || $4 || '%' OR ls.name_ko ILIKE '%' || $4 || '%' OR ls.id = $4
                       OR EXISTS (SELECT 1 FROM entity_name n WHERE n.entity_id IN (ls.id, st.id) AND n.name ILIKE '%' || $4 || '%')) END
      ORDER BY score DESC, l.name_ko, ls.seq
      LIMIT 200`,
    [tripId, stop.service_ids, stop.raw_name, search],
  );
  return {
    trip_id: stop.trip_id,
    seq,
    raw_name: stop.raw_name,
    source_id: stop.source_id,
    edition_id: stop.edition_id,
    items: rows.map((r) => ({
      line_station_id: r.line_station_id,
      station: r.station as Ref,
      line: r.line as Ref,
      aliases: (r.aliases as string[]) ?? [],
      score: Math.round(Number(r.score) * 1000) / 1000,
    })),
  };
}

/**
 * 원문 역명 별칭 제안: 고른 정거장에 entity_name {name: 원문, kind source_raw, lang ko, source_id: 판 출처, note: '<판> 원문 역명'} 을
 * 더하는 변경 묶음을 **draft** 로 제출한다(검수 대기 — 승인해야 반영, ST-33·ST-39). db 는 트랜잭션을 열 수 있는 연결.
 */
export async function proposeStopAlias(
  db: Queryable,
  input: { trip_id: string; seq: number; line_station_id: string; author_id: string; meta?: Record<string, unknown> },
): Promise<{ changeset_id: string; status: 'draft'; raw_name: string; line_station_id: string }> {
  const stop = await stopOf(db, input.trip_id, input.seq);
  if (stop.line_station_id)
    throw new DomainError('invalid_state', `정차 ${input.seq} 는 이미 정거장(${stop.line_station_id})으로 해석됨`);
  const ls = await readEntity(db, 'line_station', input.line_station_id);
  if (!ls || ls.deleted_at) throw new DomainError('not_found', `정거장 ${input.line_station_id} 가 없음`);
  const names = ((ls.names as EntityName[] | undefined) ?? []).map((n) => ({ ...n }));
  if (names.some((n) => n.name === stop.raw_name && n.kind === 'source_raw' && (n.lang ?? 'ko') === 'ko'))
    throw new DomainError(
      'invalid_state',
      `정거장 ${input.line_station_id} 에 원문 이름 "${stop.raw_name}" 이 이미 있음`,
    );
  const dup = await db.query<{ id: string }>(
    `SELECT id FROM changeset WHERE status = 'draft' AND meta->>'kind' = 'train_stop_alias'
        AND meta->>'raw_name' = $1 AND meta->>'line_station_id' = $2 LIMIT 1`,
    [stop.raw_name, input.line_station_id],
  );
  if (dup.rows[0])
    throw new DomainError('invalid_state', `같은 제안이 이미 검수 대기 중(${dup.rows[0].id})`, {
      current: { changeset_id: dup.rows[0].id },
    });
  const entry: EntityName = {
    name: stop.raw_name,
    kind: 'source_raw',
    lang: 'ko',
    valid_from: null,
    valid_to: null,
    source_id: stop.source_id,
    note: `${stop.edition_id} 원문 역명`,
  };
  const id = await submitDraft(db, {
    title: `원문 역명 별칭 제안: "${stop.raw_name}" → ${input.line_station_id}`,
    rationale: `열차 운행 ${stop.trip_id}(판 ${stop.edition_id}) 정차 ${input.seq} 의 자료 역명을 정거장 원문 이름으로(ST-33)`,
    origin: 'admin_edit',
    author_id: input.author_id,
    ops: [{ op: 'update', entity_type: 'line_station', id: input.line_station_id, data: { names: [...names, entry] } }],
    meta: {
      ...(input.meta ?? {}),
      kind: 'train_stop_alias',
      raw_name: stop.raw_name,
      line_station_id: input.line_station_id,
      trip_id: stop.trip_id,
      seq: input.seq,
      edition_id: stop.edition_id,
    },
  });
  return { changeset_id: id, status: 'draft', raw_name: stop.raw_name, line_station_id: input.line_station_id };
}

// ------------------------------------------------------------------ 역 그룹 시간표(ST-38)

/** 여러 값 차이(같은 분이 여럿이면 남는 만큼) */
function multisetDiff(a: number[], b: number[]): number[] {
  const left = new Map<number, number>();
  for (const x of b) left.set(x, (left.get(x) ?? 0) + 1);
  const out: number[] = [];
  for (const x of [...a].sort((p, q) => p - q)) {
    const n = left.get(x) ?? 0;
    if (n > 0) left.set(x, n - 1);
    else out.push(x);
  }
  return out;
}
const overlap = (a: number[], b: number[]) => a.length - multisetDiff(a, b).length;

/**
 * 새(열차 단위) ↔ 옛(역별 세트) 대조: 정거장 · 요일 구분마다 방향 코드가 같은 것끼리 먼저 짝짓고, 남은 것은 발차 분이 가장 많이
 * 겹치는 짝(옛 자료의 방향 표기가 운행 노선 방향과 다를 때), 그래도 남으면 따로(new_only·legacy_only).
 */
export function compareTimetables(
  groups: readonly Pick<AdminDepartureGroup, 'line_station_id' | 'direction' | 'day_type' | 'departures'>[],
  legacy: readonly Pick<AdminLegacySet, 'set_id' | 'line_station_id' | 'direction' | 'day_type' | 'entries'>[],
): AdminTimetableCompare[] {
  type Side = { dir: Code<'direction'>; minutes: number[]; sets: string[] };
  const byKey = new Map<string, { ls: string | null; day: Code<'dayType'>; nw: Side[]; old: Side[] }>();
  const slot = (ls: string | null, day: Code<'dayType'>) => {
    const k = `${ls ?? ''}|${day}`;
    let s = byKey.get(k);
    if (!s) byKey.set(k, (s = { ls, day, nw: [], old: [] }));
    return s;
  };
  const add = (list: Side[], dir: Code<'direction'>, minutes: number[], set?: string) => {
    let x = list.find((y) => y.dir === dir);
    if (!x) list.push((x = { dir, minutes: [], sets: [] }));
    x.minutes.push(...minutes);
    if (set) x.sets.push(set);
  };
  for (const g of groups)
    add(
      slot(g.line_station_id, g.day_type).nw,
      g.direction,
      g.departures.map((d) => d.minute),
    );
  for (const s of legacy)
    add(
      slot(s.line_station_id, s.day_type).old,
      s.direction,
      s.entries.map((e) => e.minute),
      s.set_id,
    );
  const out: AdminTimetableCompare[] = [];
  const row = (
    ls: string | null,
    day: Code<'dayType'>,
    n: Side | null,
    o: Side | null,
    match: AdminTimetableCompare['match'],
  ): AdminTimetableCompare => ({
    line_station_id: ls,
    day_type: day,
    new_direction: n?.dir ?? null,
    legacy_direction: o?.dir ?? null,
    legacy_set_ids: o?.sets ?? [],
    match,
    new_count: n?.minutes.length ?? 0,
    legacy_count: o?.minutes.length ?? 0,
    legacy_only_minutes: o ? multisetDiff(o.minutes, n?.minutes ?? []) : [],
    new_only_minutes: n ? multisetDiff(n.minutes, o?.minutes ?? []) : [],
  });
  const dayIdx = (d: string) => (codes.dayType.values as readonly string[]).indexOf(d);
  const slots = [...byKey.values()].sort(
    (a, b) =>
      Number(a.ls === null) - Number(b.ls === null) ||
      (a.ls ?? '').localeCompare(b.ls ?? '') ||
      dayIdx(a.day) - dayIdx(b.day),
  );
  for (const s of slots) {
    const nw = [...s.nw];
    const old = [...s.old];
    for (const n of [...nw]) {
      const o = old.find((x) => x.dir === n.dir);
      if (!o) continue;
      out.push(row(s.ls, s.day, n, o, 'direction'));
      nw.splice(nw.indexOf(n), 1);
      old.splice(old.indexOf(o), 1);
    }
    for (;;) {
      let best: { n: Side; o: Side; v: number } | null = null;
      for (const n of nw)
        for (const o of old) {
          const v = overlap(n.minutes, o.minutes);
          if (v > 0 && (!best || v > best.v)) best = { n, o, v };
        }
      if (!best) break;
      out.push(row(s.ls, s.day, best.n, best.o, 'minutes'));
      nw.splice(nw.indexOf(best.n), 1);
      old.splice(old.indexOf(best.o), 1);
    }
    for (const n of nw) out.push(row(s.ls, s.day, n, null, 'new_only'));
    for (const o of old) out.push(row(s.ls, s.day, null, o, 'legacy_only'));
  }
  return out;
}

/**
 * 역 그룹 시간표(관리, 읽기 전용): 판 선택(기본 = 오늘 유효한 판 전부) · 정거장 × 운행 노선 × 운행 노선 방향 × 요일 구분 발차 +
 * 옛 역별 시간표 세트와 대조. 발차 = 서는 정거장 중 그 열차의 마지막 정차가 아닌 곳(공개 역 시간표와 같은 규칙), 시각 = 출발(없으면 도착).
 */
export async function adminStationTimetable(
  db: Queryable,
  stationId: string,
  edition?: string,
): Promise<AdminStationTimetable | null> {
  const st = await db.query<Ref>(`SELECT id, name_ko FROM station WHERE id = $1`, [stationId]);
  if (!st.rows[0]) return null;
  const editions = await editionsWhere(
    db,
    `e.id IN (SELECT DISTINCT t.edition_id FROM train_trip t JOIN train_trip_stop s ON s.trip_id = t.id
               JOIN line_station ls ON ls.id = s.line_station_id WHERE ls.station_id = $1)`,
    [stationId],
  );
  const editionIds =
    edition && edition !== 'current'
      ? edition === 'all'
        ? editions.map((e) => e.id)
        : [edition]
      : editions.filter((e) => e.state === 'current').map((e) => e.id);
  const [lss, dep, sets] = await Promise.all([
    db.query<{ id: string; line: Ref; name_ko: string }>(
      `SELECT ls.id, json_build_object('id', l.id, 'name_ko', l.name_ko) AS line, coalesce(ls.name_ko, s.name_ko) AS name_ko
         FROM line_station ls JOIN line l ON l.id = ls.line_id AND l.deleted_at IS NULL JOIN station s ON s.id = ls.station_id
        WHERE ls.station_id = $1 AND ls.deleted_at IS NULL ORDER BY l.name_ko, ls.id`,
      [stationId],
    ),
    db.query<{
      line_station_id: string;
      service: Ref | null;
      direction: string;
      days: number;
      train_no: string;
      operator_id: string;
      run_type: string;
      train_class: Ref | null;
      dest: Ref | null;
      sec: number;
      edition_id: string;
    }>(
      `SELECT s.line_station_id, ${REF('sv')} AS service, v.service_direction AS direction, v.days, v.train_no, v.operator_id,
              v.run_type, ${REF('c')} AS train_class, ${REF('sd')} AS dest, coalesce(s.dep_sec, s.arr_sec) AS sec, v.edition_id
         FROM train_trip_stop s
         JOIN line_station ls ON ls.id = s.line_station_id AND ls.deleted_at IS NULL
         JOIN v_train_trip v ON v.trip_id = s.trip_id
         LEFT JOIN service sv ON sv.id = v.service_id AND sv.deleted_at IS NULL
         LEFT JOIN station sd ON sd.id = v.dest_station_id AND sd.deleted_at IS NULL
         LEFT JOIN train_class c ON c.id = v.train_class_id AND c.deleted_at IS NULL
        WHERE ls.station_id = $1 AND s.stops AND v.edition_id = ANY ($2::text[])
          AND EXISTS (SELECT 1 FROM train_trip_stop x WHERE x.trip_id = s.trip_id AND x.stops AND x.seq > s.seq)
        ORDER BY sec, v.train_no`,
      [stationId, editionIds],
    ),
    db.query<Row & { set_id: string }>(
      `SELECT ts.id AS set_id, ts.line_station_id, ts.service_id, ts.route_code, ts.direction, ts.direction_label, ts.day_type,
              ts.day_note, ts.data_as_of::text AS data_as_of, ts.source_id,
              coalesce((SELECT json_agg(json_build_object('minute', e.minute, 'dest_name', e.dest_name, 'train_no', e.train_no)
                                        ORDER BY e.minute, e.ord) FROM timetable_entry e WHERE e.set_id = ts.id), '[]'::json) AS entries
         FROM timetable_set ts WHERE ts.station_id = $1
        ORDER BY ts.line_station_id NULLS LAST, ts.day_type, ts.direction, ts.id`,
      [stationId],
    ),
  ]);
  const groups = new Map<string, AdminDepartureGroup>();
  for (const d of dep.rows) {
    const direction = dirOf(d.direction);
    for (const day of dayTypesOf(d.days)) {
      const k = `${d.line_station_id}|${d.service?.id ?? ''}|${direction}|${day}`;
      let g = groups.get(k);
      if (!g)
        groups.set(
          k,
          (g = { line_station_id: d.line_station_id, service: d.service, direction, day_type: day, departures: [] }),
        );
      const bits = d.days & DAY_TYPE_BITS[day];
      g.departures.push({
        minute: Math.floor(d.sec / 60),
        train_no: d.train_no,
        operator_id: d.operator_id,
        dest: d.dest,
        run_type: runTypeOf(d.run_type),
        train_class: d.train_class,
        days_note: bits !== DAY_TYPE_BITS[day] ? `${daysLabel(bits)}만` : null,
        edition_id: d.edition_id,
      });
    }
  }
  const lsOrder = lss.rows.map((r) => r.id);
  const dirIdx = (d: string) => (codes.direction.values as readonly string[]).indexOf(d);
  const dayIdx = (d: string) => (codes.dayType.values as readonly string[]).indexOf(d);
  const groupList = [...groups.values()].sort(
    (a, b) =>
      lsOrder.indexOf(a.line_station_id) - lsOrder.indexOf(b.line_station_id) ||
      (a.service?.name_ko ?? '').localeCompare(b.service?.name_ko ?? '', 'ko') ||
      dayIdx(a.day_type) - dayIdx(b.day_type) ||
      dirIdx(a.direction) - dirIdx(b.direction),
  );
  const legacy: AdminLegacySet[] = sets.rows.map((r) => ({
    set_id: r.set_id,
    line_station_id: (r.line_station_id as string | null) ?? null,
    service_id: (r.service_id as string | null) ?? null,
    route_code: String(r.route_code),
    direction: dirOf(r.direction),
    direction_label: (r.direction_label as string | null) ?? null,
    day_type: (isCode('dayType', r.day_type) ? r.day_type : 'weekday') as Code<'dayType'>,
    day_note: (r.day_note as string | null) ?? null,
    data_as_of: (r.data_as_of as string | null) ?? null,
    source_id: String(r.source_id),
    entries: r.entries as AdminLegacySet['entries'],
  }));
  return {
    station: st.rows[0],
    editions,
    edition_ids: editionIds,
    line_stations: lss.rows,
    groups: groupList,
    legacy_sets: legacy,
    compare: compareTimetables(groupList, legacy),
  };
}
