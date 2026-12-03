/**
 * 열차 시간표 조회의 공용 SQL 조각 — 관리용(admin-trains.ts)과 공개용(public/timetable.ts)이 같은 규칙을 쓴다(품질 검토 C-1).
 * 규칙을 바꿀 때는 여기만 고친다. 두 쪽은 판 조건(관리 = 고른 판, 공개 = 현재 판)과 출력 모양만 다르다.
 */

/** {id, name_ko} JSON(없으면 NULL) */
export const REF_JSON = (alias: string) =>
  `CASE WHEN ${alias}.id IS NULL THEN NULL ELSE json_build_object('id', ${alias}.id, 'name_ko', ${alias}.name_ko) END`;

/**
 * 역 그룹의 발차: 정차 s(train_trip_stop) · 정거장 ls · 열차 v(v_train_trip) · 운행 노선 sv · 종착 역 그룹 sd · 등급 c.
 * 판 조건을 거는 조인(공개: v_trip_current)은 `extraJoin` 으로 끼운다.
 */
export const STATION_DEPARTURE_FROM = (extraJoin = '') => `
         FROM train_trip_stop s
         JOIN line_station ls ON ls.id = s.line_station_id AND ls.deleted_at IS NULL
         JOIN v_train_trip v ON v.trip_id = s.trip_id
         ${extraJoin}
         LEFT JOIN service sv ON sv.id = v.service_id AND sv.deleted_at IS NULL
         LEFT JOIN station sd ON sd.id = v.dest_station_id AND sd.deleted_at IS NULL
         LEFT JOIN train_class c ON c.id = v.train_class_id AND c.deleted_at IS NULL`;

/** 발차 = 서는 정거장 가운데 그 열차의 마지막 정차가 아닌 곳(종착 도착은 뺀다). `stationParam` = 역 그룹 id 자리 표시자 */
export const STATION_DEPARTURE_WHERE = (stationParam: string) =>
  `ls.station_id = ${stationParam} AND s.stops
          AND EXISTS (SELECT 1 FROM train_trip_stop x WHERE x.trip_id = s.trip_id AND x.stops AND x.seq > s.seq)`;

/** 발차 시각 = 출발(없으면 도착) */
export const STATION_DEPARTURE_SEC = `coalesce(s.dep_sec, s.arr_sec)`;

/** 노선이 바뀌는 자리(앞 노선 마지막 정차 ~ 뒤 노선 첫 정차, 0078) — 별칭 p = mv_trip_path */
export const PATH_CHANGES_JSON = `coalesce((SELECT json_agg(json_build_object('from', json_build_object('id', f.id, 'name_ko', f.name_ko),
                                                          'to', json_build_object('id', t.id, 'name_ko', t.name_ko)) ORDER BY u.n)
                          FROM unnest(p.change_from_station_ids, p.change_to_station_ids) WITH ORDINALITY AS u(fid, tid, n)
                          JOIN station f ON f.id = u.fid JOIN station t ON t.id = u.tid), '[]'::json)`;

/** 열차가 속한 번호대 — 별칭 x = v_trip_number_range, r = train_number_range. `idsParam` = trip id 배열 자리 표시자 */
export const TRIP_NUMBER_RANGES_SQL = (idsParam: string) =>
  `SELECT x.trip_id::text AS trip_id, r.id, r.code_prefix, r.range_from, r.range_to, r."group", r.route_text
         FROM v_trip_number_range x JOIN train_number_range r ON r.id = x.range_id
        WHERE x.trip_id = ANY (${idsParam}::bigint[]) ORDER BY r.range_from, r.id`;
