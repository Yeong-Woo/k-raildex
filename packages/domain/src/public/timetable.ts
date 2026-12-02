/**
 * 공개 읽기 모델 — 열차 단위 시간표(0075·0076, docs/03-data-model.md 4-17-1절, ST-1~ST-36).
 * - 운행 노선 상세: 오늘 유효한 판·운행구간(v_service_route)·경유 열차
 * - 열차(운영기관 + 열차번호, ST-14·ST-36): 현재 판 운행(정차·경로·번호대) + 다른 판 요약 + 메모·관계
 * - 역 시간표(ST-21): 정거장마다 현재 판 열차 자료가 있으면 열차 단위로 계산, 없으면 옛 역별 시간표 세트
 * 운행 노선 방향·운행구간·경로·판 유효 여부는 DB 뷰(v_train_trip·v_service_route·mv_trip_path·v_timetable_edition_current)로 읽는다.
 */
import {
  codeLabel,
  codes,
  dayTypesOf,
  daysLabel,
  DAY_TYPE_BITS,
  isCode,
  operatorIdFromSlug,
  secToHm,
  secToHms,
  secToMinute,
  serviceRouteName,
  runDaysOf,
  type Code,
  type PublicServiceDetail,
  type PublicTimetable,
  type PublicTimetableEdition,
  type PublicTrain,
  type PublicTrainTrip,
} from '@k-raildex/contracts';
import type { Queryable } from '../db';
import { fz, sourcesById } from './common';

type Row = Record<string, unknown>;

/** 판 JSON(별칭 e — timetable_edition 또는 v_timetable_edition_current) */
const EDITION_JSON = `json_build_object('id', e.id, 'title', e.title, 'scope', e.scope,
  'operator', (SELECT json_build_object('id', o.id, 'name_ko', o.name_ko) FROM operator o WHERE o.id = e.operator_id),
  'valid_from', e.valid_from::text, 'valid_to', e.valid_to::text, 'valid_basis', e.valid_basis,
  'data_as_of', e.data_as_of::text, 'source_id', e.source_id)`;

const REF = (alias: string) =>
  `CASE WHEN ${alias}.id IS NULL THEN NULL ELSE json_build_object('id', ${alias}.id, 'name_ko', ${alias}.name_ko) END`;

/** 노선 id 배열 → [{id, name_ko, color}] (배열 순서) */
const LINES_JSON = (
  arr: string,
) => `coalesce((SELECT json_agg(json_build_object('id', l.id, 'name_ko', l.name_ko, 'color', l.color) ORDER BY u.n)
  FROM unnest(${arr}) WITH ORDINALITY AS u(id, n) JOIN line l ON l.id = u.id AND l.deleted_at IS NULL), '[]'::json)`;

const DIR_ORDER = codes.direction.values as readonly string[];
const dirIdx = (d: string) => {
  const i = DIR_ORDER.indexOf(d);
  return i < 0 ? DIR_ORDER.length : i;
};

/** 판 id → 판 */
async function editionsById(db: Queryable, ids: readonly string[]): Promise<Map<string, PublicTimetableEdition>> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return new Map();
  const { rows } = await db.query<{ j: PublicTimetableEdition }>(
    `SELECT ${EDITION_JSON} AS j FROM timetable_edition e WHERE e.id = ANY ($1::text[]) ORDER BY e.valid_from DESC, e.id`,
    [uniq],
  );
  return new Map(rows.map((r) => [r.j.id, r.j]));
}

// ------------------------------------------------------------------ 운행 노선 상세

/** 운행구간의 열차 목록을 싣는 운행 노선: 간선(고속·일반·관광)이고 운행구간·열차가 적을 때 */
const TRAIN_LIST_KINDS = new Set(['high_speed', 'intercity', 'tourist']);
const TRAIN_LIST_MAX_ROUTES = 120;
const TRAIN_LIST_MAX_TRIPS = 2000;
const TRAIN_LIST_PER_ROUTE = 60;

type ServiceTimetable = Pick<PublicServiceDetail, 'timetable_editions' | 'routes' | 'via_trains'>;

/** 광역전철·도시철도는 운행구간을 방향·종점·운행유형으로 묶는다("인천행", "용산행 급행" — 2026-12-02 사용자 결정). 간선은 기점→종점 그대로 */
const GROUP_BY_DEST_KINDS = new Set(['wide_area', 'metro']);
type RouteItem = ServiceTimetable['routes'][number];

const minHm = (a: string | null, b: string | null) => (a === null ? b : b === null ? a : a < b ? a : b);
const maxHm = (a: string | null, b: string | null) => (a === null ? b : b === null ? a : a > b ? a : b);

function groupByDest(routes: RouteItem[]): RouteItem[] {
  const groups = new Map<string, RouteItem[]>();
  for (const r of routes) {
    const k = [r.direction, r.dest.id, r.run_type].join('|');
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
  }
  const out: RouteItem[] = [];
  for (const g of groups.values()) {
    const byTrips = [...g].sort((a, b) => b.weekday_trip_count - a.weekday_trip_count || b.trip_count - a.trip_count);
    const main = byTrips[0]!;
    const origins: RouteItem['origins'] = [];
    for (const r of byTrips) if (!origins.some((o) => o.id === r.origin.id)) origins.push(r.origin);
    const classes = new Map(g.flatMap((r) => r.train_classes).map((c) => [c.id, c]));
    const sum = (f: (r: RouteItem) => number) => g.reduce((n, r) => n + f(r), 0);
    out.push({
      ...main,
      origins,
      is_major_path: true,
      via_name: null,
      via_kind: null,
      origin_qualify: false,
      label: serviceRouteName({
        dest_name: main.dest.name_ko,
        origin_name: main.origin.name_ko,
        run_type: main.run_type,
        origin_qualify: false,
      }),
      trip_count: sum((r) => r.trip_count),
      weekday_trip_count: sum((r) => r.weekday_trip_count),
      saturday_trip_count: sum((r) => r.saturday_trip_count),
      holiday_trip_count: sum((r) => r.holiday_trip_count),
      first_time: g.reduce<string | null>((m, r) => minHm(m, r.first_time), null),
      last_time: g.reduce<string | null>((m, r) => maxHm(m, r.last_time), null),
      train_classes: [...classes.values()].sort((a, b) => a.id.localeCompare(b.id)),
      trains: null,
    });
  }
  // 방향 → 평일 횟수 많은 순
  return out.sort(
    (a, b) =>
      dirIdx(a.direction) - dirIdx(b.direction) ||
      b.weekday_trip_count - a.weekday_trip_count ||
      b.trip_count - a.trip_count ||
      a.dest.name_ko.localeCompare(b.dest.name_ko, 'ko'),
  );
}

export async function serviceTimetable(db: Queryable, serviceId: string, kind: string): Promise<ServiceTimetable> {
  const [editions, routes, via] = await Promise.all([
    db.query<{ j: PublicTimetableEdition }>(
      `SELECT ${EDITION_JSON} AS j FROM v_timetable_edition_current e
        WHERE EXISTS (SELECT 1 FROM train_trip t WHERE t.edition_id = e.id AND (t.service_id = $1 OR $1 = ANY (t.via_service_ids)))
        ORDER BY e.valid_from DESC, e.id`,
      [serviceId],
    ),
    db.query<
      Row & { direction: string; run_type: string; path_key: string; trip_count: number; label_ord: number | null }
    >(
      `SELECT r.direction, json_build_object('id', r.origin_station_id, 'name_ko', r.origin_name) AS origin,
              json_build_object('id', r.dest_station_id, 'name_ko', r.dest_name) AS dest,
              r.origin_station_id, r.dest_station_id, r.origin_name, r.dest_name,
              r.run_type, r.path_key, r.is_major_path, r.via_name, r.via_kind, r.origin_qualify, r.label_ko, r.label_ord,
              r.trip_count, r.weekday_trip_count, r.saturday_trip_count, r.holiday_trip_count, r.first_sec, r.last_sec,
              coalesce((SELECT json_agg(json_build_object('id', c.id, 'name_ko', c.name_ko) ORDER BY c.id)
                          FROM train_class c WHERE c.id = ANY (r.train_class_ids) AND c.deleted_at IS NULL), '[]'::json) AS train_classes,
              ${LINES_JSON('r.line_ids')} AS lines
         FROM v_service_route r WHERE r.service_id = $1`,
      [serviceId],
    ),
    db.query<Row & { first_sec: number | null; operator_id: string; train_no: string }>(
      `SELECT DISTINCT ON (v.operator_id, v.train_no) v.operator_id, v.train_no, v.first_sec,
              json_build_object('id', o.id, 'name_ko', o.name_ko) AS operator,
              ${REF('sv')} AS service, ${REF('so')} AS origin, ${REF('sd')} AS dest
         FROM v_train_trip v JOIN v_trip_current ce ON ce.trip_id = v.trip_id
         JOIN operator o ON o.id = v.operator_id
         LEFT JOIN service sv ON sv.id = v.service_id AND sv.deleted_at IS NULL
         LEFT JOIN station so ON so.id = v.origin_station_id AND so.deleted_at IS NULL
         LEFT JOIN station sd ON sd.id = v.dest_station_id AND sd.deleted_at IS NULL
        WHERE $1 = ANY (v.via_service_ids) AND v.service_id IS DISTINCT FROM $1
        ORDER BY v.operator_id, v.train_no, v.first_sec`,
      [serviceId],
    ),
  ]);

  const totalTrips = routes.rows.reduce((n, r) => n + r.trip_count, 0);
  const listTrains =
    TRAIN_LIST_KINDS.has(kind) && routes.rows.length <= TRAIN_LIST_MAX_ROUTES && totalTrips <= TRAIN_LIST_MAX_TRIPS;
  const key = (r: Row) =>
    [r.direction, r.origin_station_id, r.dest_station_id, r.run_type, r.path_key ?? ''].map(String).join('|');
  const trainsByRoute = new Map<string, { operator_id: string; train_no: string; first_time: string | null }[]>();
  if (listTrains && routes.rows.length) {
    const { rows } = await db.query<Row & { operator_id: string; train_no: string; first_sec: number | null }>(
      `SELECT v.service_direction AS direction, v.origin_station_id, v.dest_station_id, v.run_type,
              coalesce(p.path_key, '') AS path_key, v.operator_id, v.train_no, v.first_sec
         FROM v_train_trip v JOIN v_trip_current ce ON ce.trip_id = v.trip_id
         LEFT JOIN mv_trip_path p ON p.trip_id = v.trip_id
        WHERE v.service_id = $1 AND v.origin_station_id IS NOT NULL AND v.dest_station_id IS NOT NULL
        ORDER BY v.first_sec NULLS LAST, v.train_no`,
      [serviceId],
    );
    for (const r of rows) {
      const k = key(r);
      const list = trainsByRoute.get(k) ?? [];
      if (list.length >= TRAIN_LIST_PER_ROUTE) continue;
      // 같은 번호가 요일마다 다른 운행이면 한 번만
      if (!list.some((x) => x.operator_id === r.operator_id && x.train_no === r.train_no))
        list.push({ operator_id: r.operator_id, train_no: r.train_no, first_time: secToHm(r.first_sec) });
      trainsByRoute.set(k, list);
    }
  }

  const sorted = [...routes.rows].sort(
    (a, b) =>
      dirIdx(a.direction) - dirIdx(b.direction) ||
      (a.label_ord ?? Number.MAX_SAFE_INTEGER) - (b.label_ord ?? Number.MAX_SAFE_INTEGER) ||
      Number(b.is_major_path) - Number(a.is_major_path) ||
      b.trip_count - a.trip_count ||
      ((a.first_sec as number | null) ?? Infinity) - ((b.first_sec as number | null) ?? Infinity) ||
      String(a.dest_name).localeCompare(String(b.dest_name), 'ko') ||
      a.path_key.localeCompare(b.path_key),
  );
  const routeList = sorted.map((r) => ({
    direction: r.direction as Code<'direction'>,
    origin: r.origin as { id: string; name_ko: string },
    origins: [r.origin as { id: string; name_ko: string }],
    dest: r.dest as { id: string; name_ko: string },
    run_type: r.run_type as Code<'runType'>,
    path_key: r.path_key,
    is_major_path: Boolean(r.is_major_path),
    via_name: (r.via_name as string | null) ?? null,
    via_kind: (r.via_kind as 'station' | 'line' | null) ?? null,
    origin_qualify: Boolean(r.origin_qualify),
    label: serviceRouteName({
      label_ko: r.label_ko as string | null,
      dest_name: String(r.dest_name),
      origin_name: String(r.origin_name),
      run_type: r.run_type,
      origin_qualify: Boolean(r.origin_qualify),
      via_name: r.via_name as string | null,
    }),
    trip_count: r.trip_count,
    weekday_trip_count: r.weekday_trip_count as number,
    saturday_trip_count: r.saturday_trip_count as number,
    holiday_trip_count: r.holiday_trip_count as number,
    first_time: secToHm(r.first_sec as number | null),
    last_time: secToHm(r.last_sec as number | null),
    train_classes: r.train_classes as { id: string; name_ko: string }[],
    lines: r.lines as { id: string; name_ko: string; color: string | null }[],
    trains: listTrains ? (trainsByRoute.get(key(r)) ?? []) : null,
  }));
  return {
    timetable_editions: editions.rows.map((r) => r.j),
    routes: GROUP_BY_DEST_KINDS.has(kind) ? groupByDest(routeList) : routeList,
    via_trains: via.rows
      .sort((a, b) => (a.first_sec ?? Infinity) - (b.first_sec ?? Infinity) || a.train_no.localeCompare(b.train_no))
      .map((r) => ({
        operator: r.operator as { id: string; name_ko: string },
        train_no: r.train_no,
        service: r.service as { id: string; name_ko: string } | null,
        origin: r.origin as { id: string; name_ko: string } | null,
        dest: r.dest as { id: string; name_ko: string } | null,
        first_time: secToHm(r.first_sec),
      })),
  };
}

// ------------------------------------------------------------------ 열차

/** 운영기관(주소 조각 — `op-` 뗀 id) + 열차번호. 운행·메모·관계가 하나도 없으면 null(404) */
export async function publicTrain(db: Queryable, operator: string, trainNo: string): Promise<PublicTrain | null> {
  const opId = operatorIdFromSlug(operator);
  const op = await db.query<{ id: string; name_ko: string }>(
    `SELECT id, name_ko FROM operator WHERE id = $1 AND deleted_at IS NULL`,
    [opId],
  );
  if (!op.rows[0]) return null;
  const [trips, notes, relations] = await Promise.all([
    db.query<
      Row & {
        trip_id: string;
        edition_id: string;
        current: boolean;
        days: number;
        days_raw: string;
        first_sec: number | null;
        last_sec: number | null;
      }
    >(
      `SELECT v.trip_id::text AS trip_id, v.edition_id, (ce.trip_id IS NOT NULL) AS current, e.valid_from,
              v.days, v.days_raw, v.special_days, v.run_type, v.service_direction AS direction, t.note,
              v.first_sec, v.last_sec, v.stop_count,
              ${REF('c')} AS train_class, ${REF('m')} AS rolling_stock_model, ${REF('sv')} AS service,
              coalesce((SELECT json_agg(json_build_object('id', x.id, 'name_ko', x.name_ko) ORDER BY u.n)
                          FROM unnest(v.via_service_ids) WITH ORDINALITY AS u(id, n)
                          JOIN service x ON x.id = u.id AND x.deleted_at IS NULL), '[]'::json) AS via_services,
              ${REF('so')} AS origin, ${REF('sd')} AS dest
         FROM v_train_trip v JOIN train_trip t ON t.id = v.trip_id
         JOIN timetable_edition e ON e.id = v.edition_id
         LEFT JOIN v_trip_current ce ON ce.trip_id = v.trip_id
         LEFT JOIN train_class c ON c.id = v.train_class_id AND c.deleted_at IS NULL
         LEFT JOIN rolling_stock_model m ON m.id = v.rolling_stock_model_id AND m.deleted_at IS NULL
         LEFT JOIN service sv ON sv.id = v.service_id AND sv.deleted_at IS NULL
         LEFT JOIN station so ON so.id = v.origin_station_id AND so.deleted_at IS NULL
         LEFT JOIN station sd ON sd.id = v.dest_station_id AND sd.deleted_at IS NULL
        WHERE v.operator_id = $1 AND v.train_no = $2
        ORDER BY e.valid_from DESC, v.first_sec NULLS LAST, v.days DESC, v.days_raw`,
      [opId, trainNo],
    ),
    db.query<Row & { source_id: string }>(
      `SELECT n.kind, ${fz('n.date')} AS date, n.text, n.source_id
         FROM operator_train_note n WHERE n.operator_id = $1 AND n.train_no = $2 ORDER BY n.ord, n.id`,
      [opId, trainNo],
    ),
    // 관계는 양쪽에서(101 → 9101 중련이면 9101 페이지에도 101)
    db.query<Row & { source_id: string }>(
      `SELECT CASE WHEN r.train_no = $2 THEN r.related_train_no ELSE r.train_no END AS related_train_no, r.kind,
              ${fz('r.valid_from')} AS valid_from, ${fz('r.valid_to')} AS valid_to, r.note, r.source_id
         FROM operator_train_relation r WHERE r.operator_id = $1 AND (r.train_no = $2 OR r.related_train_no = $2)
        ORDER BY r.ord, r.id`,
      [opId, trainNo],
    ),
  ]);
  if (!trips.rows.length && !notes.rows.length && !relations.rows.length) return null;

  const editions = await editionsById(
    db,
    trips.rows.map((r) => r.edition_id),
  );
  const current = trips.rows.filter((r) => r.current);
  const ids = current.map((r) => r.trip_id);
  const [stops, paths, ranges] = ids.length
    ? await Promise.all([
        db.query<Row & { trip_id: string; arr_sec: number | null; dep_sec: number | null }>(
          `SELECT s.trip_id::text AS trip_id, s.seq, s.line_station_id, ls.station_id, ls.line_id,
                  coalesce(st.name_ko, s.raw_name) AS name_ko, s.raw_name, s.arr_sec, s.dep_sec, s.stops
             FROM train_trip_stop s
             LEFT JOIN line_station ls ON ls.id = s.line_station_id AND ls.deleted_at IS NULL
             LEFT JOIN station st ON st.id = ls.station_id AND st.deleted_at IS NULL
            WHERE s.trip_id = ANY ($1::bigint[]) ORDER BY s.trip_id, s.seq`,
          [ids],
        ),
        db.query<Row & { trip_id: string }>(
          `SELECT p.trip_id::text AS trip_id, p.path_key,
                  ${LINES_JSON('p.line_ids')} AS lines,
                  -- 노선이 바뀌는 자리(앞 노선 마지막 정차 ~ 뒤 노선 첫 정차, 0078)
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
      ])
    : [{ rows: [] }, { rows: [] }, { rows: [] }];

  const byTrip = <T extends { trip_id: string }>(rows: T[]) => {
    const m = new Map<string, Omit<T, 'trip_id'>[]>();
    for (const { trip_id, ...rest } of rows) m.set(trip_id, [...(m.get(trip_id) ?? []), rest]);
    return m;
  };
  const stopMap = byTrip(stops.rows);
  const pathMap = byTrip(paths.rows);
  const rangeMap = byTrip(ranges.rows);

  const tripOut: PublicTrainTrip[] = current.map((r) => {
    const p = pathMap.get(r.trip_id)?.[0];
    return {
      edition: editions.get(r.edition_id)!,
      days: runDaysOf(r.days),
      days_raw: r.days_raw,
      special_days: r.special_days as PublicTrainTrip['special_days'],
      run_type: r.run_type as PublicTrainTrip['run_type'],
      direction: r.direction as PublicTrainTrip['direction'],
      train_class: r.train_class as PublicTrainTrip['train_class'],
      rolling_stock_model: r.rolling_stock_model as PublicTrainTrip['rolling_stock_model'],
      service: r.service as PublicTrainTrip['service'],
      via_services: r.via_services as PublicTrainTrip['via_services'],
      origin: r.origin as PublicTrainTrip['origin'],
      dest: r.dest as PublicTrainTrip['dest'],
      first_time: secToHm(r.first_sec),
      last_time: secToHm(r.last_sec),
      note: (r.note as string | null) ?? null,
      stops: (stopMap.get(r.trip_id) ?? []).map((s) => ({
        seq: s.seq as number,
        line_station_id: (s.line_station_id as string | null) ?? null,
        station_id: (s.station_id as string | null) ?? null,
        line_id: (s.line_id as string | null) ?? null,
        name_ko: s.name_ko as string,
        raw_name: s.raw_name as string,
        arr_time: secToHms(s.arr_sec as number | null),
        dep_time: secToHms(s.dep_sec as number | null),
        arr_minute: secToMinute(s.arr_sec as number | null),
        dep_minute: secToMinute(s.dep_sec as number | null),
        stops: s.stops as boolean,
      })),
      path: p
        ? {
            path_key: p.path_key as string,
            lines: p.lines as { id: string; name_ko: string; color: string | null }[],
            changes: p.changes as { from: { id: string; name_ko: string }; to: { id: string; name_ko: string } }[],
          }
        : null,
      number_ranges: (rangeMap.get(r.trip_id) ?? []) as PublicTrainTrip['number_ranges'],
    };
  });
  const history = trips.rows
    .filter((r) => !r.current)
    .map((r) => ({
      edition: editions.get(r.edition_id)!,
      days: runDaysOf(r.days),
      days_raw: r.days_raw,
      run_type: r.run_type as PublicTrainTrip['run_type'],
      service: r.service as PublicTrainTrip['service'],
      origin: r.origin as PublicTrainTrip['origin'],
      dest: r.dest as PublicTrainTrip['dest'],
      first_time: secToHm(r.first_sec),
      stop_count: Number(r.stop_count ?? 0),
    }));
  const sources = await sourcesById(db, [
    ...[...editions.values()].map((e) => e.source_id),
    ...notes.rows.map((n) => n.source_id),
    ...relations.rows.map((n) => n.source_id),
  ]);
  return {
    operator: op.rows[0],
    train_no: trainNo,
    trips: tripOut,
    history,
    notes: notes.rows as PublicTrain['notes'],
    relations: relations.rows as PublicTrain['relations'],
    sources,
  };
}

// ------------------------------------------------------------------ 역 시간표(열차 단위 ↔ 옛 세트, ST-21)

type TtSet = PublicTimetable['sets'][number];
type TtSource = PublicTimetable['timetable_sources'][number];

export interface StationTripTimetable {
  /** 현재 판 열차 자료가 있는 정거장 — 이 정거장의 옛 세트는 쓰지 않는다 */
  tripLineStations: Set<string>;
  sources: TtSource[];
  sets: TtSet[];
}

/**
 * 역 그룹의 정거장별 열차 단위 발차(현재 판, 정거장·운행 노선·운행 노선 방향·요일 구분 평일/토요일/일요일·공휴일 — 0077 비트).
 * 발차 = 서는 정거장 중 그 열차의 마지막 정차가 아닌 곳(종착 도착은 빼고), 시각 = 출발(없으면 도착).
 */
export async function stationTripTimetable(db: Queryable, stationId: string): Promise<StationTripTimetable> {
  const [lsRows, dep] = await Promise.all([
    db.query<{ line_station_id: string; line_id: string; edition_id: string }>(
      `SELECT DISTINCT s.line_station_id, ls.line_id, t.edition_id
         FROM train_trip_stop s JOIN line_station ls ON ls.id = s.line_station_id AND ls.deleted_at IS NULL
         JOIN train_trip t ON t.id = s.trip_id JOIN v_trip_current ce ON ce.trip_id = t.id
        WHERE ls.station_id = $1 AND s.stops
        ORDER BY ls.line_id, s.line_station_id, t.edition_id`,
      [stationId],
    ),
    db.query<{
      line_station_id: string;
      line_id: string;
      service_id: string | null;
      service_name: string | null;
      direction: string;
      days: number;
      train_no: string;
      operator_id: string;
      run_type: string;
      train_class_id: string | null;
      train_class_name: string | null;
      dest_station_id: string | null;
      dest_name: string | null;
      sec: number;
      edition_id: string;
    }>(
      `SELECT s.line_station_id, ls.line_id, v.service_id, sv.name_ko AS service_name, v.service_direction AS direction, v.days,
              v.train_no, v.operator_id, v.run_type, c.id AS train_class_id, c.name_ko AS train_class_name,
              sd.id AS dest_station_id, sd.name_ko AS dest_name, coalesce(s.dep_sec, s.arr_sec) AS sec, v.edition_id
         FROM train_trip_stop s
         JOIN line_station ls ON ls.id = s.line_station_id AND ls.deleted_at IS NULL
         JOIN v_train_trip v ON v.trip_id = s.trip_id
         JOIN v_trip_current ce ON ce.trip_id = v.trip_id
         LEFT JOIN service sv ON sv.id = v.service_id AND sv.deleted_at IS NULL
         LEFT JOIN station sd ON sd.id = v.dest_station_id AND sd.deleted_at IS NULL
         LEFT JOIN train_class c ON c.id = v.train_class_id AND c.deleted_at IS NULL
        WHERE ls.station_id = $1 AND s.stops
          AND EXISTS (SELECT 1 FROM train_trip_stop x WHERE x.trip_id = s.trip_id AND x.stops AND x.seq > s.seq)
        ORDER BY sec, v.train_no`,
      [stationId],
    ),
  ]);
  const editions = await editionsById(
    db,
    lsRows.rows.map((r) => r.edition_id),
  );
  const tripLineStations = new Set(lsRows.rows.map((r) => r.line_station_id));
  const srcMap = new Map<string, TtSource>();
  for (const r of lsRows.rows) {
    const s = srcMap.get(r.line_station_id) ?? {
      line_station_id: r.line_station_id,
      line_id: r.line_id,
      kind: 'trips' as const,
      editions: [],
    };
    const e = editions.get(r.edition_id);
    if (e && !s.editions.some((x) => x.id === e.id)) s.editions.push(e);
    srcMap.set(r.line_station_id, s);
  }

  const sets = new Map<string, TtSet & { _svc: string; _dir: number; _day: number }>();
  for (const d of dep.rows) {
    const direction = isCode('direction', d.direction) ? d.direction : 'unknown';
    for (const day of dayTypesOf(d.days)) {
      const svc = d.service_id ?? 'none';
      const id = `trips-${d.line_station_id}-${svc}-${direction}-${day}`;
      let set = sets.get(id);
      if (!set) {
        const e = editions.get(d.edition_id);
        set = {
          set_id: id,
          kind: 'trips',
          line_station_id: d.line_station_id,
          edition_id: d.edition_id,
          line_id: d.line_id,
          service_id: d.service_id,
          route_code: null,
          day_type: day,
          direction,
          direction_label: `${d.service_name ? `${d.service_name} ` : ''}${codeLabel('direction', direction)}`,
          day_note: null,
          data_as_of: e ? (e.data_as_of ?? e.valid_from) : null,
          source_id: e?.source_id ?? null,
          entries: [],
          _svc: d.service_name ?? '',
          _dir: dirIdx(direction),
          _day: codes.dayType.values.indexOf(day),
        };
        sets.set(id, set);
      }
      // 요일 묶음 일부만 다니면(평일 중 월·금 등) 메모
      const bits = d.days & DAY_TYPE_BITS[day];
      set.entries.push({
        minute: Math.floor(d.sec / 60),
        dest_name: d.dest_name,
        dest_station_id: d.dest_station_id,
        train_no: d.train_no,
        note: bits !== DAY_TYPE_BITS[day] ? `${daysLabel(bits)}만` : null,
        operator_id: d.operator_id,
        run_type: isCode('runType', d.run_type) ? d.run_type : null,
        train_class: d.train_class_id
          ? { id: d.train_class_id, name_ko: d.train_class_name ?? d.train_class_id }
          : null,
      });
    }
  }
  const out = [...sets.values()]
    .sort(
      (a, b) =>
        String(a.line_id).localeCompare(String(b.line_id)) ||
        a._svc.localeCompare(b._svc, 'ko') ||
        a._day - b._day ||
        a._dir - b._dir,
    )
    .map(({ _svc: _a, _dir: _b, _day: _c, ...s }) => s);
  return { tripLineStations, sources: [...srcMap.values()], sets: out };
}

/** 시간표 세트(항목 포함) → 요약(첫차·막차·편수·시간대별) */
export function summarizeSet(s: TtSet) {
  const mins = s.entries.map((e) => e.minute);
  const byHour = Array.from({ length: 24 }, () => 0);
  for (const m of mins) byHour[Math.floor(m / 60) % 24]! += 1;
  const { entries: _e, ...rest } = s;
  return {
    ...rest,
    first_minute: mins.length ? Math.min(...mins) : null,
    last_minute: mins.length ? Math.max(...mins) : null,
    count: mins.length,
    by_hour: byHour,
  };
}

/** 열차 자료가 없는 정거장(옛 세트)의 출처 종류 항목 */
export function legacySources(
  sets: readonly { line_station_id: string | null; line_id: string | null }[],
  tripLineStations: ReadonlySet<string>,
): TtSource[] {
  const seen = new Map<string, TtSource>();
  for (const s of sets) {
    if (s.line_station_id && tripLineStations.has(s.line_station_id)) continue;
    const k = s.line_station_id ?? '';
    if (!seen.has(k))
      seen.set(k, { line_station_id: s.line_station_id, line_id: s.line_id, kind: 'legacy_sets', editions: [] });
  }
  return [...seen.values()];
}
