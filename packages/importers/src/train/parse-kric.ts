/**
 * 레일포털(KRIC) 역사별 운행시각표(convenientInfo/stationTimetable) 해석 — 2026-12-04(todo-261204 3절).
 * 원문 = tools/api-snapshot 의 kric_by_station.py 가 받은 JSON(.json.gz 또는 .json): { ...메타, rows: [...] }.
 * 행 = (운영기관 코드 railOprIsttCd · 선 코드 lnCd · 역 코드 stinCd · 역명 _stin_nm · 열차번호 trnNo · 요일 dayCd/dayNm ·
 *      도착 arvTm · 출발 dptTm("HHMMSS") · 시발역 orgStinCd · 종착역 tmnStinCd).
 * - 운행 키 = (운영기관, 선, 요일, 열차번호). 정거장별 행을 시각 순으로 늘어놓아 열차 하나로 묶는다(정거장 순서는 자료에 없다).
 * - route_code = "<운영기관>:<선>"(대응표 dataset_key kric_station_timetable — service.source_routes).
 * - 요일: 8 평일 · 7 토 · 9 휴일. 그 선에 토(7)가 없으면 휴일 = 토·일·공휴일, 있으면 휴일 = 일·공휴일.
 * - 시각이 없는 칸(null·빈칸)은 없음. "000000" 은 자정(0시) 출발로 읽는다 — 자정 넘김은 finish 가 편다.
 * - 방향은 자료에 없다 — 열차번호 번호대의 짝·홀 규칙으로 정한다(build).
 * - routes 를 주면 그 route_code 의 행만 읽는다.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { warn, type ParsedFile, type RawPiece, type RawStop, type TripDays } from './model';

export interface KricStationRow {
  railOprIsttCd: string;
  lnCd: string;
  stinCd: string;
  _stin_nm?: string | null;
  trnNo: string;
  dayCd: string;
  dayNm?: string | null;
  arvTm: string | null;
  dptTm: string | null;
  orgStinCd?: string | null;
  tmnStinCd?: string | null;
}

const WEEKDAY: TripDays = { days: 31, special_days: [] };
const SATURDAY: TripDays = { days: 32, special_days: [] };
const HOLIDAY: TripDays = { days: 192, special_days: [] };
const WEEKEND: TripDays = { days: 224, special_days: [] };

/** "HHMMSS" → 초. 빈칸·null·형식이 다르면 null */
export function kricSec(v: string | null | undefined): number | null {
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec((v ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  const s = Number(m[3]);
  if (h > 47 || mi > 59 || s > 59) return null;
  return h * 3600 + mi * 60 + s;
}

export const kricRouteCode = (r: Pick<KricStationRow, 'railOprIsttCd' | 'lnCd'>): string =>
  `${r.railOprIsttCd}:${r.lnCd}`;

/** 시각 순, 새벽 값이 저녁 값과 섞여 있으면 자정 넘김으로 편다 */
function finish(stops: RawStop[]): void {
  const all = stops.flatMap((s) => [s.arr, s.dep]).filter((x): x is number => x !== null);
  if (all.some((x) => x < 4 * 3600) && all.some((x) => x >= 20 * 3600))
    for (const s of stops) {
      if (s.arr !== null && s.arr < 4 * 3600) s.arr += 86400;
      if (s.dep !== null && s.dep < 4 * 3600) s.dep += 86400;
    }
  stops.sort((a, b) => (a.arr ?? a.dep!) - (b.arr ?? b.dep!) || (a.dep ?? a.arr!) - (b.dep ?? b.arr!));
}

export function parseKricStationRows(
  rows: KricStationRow[],
  into: RawPiece[],
  w: Map<string, string[]>,
  routes?: Set<string>,
): void {
  const withSat = new Set<string>();
  for (const r of rows) if (r.dayCd === '7') withSat.add(kricRouteCode(r));
  const trips = new Map<string, RawPiece & { names: Map<string, string> }>();
  for (const r of rows) {
    const route = kricRouteCode(r);
    if (routes && !routes.has(route)) continue;
    const day: [string, TripDays] | undefined =
      r.dayCd === '8'
        ? ['평일', WEEKDAY]
        : r.dayCd === '7'
          ? ['토', SATURDAY]
          : r.dayCd === '9'
            ? withSat.has(route)
              ? ['휴일', HOLIDAY]
              : ['휴일(토 포함)', WEEKEND]
            : undefined;
    const arr = kricSec(r.arvTm);
    const dep = kricSec(r.dptTm);
    const name = (r._stin_nm ?? '').trim();
    if (!day || !r.trnNo || !name || (arr === null && dep === null)) {
      warn(w, '해석할 수 없는 행', `${route} ${r.trnNo} ${name || r.stinCd} ${r.arvTm}/${r.dptTm} dayCd=${r.dayCd}`);
      continue;
    }
    const key = `${route}|${r.dayCd}|${r.trnNo}`;
    let T = trips.get(key);
    if (!T)
      trips.set(
        key,
        (T = {
          train_no: r.trnNo,
          days_raw: day[0],
          days: day[1],
          route_code: route,
          route_label: null,
          direction: null,
          run_type: 'local',
          origin_raw: null,
          dest_raw: null,
          notes: [],
          source_ref: `stationTimetable ${route} ${day[0]} ${r.trnNo}`,
          stops: [],
          names: new Map(),
        }),
      );
    T.names.set(r.stinCd, name);
    T.stops.push({ name, arr, dep });
    if (r.orgStinCd && !T.origin_raw) T.origin_raw = r.orgStinCd;
    if (r.tmnStinCd && !T.dest_raw) T.dest_raw = r.tmnStinCd;
  }
  for (const T of trips.values()) {
    finish(T.stops);
    if (T.stops.length < 2) {
      warn(w, '정거장이 하나뿐인 열차', T.source_ref);
      continue;
    }
    // 시발·종착은 역 코드로 온다 — 같은 열차 안의 역명으로 바꾸고, 없으면 첫·끝 정거장 이름
    T.origin_raw = (T.origin_raw ? T.names.get(T.origin_raw) : undefined) ?? T.stops[0]!.name;
    T.dest_raw = (T.dest_raw ? T.names.get(T.dest_raw) : undefined) ?? T.stops[T.stops.length - 1]!.name;
    T.stops[0]!.arr = null;
    T.stops[T.stops.length - 1]!.dep = null;
    const { names: _names, ...piece } = T;
    into.push(piece);
  }
}

/** 받은 파일(.json.gz·.json) → 조각. data_as_of = 받은 날(fetched_at) */
export function parseKricStationFile(path: string, routes?: Set<string>): ParsedFile {
  const buf = readFileSync(path);
  const text = (path.endsWith('.gz') ? gunzipSync(buf) : buf).toString('utf8');
  const d = JSON.parse(text) as
    { rows?: KricStationRow[]; fetched_at?: string; endpoint_id?: string } | KricStationRow[];
  const rows = Array.isArray(d) ? d : (d.rows ?? []);
  const warnings = new Map<string, string[]>();
  const pieces: RawPiece[] = [];
  parseKricStationRows(rows, pieces, warnings, routes);
  const fetched = Array.isArray(d) ? null : (d.fetched_at ?? null);
  return {
    format: 'ops',
    pieces,
    data_as_of: fetched ? fetched.slice(0, 10) : null,
    meta: { rows: rows.length, trips: pieces.length, routes: routes ? [...routes].sort() : 'all' },
    warnings,
  };
}
