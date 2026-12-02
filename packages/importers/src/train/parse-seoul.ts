/**
 * 서울교통공사 도시철도 열차운행시각표(CSV, cp949 또는 UTF-8) 해석.
 * 열: 고유번호 · 호선 · 역사코드 · 역사명 · 주중주말(DAY·SAT·END) · 방향(UP·DOWN·IN·OUT) · 급행여부(1 = 급행) · 열차코드 ·
 *     열차도착시간 · 열차출발시간("HH:MM:SS", 자정 넘으면 24·25시) · 출발역 · 도착역.
 * - 운행 키 = (호선, 주중주말, 열차코드). 행은 역 순으로 실려 있어 시각 순으로 다시 늘어놓는다.
 * - `00:00:00` = 시각 없음(첫 역 도착·끝 역 출발 자리). 중간 정거장의 도착만 없으면 통과(급행 통과역). 자정 넘김은 24시 표기 — 00~03시 값이 저녁 값과 섞이면 +86400.
 */
import { readFileSync } from 'node:fs';
import { clockSec, warn, type ParsedFile, type RawPiece, type TripDirection } from './model';

const DIRS: Record<string, TripDirection> = { UP: 'up', DOWN: 'down', IN: 'inner', OUT: 'outer' };

/** 버퍼 → 글자: UTF-8 로 읽어 보고 깨지면 cp949(WHATWG euc-kr) */
export function decodeText(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('euc-kr').decode(buf);
  }
}

/** CSV 한 줄 → 칸(큰따옴표 묶음·"" 이스케이프) */
export function csvCells(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const secOf = (t: string | undefined): number | null => {
  if (!t) return null;
  const s = clockSec(t);
  return s === null || s === 0 ? null : s;
};

export function parseSeoulCsvText(text: string): ParsedFile {
  const warnings = new Map<string, string[]>();
  const lines = text.split(/\r?\n/);
  const header = csvCells(lines[0] ?? '');
  const col = (n: string) => {
    const i = header.indexOf(n);
    if (i < 0) throw new Error(`서울교통공사 시각표: 열 "${n}" 없음(머리글 ${header.join(',')})`);
    return i;
  };
  const C = {
    line: col('호선'),
    name: col('역사명'),
    day: col('주중주말'),
    dir: col('방향'),
    exp: col('급행여부'),
    code: col('열차코드'),
    arr: col('열차도착시간'),
    dep: col('열차출발시간'),
    from: col('출발역'),
    to: col('도착역'),
  };
  const trips = new Map<string, RawPiece>();
  let rows = 0;
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]!.trim()) continue;
    const c = csvCells(lines[i]!);
    // 3호선의 코레일 열차는 "3002K" 처럼 기관 글자가 뒤에 붙어 있다 — 다른 자료와 같은 "K3002" 로(같은 열차로 묶이게, 2026-12-02)
    const code = (c[C.code] ?? '').replace(/^(\d+)([A-Z])$/, '$2$1');
    const line = c[C.line] ?? '';
    const day = c[C.day] ?? '';
    if (!code || !line) continue;
    rows++;
    const key = `${line}|${day}|${code}`;
    let T = trips.get(key);
    if (!T) {
      const dirRaw = (c[C.dir] ?? '').toUpperCase();
      const direction = DIRS[dirRaw] ?? null;
      if (!direction) warn(warnings, '방향을 해석할 수 없음', `${line}호선 ${code} "${dirRaw}"`);
      trips.set(
        key,
        (T = {
          train_no: code,
          days_raw: day,
          route_code: line,
          route_label: `${line}호선`,
          direction,
          run_type: c[C.exp] === '1' ? 'express' : 'local',
          origin_raw: c[C.from] || null,
          dest_raw: c[C.to] || null,
          notes: [],
          source_ref: `${line}호선 ${day} ${code} (${i + 1}행~)`,
          stops: [],
        }),
      );
    }
    const arr = secOf(c[C.arr]);
    const dep = secOf(c[C.dep]);
    if (arr === null && dep === null) continue;
    T.stops.push({ name: c[C.name] ?? '', arr, dep });
  }
  const pieces: RawPiece[] = [];
  for (const T of trips.values()) {
    // 00~03시 값이 20시 이후 값과 함께 있으면 자정을 넘긴 것(24시 표기를 쓰지 않은 행)
    const all = T.stops.flatMap((s) => [s.arr, s.dep]).filter((x): x is number => x !== null);
    if (all.some((x) => x < 4 * 3600) && all.some((x) => x >= 20 * 3600))
      for (const s of T.stops) {
        if (s.arr !== null && s.arr < 4 * 3600) s.arr += 86400;
        if (s.dep !== null && s.dep < 4 * 3600) s.dep += 86400;
      }
    T.stops.sort((a, b) => (a.arr ?? a.dep!) - (b.arr ?? b.dep!) || (a.dep ?? a.arr!) - (b.dep ?? b.arr!));
    // 통과(2026-12-02): 중간 정거장에 도착 없이 출발(통과 시각)만 있으면 서지 않는다 — 1호선 급행의 통과역이 이렇게 실린다
    // (코레일 노선별 시간표와 같은 표기. 서울교통공사 자체 열차에는 이런 행이 없다)
    T.stops.forEach((s, i) => {
      if (i > 0 && i < T.stops.length - 1 && s.arr === null && s.dep !== null) {
        s.pass = true;
        s.arr = s.dep;
      }
    });
    if (T.stops.length) pieces.push(T);
  }
  return { format: 'seoul', pieces, data_as_of: null, meta: { rows, trips: pieces.length }, warnings };
}

export function parseSeoulCsv(path: string): ParsedFile {
  return parseSeoulCsvText(decodeText(readFileSync(path)));
}
