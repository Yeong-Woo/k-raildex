/**
 * 열차 단위 시간표 쓰기(기계적 데이터 쓰기 경로, Q98 A — docs/spec/03-data-model.md 4-17-1절).
 * 한 트랜잭션 안에서(바깥이 연다): 같은 id 의 판을 지우고(열차 운행·정차는 CASCADE) 새 판·운행·정차를 넣은 뒤,
 * 같은 (운영기관, 범위)의 앞 판 valid_to = 새 판 시작 전날, 뒤 판이 있으면 새 판 valid_to = 뒤 판 시작 전날.
 * 끝에 `SELECT refresh_trip_path()`(운행 경로 구체화 뷰). 같은 입력이면 같은 결과(멱등).
 */
import type { Queryable } from '@k-raildex/domain';
import type { BuiltTrip } from './build';

export interface EditionInput {
  id: string;
  operator_id: string;
  scope: string;
  valid_from: string;
  valid_basis: 'revision' | 'data_as_of';
  data_as_of: string | null;
  title: string;
  source_id: string;
  note?: string | null;
}

export interface TrainWriteStats {
  deleted_editions: number;
  closed_previous: number;
  trips: number;
  stops: number;
}

const TRIP_COLS = 16;

export async function writeEditionNoTx(
  db: Queryable,
  ed: EditionInput,
  trips: BuiltTrip[],
  runId: number | null,
): Promise<TrainWriteStats> {
  const del = await db.query(`DELETE FROM timetable_edition WHERE id = $1`, [ed.id]);
  const next = await db.query<{ valid_to: string }>(
    `SELECT to_char(min(valid_from) - 1, 'YYYY-MM-DD') AS valid_to FROM timetable_edition
      WHERE operator_id = $1 AND scope = $2 AND valid_from > $3::date`,
    [ed.operator_id, ed.scope, ed.valid_from],
  );
  await db.query(
    `INSERT INTO timetable_edition (id, operator_id, scope, valid_from, valid_basis, valid_to, data_as_of, title,
       source_id, import_run_id, note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      ed.id,
      ed.operator_id,
      ed.scope,
      ed.valid_from,
      ed.valid_basis,
      next.rows[0]?.valid_to ?? null,
      ed.data_as_of,
      ed.title,
      ed.source_id,
      runId,
      ed.note ?? null,
    ],
  );
  const prev = await db.query(
    `UPDATE timetable_edition SET valid_to = $3::date - 1
      WHERE operator_id = $1 AND scope = $2 AND valid_from < $3::date AND (valid_to IS NULL OR valid_to >= $3::date)`,
    [ed.operator_id, ed.scope, ed.valid_from],
  );
  let stops = 0;
  for (let i = 0; i < trips.length; i += 500) {
    const chunk = trips.slice(i, i + 500);
    const params: unknown[] = [];
    const values = chunk.map((t) => {
      params.push(
        ed.id,
        t.operator_id,
        t.train_no,
        t.service_id,
        t.via_service_ids,
        t.train_class_id,
        t.rolling_stock_model_id,
        t.run_type,
        t.direction,
        t.days,
        t.special_days,
        t.days_raw,
        t.origin_raw,
        t.dest_raw,
        t.note,
        t.source_ref,
      );
      const b = params.length - TRIP_COLS;
      return `(${Array.from({ length: TRIP_COLS }, (_, j) => `$${b + j + 1}`).join(', ')})`;
    });
    const r = await db.query<{ id: string; operator_id: string; train_no: string; days_raw: string }>(
      `INSERT INTO train_trip (edition_id, operator_id, train_no, service_id, via_service_ids, train_class_id,
         rolling_stock_model_id, run_type, direction, days, special_days, days_raw, origin_raw, dest_raw, note, source_ref)
       VALUES ${values.join(', ')} RETURNING id, operator_id, train_no, days_raw`,
      params,
    );
    const idOf = new Map(r.rows.map((x) => [`${x.operator_id}|${x.train_no}|${x.days_raw}`, x.id]));
    const cols: [string[], number[], (string | null)[], string[], (number | null)[], (number | null)[], boolean[]] = [
      [],
      [],
      [],
      [],
      [],
      [],
      [],
    ];
    for (const t of chunk) {
      const id = idOf.get(`${t.operator_id}|${t.train_no}|${t.days_raw}`)!;
      for (const s of t.stops) {
        cols[0].push(id);
        cols[1].push(s.seq);
        cols[2].push(s.line_station_id);
        cols[3].push(s.raw_name);
        cols[4].push(s.arr_sec);
        cols[5].push(s.dep_sec);
        cols[6].push(s.stops);
      }
    }
    await db.query(
      `INSERT INTO train_trip_stop (trip_id, seq, line_station_id, raw_name, arr_sec, dep_sec, stops)
       SELECT * FROM unnest($1::bigint[], $2::int[], $3::text[], $4::text[], $5::int[], $6::int[], $7::boolean[])`,
      cols,
    );
    stops += cols[0].length;
  }
  return { deleted_editions: del.rowCount ?? 0, closed_previous: prev.rowCount ?? 0, trips: trips.length, stops };
}

/** 운행 경로 구체화 뷰 갱신(0076). 막 넣은 행의 통계가 없으면 계획이 나빠져(수십만 정차) 먼저 ANALYZE 한다 */
export async function refreshTripPath(db: Queryable): Promise<void> {
  await db.query(`ANALYZE train_trip, train_trip_stop`);
  await db.query(`SELECT refresh_trip_path()`);
}
