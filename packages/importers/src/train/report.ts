/**
 * 미리 보기 보고서(ST-34): 판 하나를 트랜잭션 안에서 넣은 뒤 뷰를 읽어 마크다운으로.
 * 열차 운행 수(운행 노선·등급·요일 원문별) · 미해석 역명(건수·비슷한 이름) · 운행 노선 배정 실패 · 운행구간(v_service_route) ·
 * 운행 경로(mv_trip_path) · 중련 후보(v_trip_coupling_candidate) · 옛 역별 시간표 대조(ST-21).
 */
import { serviceRouteName } from '@k-raildex/contracts';
import type { Queryable } from '@k-raildex/domain';
import type { BuiltEdition, NameStat } from './build';
import { secToHhmm, type TrainFormat } from './model';
import type { StopResolver, TrainNetwork } from './network';
import type { EditionInput, TrainWriteStats } from './writer';

/** 옛 역별 시간표 대조에 쓰는 운행 노선 종류(같은 성격의 옛 세트만 비교) */
const OLD_KINDS: Record<TrainFormat, string[]> = {
  ktx: ['high_speed'],
  intercity: ['intercity'],
  ops: ['wide_area', 'metro'],
  seoul: ['metro', 'wide_area'],
};

const esc = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|');
const countBy = <T>(xs: T[], k: (x: T) => string) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(k(x), (m.get(k(x)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

export interface ReportInput {
  db: Queryable;
  edition: EditionInput;
  built: BuiltEdition;
  net: TrainNetwork;
  resolver: StopResolver;
  format: TrainFormat;
  write: TrainWriteStats;
  dryRun: boolean;
  file: string;
  parseMeta: Record<string, unknown>;
  parseWarnings: Map<string, string[]>;
  limit?: number;
}

export async function editionReport(x: ReportInput): Promise<{ markdown: string; summary: Record<string, unknown> }> {
  const { db, edition: ed, built, net } = x;
  const L = x.limit ?? 40;
  const trips = built.trips;
  const svcName = (id: string | null) => (id ? `${net.services.get(id)?.name_ko ?? '?'} (${id})` : '(배정 못 함)');
  const md: string[] = [];
  md.push(
    `# 열차 시간표 판 미리 보기 — ${ed.id}`,
    '',
    x.dryRun
      ? '> **dry-run** — 한 트랜잭션에서 넣고 뷰를 읽은 뒤 되돌렸다(DB 에 남지 않음, ST-34).'
      : '> 적용됨(--apply).',
    '',
    `- 제목: ${ed.title}`,
    `- 운영기관 ${ed.operator_id} · 범위 ${ed.scope} · 시작일 ${ed.valid_from}(${ed.valid_basis}) · 데이터 기준일 ${ed.data_as_of ?? '-'} · 출처 ${ed.source_id}`,
    `- 파일: \`${x.file}\``,
    `- 자료 조각 ${built.diag.pieces} → 열차 운행 ${trips.length}(여러 조각을 합친 운행 ${built.diag.merged_trips}), 정차 ${x.write.stops}`,
  );
  const cur = await db.query<{ ok: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM v_timetable_edition_current WHERE id = $1) AS ok`,
    [ed.id],
  );
  if (!cur.rows[0]?.ok) md.push('- 주의: 이 판은 오늘 유효한 판이 아니다 — 운행구간(v_service_route)에 나오지 않는다');
  md.push('');

  // 1) 열차 수
  md.push(
    '## 1. 열차 운행 수',
    '',
    '### 운행 노선별',
    '',
    '| 주 운행 노선 | 열차 | 경유 운행 노선으로 실린 열차 |',
    '|---|---:|---:|',
  );
  const viaCount = new Map<string, number>();
  for (const t of trips) for (const v of t.via_service_ids) viaCount.set(v, (viaCount.get(v) ?? 0) + 1);
  for (const [k, n] of countBy(trips, (t) => t.service_id ?? ''))
    md.push(`| ${esc(svcName(k || null))} | ${n} | ${k ? (viaCount.get(k) ?? 0) : '-'} |`);
  for (const [k, n] of viaCount)
    if (!trips.some((t) => t.service_id === k)) md.push(`| ${esc(svcName(k))} | 0 | ${n} |`);
  md.push('', '### 등급별', '', '| 등급 | 열차 |', '|---|---:|');
  for (const [k, n] of countBy(trips, (t) => t.train_class_id ?? '(없음)')) md.push(`| ${k} | ${n} |`);
  md.push('', '### 요일 원문별', '', '| 요일 원문 | 운행일 비트 | 열차 |', '|---|---:|---:|');
  for (const [k, n] of countBy(trips, (t) => `${t.days_raw}\u0000${t.days}`)) {
    const [raw, days] = k.split('\u0000');
    md.push(`| ${raw ? esc(raw) : '(빈칸 = 매일)'} | ${days} | ${n} |`);
  }
  md.push('', '### 운영기관·운행유형·방향', '');
  md.push(
    `- 운영기관: ${countBy(trips, (t) => t.operator_id)
      .map(([k, n]) => `${k} ${n}`)
      .join(', ')}`,
  );
  md.push(
    `- 운행유형: ${countBy(trips, (t) => t.run_type)
      .map(([k, n]) => `${k} ${n}`)
      .join(', ')}`,
  );
  md.push(
    `- 자료 방향: ${countBy(trips, (t) => t.direction ?? '(없음)')
      .map(([k, n]) => `${k} ${n}`)
      .join(', ')}`,
  );
  const diag = built.diag;
  if (diag.day_fail.size)
    md.push(
      `- **요일 해석 실패**(운행일 0 으로 넣음): ${[...diag.day_fail].map(([k, n]) => `"${k}" ${n}`).join(', ')}`,
    );
  if (diag.class_unmapped.size)
    md.push(`- 등급 대응 없음(train_class 이름): ${[...diag.class_unmapped].map(([k, n]) => `${k} ${n}`).join(', ')}`);
  if (diag.stock_unmapped.size)
    md.push(
      `- 차량 형식 대응 없음(rolling_stock_model 이름 — 열차 운행의 rolling_stock_model_id 비움): ${[...diag.stock_unmapped].map(([k, n]) => `${k} ${n}`).join(', ')}`,
    );
  const noteCount = trips.filter((t) => t.note).length;
  if (noteCount)
    md.push(
      `- 메모 있는 열차 ${noteCount}: ${countBy(
        trips.filter((t) => t.note),
        (t) => t.note!,
      )
        .slice(0, 12)
        .map(([k, n]) => `"${k}" ${n}`)
        .join(', ')}`,
    );
  md.push('');

  // 2) 미해석 역명
  const stopTotal = trips.reduce((a, t) => a + t.stops.length, 0);
  const unresolvedStops = trips.reduce((a, t) => a + t.stops.filter((s) => !s.line_station_id).length, 0);
  md.push(
    '## 2. 정거장 해석',
    '',
    `정차 ${stopTotal} 중 정거장 미해석 ${unresolvedStops}(${stopTotal ? ((unresolvedStops / stopTotal) * 100).toFixed(1) : 0}%).`,
    '',
  );
  const nameTable = (title: string, m: Map<string, NameStat>, withSimilar: boolean) => {
    if (!m.size) return;
    const rows = [...m.entries()].sort((a, b) => b[1].count - a[1].count);
    md.push(`### ${title} (${rows.length}종 ${rows.reduce((a, [, v]) => a + v.count, 0)}건)`, '');
    md.push(`| 원문 이름 | 건수 | 자료 코드 |${withSimilar ? ' 비슷한 이름(후보) |' : ''}`);
    md.push(`|---|---:|---|${withSimilar ? '---|' : ''}`);
    for (const [k, v] of rows.slice(0, 80))
      md.push(
        `| ${esc(k)} | ${v.count} | ${esc([...v.routes].slice(0, 4).join(', '))}${v.routes.size > 4 ? ' …' : ''} |${
          withSimilar ? ` ${esc(x.resolver.similar(k).join(', ') || '-')} |` : ''
        }`,
      );
    if (rows.length > 80) md.push(`| … 외 ${rows.length - 80}종 | | | ${withSimilar ? '|' : ''}`);
    md.push('');
  };
  nameTable('미해석 역명', diag.unresolved, true);
  nameTable('모호(같은 이름 역 그룹 여럿, 앞뒤 노선으로도 못 고름)', diag.ambiguous, true);
  nameTable('운행 노선의 철도 노선 밖에서 찾은 정거장(전체 노선으로 해석)', diag.off_service, false);
  if (diag.prefix.size) {
    const rows = [...diag.prefix.entries()].sort((a, b) => b[1].count - a[1].count);
    md.push(
      `### 접두 일치로 해석한 줄임 이름 (${rows.length}종 ${rows.reduce((a, [, v]) => a + v.count, 0)}건 — 확인 후 정거장 별칭 source_raw 로 등록 제안)`,
      '',
      '| 원문 이름 | 해석한 역 그룹 | 건수 | 자료 코드 |',
      '|---|---|---:|---|',
      ...rows
        .slice(0, 80)
        .map(([k, v]) => `| ${esc(k)} | ${esc(v.station ?? '-')} | ${v.count} | ${esc([...v.routes].join(', '))} |`),
      '',
    );
  }

  // 3) 운행 노선 배정
  md.push('## 3. 운행 노선 배정(대응표 service_source_route)', '');
  if (diag.assign_ok.size) {
    md.push('| 자료 코드 | 배정 운행 노선(조각 수) |', '|---|---|');
    for (const [k, m] of [...diag.assign_ok].sort())
      md.push(`| ${esc(k)} | ${[...m].map(([s, n]) => `${esc(svcName(s))} ${n}`).join(', ')} |`);
    md.push('');
  }
  if (diag.assign_fail.size) {
    md.push('### 배정 실패', '', '| 자료 코드 | 원문 이름 | 이유 | 조각 |', '|---|---|---|---:|');
    for (const [k, v] of [...diag.assign_fail].sort((a, b) => b[1].pieces - a[1].pieces))
      md.push(`| ${esc(k)} | ${esc(v.label)} | ${esc(v.reason)} | ${v.pieces} |`);
    md.push('');
  } else md.push('배정 실패 없음.', '');
  if (diag.key_collisions.length) {
    md.push(
      `### 열차 키 충돌 ${diag.key_collisions.length}건`,
      '',
      '같은 (운영기관, 열차번호, 요일) 인데 이어지지 않는 조각 — 다른 열차로 보고 요일 원문 뒤에 " #자료 코드" 를 붙였다.',
      '',
      ...diag.key_collisions.slice(0, 15).map((s) => `- ${esc(s)}`),
      ...(diag.key_collisions.length > 15 ? [`- … 외 ${diag.key_collisions.length - 15}건`] : []),
      '',
    );
  }

  // 4) 운행구간
  const svcIds = [...new Set(trips.map((t) => t.service_id).filter((s): s is string => !!s))];
  md.push('## 4. 운행구간(v_service_route)', '');
  let routeRows = 0;
  if (svcIds.length) {
    const r = await db.query<Record<string, unknown>>(
      `SELECT r.*, s.name_ko AS service_name FROM v_service_route r JOIN service s ON s.id = r.service_id
        WHERE r.service_id = ANY($1::text[]) ORDER BY r.trip_count DESC, r.service_id, r.direction LIMIT $2`,
      [svcIds, L],
    );
    const total = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM v_service_route WHERE service_id = ANY($1::text[])`,
      [svcIds],
    );
    routeRows = total.rows[0]?.n ?? 0;
    md.push(`운행구간 ${routeRows}개(열차 수 상위 ${r.rows.length}).`, '');
    md.push('| 운행 노선 | 방향 | 기점 → 종점 | 이름 | 유형 | 경로 키 | 열차 | 평일·토·휴일 | 첫차~막차 | 경유 |');
    md.push('|---|---|---|---|---|---|---:|---|---|---|');
    for (const x2 of r.rows) {
      const name = serviceRouteName({
        label_ko: x2.label_ko as string | null,
        dest_name: String(x2.dest_name),
        origin_name: String(x2.origin_name),
        run_type: String(x2.run_type),
        origin_qualify: Boolean(x2.origin_qualify),
        via_name: x2.via_name as string | null,
      });
      const days = [x2.weekday_trip_count, x2.saturday_trip_count ?? x2.weekend_trip_count, x2.holiday_trip_count]
        .filter((v) => v !== undefined)
        .join('·');
      md.push(
        `| ${esc(x2.service_name)} | ${x2.direction} | ${esc(x2.origin_name)} → ${esc(x2.dest_name)} | ${esc(name)} | ${x2.run_type} | ${esc(String(x2.path_key).replace(/line-/g, ''))}${x2.is_major_path ? '' : ' (기본 경로 아님)'} | ${x2.trip_count} | ${days} | ${secToHhmm(x2.first_sec as number)}~${secToHhmm(x2.last_sec as number)} | ${esc(x2.via_name ?? '')} |`,
      );
    }
  } else md.push('운행 노선이 배정된 열차가 없어 운행구간이 없다(대응표 없음).');
  md.push('');

  // 5) 운행 경로(정차역 노선 순서, 0078)
  const p = await db.query<{ total: number; with_path: number; multi: number }>(
    `SELECT count(*)::int AS total, count(p.trip_id)::int AS with_path,
            count(*) FILTER (WHERE cardinality(p.line_ids) > 1)::int AS multi
       FROM train_trip t LEFT JOIN mv_trip_path p ON p.trip_id = t.id WHERE t.edition_id = $1`,
    [ed.id],
  );
  const pu = p.rows[0]!;
  md.push(
    '## 5. 운행 경로(mv_trip_path — 정차역이 속한 노선의 순서)',
    '',
    `열차 ${pu.total} 중 경로 계산 ${pu.with_path}(정거장 해석된 정차가 하나 이상), 노선을 바꾸는 열차 ${pu.multi}.`,
    '',
  );
  const keys = await db.query<{ k: string; n: number }>(
    `SELECT array_to_string(p.line_ids, ' > ') AS k, count(*)::int AS n FROM train_trip t JOIN mv_trip_path p ON p.trip_id = t.id
      WHERE t.edition_id = $1 AND cardinality(p.line_ids) > 1 GROUP BY 1 ORDER BY 2 DESC LIMIT 15`,
    [ed.id],
  );
  if (keys.rows.length)
    md.push('노선을 바꾸는 경로 상위:', '', ...keys.rows.map((k) => `- ${esc(k.k.replace(/line-/g, ''))} — ${k.n}`));
  md.push('');

  // 6) 중련 후보
  const cc = await db.query<{ train_no: string; other_train_no: string; days_raw: string }>(
    `SELECT train_no, other_train_no, days_raw FROM v_trip_coupling_candidate WHERE edition_id = $1
      ORDER BY train_no, other_train_no`,
    [ed.id],
  );
  md.push(
    '## 6. 중련 후보(v_trip_coupling_candidate)',
    '',
    `${cc.rows.length}쌍(같은 정차·시각, ST-9 — 품질 목록만).`,
    '',
  );
  if (cc.rows.length)
    md.push(
      cc.rows
        .slice(0, 20)
        .map((c) => `${c.train_no}·${c.other_train_no}(${c.days_raw || '빈칸'})`)
        .join(', ') + (cc.rows.length > 20 ? ` … 외 ${cc.rows.length - 20}쌍` : ''),
      '',
    );

  // 7) 옛 역별 시간표 대조
  const kinds = OLD_KINDS[x.format];
  const cmp = await db.query<{
    ls: string;
    station: string;
    line: string;
    direction: string;
    day_type: string;
    old_n: number | null;
    new_n: number | null;
  }>(
    `WITH new AS (
       SELECT s.line_station_id AS ls, v.service_direction AS direction, d.day_type, count(*)::int AS n
         FROM train_trip_stop s JOIN v_train_trip v ON v.trip_id = s.trip_id
        CROSS JOIN (VALUES ('weekday', 4), ('saturday', 32), ('holiday', 192)) AS d(day_type, bit)
        WHERE v.edition_id = $1 AND s.line_station_id IS NOT NULL AND v.days & d.bit <> 0
        GROUP BY 1, 2, 3
     ), old AS (
       SELECT t.line_station_id AS ls, t.direction, t.day_type, count(e.*)::int AS n
         FROM timetable_set t JOIN timetable_entry e ON e.set_id = t.id
         LEFT JOIN service sv ON sv.id = t.service_id
        WHERE t.line_station_id IN (SELECT ls FROM new) AND (sv.kind IS NULL OR sv.kind = ANY($2::text[]))
        GROUP BY 1, 2, 3
     )
     SELECT coalesce(n.ls, o.ls) AS ls, st.name_ko AS station, l.name_ko AS line,
            coalesce(n.direction, o.direction) AS direction, coalesce(n.day_type, o.day_type) AS day_type,
            o.n AS old_n, n.n AS new_n
       FROM new n FULL JOIN old o ON o.ls = n.ls AND o.direction = n.direction AND o.day_type = n.day_type
       JOIN line_station x ON x.id = coalesce(n.ls, o.ls) JOIN station st ON st.id = x.station_id JOIN line l ON l.id = x.line_id`,
    [ed.id, kinds],
  );
  const withOld = cmp.rows.filter((r) => r.old_n !== null);
  md.push(
    '## 7. 옛 역별 시간표 대조(ST-21)',
    '',
    `같은 정거장·방향·요일 종류(평일 = 수요일 비트, 토요일, 휴일 = 일요일·공휴일 비트)에서 옛 timetable_set/entry 행 수와 새 열차 자료 정차 수. 옛 세트는 운행 노선 종류 ${kinds.join('·')} 또는 운행 노선 없음만. 새 자료 방향은 v_train_trip.service_direction(운행 노선 상행 방면 정거장 없으면 자료 방향).`,
    '',
  );
  if (!withOld.length) md.push('대조할 옛 역별 시간표가 없다(같은 정거장에 옛 세트 없음).', '');
  else {
    const sum = (k: 'old_n' | 'new_n') => cmp.rows.reduce((a, r) => a + (r[k] ?? 0), 0);
    const matched = cmp.rows.filter((r) => r.old_n !== null && r.new_n !== null);
    md.push(
      `- 조합 ${cmp.rows.length}: 둘 다 있음 ${matched.length} · 옛 것만 ${cmp.rows.filter((r) => r.new_n === null).length} · 새 것만 ${cmp.rows.filter((r) => r.old_n === null).length}. 합계 옛 ${sum('old_n')} / 새 ${sum('new_n')}`,
      `- 둘 다 있는 조합 중 수가 같은 것 ${matched.filter((r) => r.old_n === r.new_n).length}`,
      '',
      '차이 큰 순:',
      '',
      '| 정거장 | 노선 | 방향 | 요일 | 옛 | 새 | 차이 |',
      '|---|---|---|---|---:|---:|---:|',
    );
    const sorted = [...cmp.rows].sort(
      (a, b) =>
        Math.abs((b.new_n ?? 0) - (b.old_n ?? 0)) - Math.abs((a.new_n ?? 0) - (a.old_n ?? 0)) ||
        a.ls.localeCompare(b.ls),
    );
    for (const r of sorted.slice(0, L))
      md.push(
        `| ${esc(r.station)} (${r.ls}) | ${esc(r.line)} | ${r.direction} | ${r.day_type} | ${r.old_n ?? '-'} | ${r.new_n ?? '-'} | ${(r.new_n ?? 0) - (r.old_n ?? 0)} |`,
      );
    // 역 그룹 단위(방향·정거장 무시) — 접속역 정거장 선택·방향 정의 차이를 빼고 본 차이
    const byStn = new Map<string, { station: string; day_type: string; old: number; neu: number }>();
    const stnOf = new Map(
      (
        await db.query<{ id: string; station_id: string }>(
          `SELECT id, station_id FROM line_station WHERE id = ANY($1::text[])`,
          [[...new Set(cmp.rows.map((r) => r.ls))]],
        )
      ).rows.map((r) => [r.id, r.station_id]),
    );
    for (const r of cmp.rows) {
      const k = `${stnOf.get(r.ls)}|${r.day_type}`;
      const e = byStn.get(k) ?? { station: `${r.station} (${stnOf.get(r.ls)})`, day_type: r.day_type, old: 0, neu: 0 };
      byStn.set(k, e);
      e.old += r.old_n ?? 0;
      e.neu += r.new_n ?? 0;
    }
    const stnRows = [...byStn.values()].filter((e) => e.old > 0);
    md.push(
      '',
      `역 그룹 단위(방향·정거장 무시, 옛 세트가 있는 것 ${stnRows.length} — 수가 같은 것 ${stnRows.filter((e) => e.old === e.neu).length}) 차이 큰 순:`,
      '',
      '| 역 그룹 | 요일 | 옛 | 새 | 차이 |',
      '|---|---|---:|---:|---:|',
      ...stnRows
        .sort((a, b) => Math.abs(b.neu - b.old) - Math.abs(a.neu - a.old) || a.station.localeCompare(b.station))
        .slice(0, L)
        .map((e) => `| ${esc(e.station)} | ${e.day_type} | ${e.old} | ${e.neu} | ${e.neu - e.old} |`),
      '',
    );
  }

  // 8) 다른 판과 겹치는 열차(ST-24 — 같은 운영기관·열차번호, 요일 비트가 겹치는 운행)
  const ov = await db.query<{
    edition_id: string;
    valid_from: string;
    data_as_of: string | null;
    pairs: number;
    trips: number;
    differ: number;
    no_common: number;
    samples: string[] | null;
  }>(
    `WITH pair AS (
       SELECT a.id AS a_id, b.id AS b_id, b.edition_id, a.train_no, a.days_raw,
              (SELECT count(*) FROM train_trip_stop sa JOIN line_station la ON la.id = sa.line_station_id
                 JOIN train_trip_stop sb ON sb.trip_id = b.id
                 JOIN line_station lb ON lb.id = sb.line_station_id AND lb.station_id = la.station_id
                WHERE sa.trip_id = a.id)::int AS common,
              (SELECT count(*) FROM train_trip_stop sa JOIN line_station la ON la.id = sa.line_station_id
                 JOIN train_trip_stop sb ON sb.trip_id = b.id
                 JOIN line_station lb ON lb.id = sb.line_station_id AND lb.station_id = la.station_id
                WHERE sa.trip_id = a.id
                  AND coalesce(sa.dep_sec, sa.arr_sec) IS DISTINCT FROM coalesce(sb.dep_sec, sb.arr_sec))::int AS diff
         FROM train_trip a JOIN train_trip b
           ON b.operator_id = a.operator_id AND b.train_no = a.train_no AND b.edition_id <> a.edition_id
          AND ((b.days & a.days) <> 0 OR (a.days = 0 AND b.days = 0 AND b.special_days && a.special_days))
        WHERE a.edition_id = $1
     )
     SELECT p.edition_id, to_char(e.valid_from, 'YYYY-MM-DD') AS valid_from, to_char(e.data_as_of, 'YYYY-MM-DD') AS data_as_of,
            count(*)::int AS pairs, count(DISTINCT p.a_id)::int AS trips,
            count(*) FILTER (WHERE p.diff > 0)::int AS differ, count(*) FILTER (WHERE p.common = 0)::int AS no_common,
            (array_agg(p.train_no || '(' || p.days_raw || ') ' || p.diff || '/' || p.common ORDER BY p.diff DESC, p.train_no)
              FILTER (WHERE p.diff > 0))[1:8] AS samples
       FROM pair p JOIN timetable_edition e ON e.id = p.edition_id
      GROUP BY 1, 2, 3 ORDER BY 1`,
    [ed.id],
  );
  md.push('## 8. 다른 판과 겹치는 열차(ST-24)', '');
  if (!ov.rows.length) md.push('DB 의 다른 판에 같은 (운영기관, 열차번호, 요일)의 운행이 없다.', '');
  else {
    md.push(
      '같은 운영기관·열차번호이고 운행일 비트가 겹치는(운행일 0 이면 특수일이 겹치는) 운행 쌍. 비교는 같은 역 그룹의 정차 시각(출발, 없으면 도착 — 초). "최신 우선" 선택은 공개 읽기 쪽 일(보고만).',
      '',
      '| 다른 판 | 시작일·기준일 | 쌍 | 이 판 열차 | 시각 다른 쌍 | 공통 정차 없음 | 예(열차(요일) 다른 정차/공통 정차) |',
      '|---|---|---:|---:|---:|---:|---|',
      ...ov.rows.map(
        (r) =>
          `| ${r.edition_id} | ${r.valid_from} · ${r.data_as_of ?? '-'} | ${r.pairs} | ${r.trips} | ${r.differ} | ${r.no_common} | ${esc((r.samples ?? []).join(', '))} |`,
      ),
      '',
    );
  }

  // 9) 해석 메모
  md.push('## 9. 자료 해석 메모', '');
  for (const [k, v] of Object.entries(x.parseMeta))
    md.push(
      `- ${k}: ${Array.isArray(v) ? (v.length > 12 ? `${v.slice(0, 12).join(' / ')} … (${v.length})` : v.join(' / ')) : JSON.stringify(v)}`,
    );
  for (const [k, v] of x.parseWarnings)
    md.push(`- ${k} ${v.length}건: ${v.slice(0, 8).map(esc).join(', ')}${v.length > 8 ? ' …' : ''}`);
  for (const n of diag.notes.slice(0, 20)) md.push(`- ${esc(n)}`);
  md.push(
    `- 쓰기: 같은 id 판 지움 ${x.write.deleted_editions}, 앞 판 valid_to 채움 ${x.write.closed_previous}, 운행 ${x.write.trips}, 정차 ${x.write.stops}`,
    '',
  );

  const summary = {
    edition: ed.id,
    trips: trips.length,
    stops: x.write.stops,
    merged_trips: diag.merged_trips,
    unassigned_trips: trips.filter((t) => !t.service_id).length,
    unresolved_names: diag.unresolved.size,
    unresolved_stops: unresolvedStops,
    ambiguous_names: diag.ambiguous.size,
    assign_fail_codes: diag.assign_fail.size,
    service_routes: routeRows,
    line_change_trips: pu.multi,
    coupling_candidates: cc.rows.length,
    old_compare_rows: withOld.length,
    key_collisions: diag.key_collisions.length,
    day_fail: [...diag.day_fail.values()].reduce((a, b) => a + b, 0),
    overlap_pairs: ov.rows.reduce((a, r) => a + r.pairs, 0),
    overlap_differ: ov.rows.reduce((a, r) => a + r.differ, 0),
  };
  return { markdown: md.join('\n'), summary };
}
