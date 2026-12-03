/**
 * ext-load — 외부 기준 자료 적재(docs/design/external-reference-data.md 2·4·7·8절, 결정 EXT-1~7).
 * 입력: tools/api-snapshot 이 받은 폴더(`--from-raw docs/raw-open-api/results/<날짜>` — `<제공처>/<API id>.json`).
 * 1) 데이터셋마다 원본 층(ext.raw_record) 갱신 — 해시로 새로·바뀜·빠짐을 센다(최신 한 벌, EXT-3)
 * 2) 정규화 층(ext.station_record·distance_record·transfer_record·code_record)을 데이터셋마다 다시 만든다
 * 3) 대응(ext.match)을 다시 계산한다 — 코드 → 레일포털을 거쳐 → 이름. 수동 대응은 남긴다. 못 한 것은 ext.match_issue
 * 기계적 데이터 쓰기 경로(Q98 A): SQL 한 트랜잭션, 실행 기록 ingest.run. 도감 사실은 바꾸지 않는다.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Queryable } from '@k-raildex/domain';
import { withRun, type ImportResult, type RunTrigger } from '../core/run';
import { DATASETS, type DatasetDef, type Keyed, type Row } from './datasets';
import { sha256, stableJson } from './normalize';

export const EXT_TASK = 'ext-load';

export interface ExtLoadOptions {
  /** 받은 파일 폴더. 없으면 fromDb 여야 한다 */
  fromRaw?: string;
  /** 파일 대신 원본 층(ext.raw_record)의 최신 한 벌을 다시 변환한다(변환 규칙·대응 규칙을 고친 뒤 — 0004) */
  fromDb?: boolean;
  /** 이 데이터셋만(쉼표 목록 — 대응은 늘 전체를 다시 계산) */
  only?: string[];
  dryRun?: boolean;
  trigger?: RunTrigger;
  log?: (m: string) => void;
}

interface SnapshotFile {
  endpoint_id?: string;
  name_ko?: string;
  provider?: string;
  fetched_at?: string;
  source_id?: string | null;
  calls?: unknown;
  calls_total?: number;
  rows: Row[];
}

const CHUNK = 4000;

function filesIn(dir: string): { id: string; path: string }[] {
  if (!existsSync(dir)) throw new Error(`ext-load: 폴더가 없음 ${dir}`);
  const out: { id: string; path: string }[] = [];
  for (const p of readdirSync(dir)) {
    const sub = join(dir, p);
    if (!statSync(sub).isDirectory()) continue;
    for (const f of readdirSync(sub))
      if (f.endsWith('.json')) out.push({ id: basename(f, '.json'), path: join(sub, f) });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** 키 붙이기 — 같은 키가 둘이면 #2, #3 */
function keyed(def: DatasetDef, rows: Row[]): { rows: Keyed[]; dup: number } {
  const seen = new Map<string, number>();
  let dup = 0;
  const out: Keyed[] = [];
  for (const row of rows) {
    const base = def.key(row) || '(키 없음)';
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    if (n > 1) dup++;
    out.push({ key: n > 1 ? `${base}#${n}` : base, row });
  }
  return { rows: out, dup };
}

/** 원본 층에 담는 값 — 수집 도구가 붙인 `_` 칸은 뺀다. 데이터셋이 keepParams 로 고른 요청 인자만 `_params` 로 둔다
 *  (TAGO 도시 코드처럼 뜻이 있는 것 — 쪽 번호 같은 것은 빼야 해시가 흔들리지 않는다, 0004) */
function payloadOf(def: DatasetDef, r: Row): Row {
  const out: Row = Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_')));
  const p = r['_params'] as Row | undefined;
  if (def.keepParams?.length && p)
    out['_params'] = Object.fromEntries(def.keepParams.filter((k) => k in p).map((k) => [k, p[k]]));
  return out;
}

async function insertJson(db: Queryable, sql: string, items: unknown[], extra: unknown[] = []) {
  for (let i = 0; i < items.length; i += CHUNK)
    await db.query(sql, [JSON.stringify(items.slice(i, i + CHUNK)), ...extra]);
}

async function loadDataset(
  db: Queryable,
  id: string,
  def: DatasetDef,
  file: SnapshotFile,
  runId: number | null,
): Promise<Record<string, number>> {
  const src = file.source_id
    ? ((
        await db.query<{ id: string }>(`SELECT id FROM public.source WHERE id = $1 AND deleted_at IS NULL`, [
          file.source_id,
        ])
      ).rows[0]?.id ?? null)
    : null;
  await db.query(
    `INSERT INTO ext.dataset (id, provider, kind, name_ko, source_id, priority, transform_version)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (id) DO UPDATE SET provider = EXCLUDED.provider, kind = EXCLUDED.kind, name_ko = EXCLUDED.name_ko,
       source_id = coalesce(ext.dataset.source_id, EXCLUDED.source_id), priority = EXCLUDED.priority,
       transform_version = EXCLUDED.transform_version`,
    [id, def.provider, def.kind, file.name_ko ?? id, src, def.priority, def.version],
  );
  const prevLoad = (
    await db.query<{ id: string }>(`SELECT max(id)::text AS id FROM ext.load WHERE dataset_id = $1`, [id])
  ).rows[0]?.id;
  const load = Number(
    (
      await db.query<{ id: string }>(
        `INSERT INTO ext.load (dataset_id, run_id, fetched_at, transform_version, params)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [
          id,
          runId,
          file.fetched_at ?? null,
          def.version,
          JSON.stringify({ calls: file.calls_total ?? (Array.isArray(file.calls) ? file.calls.length : null) }),
        ],
      )
    ).rows[0]!.id,
  );
  const { rows, dup } = keyed(def, file.rows ?? []);

  // 1) 원본 층
  await db.query(
    `CREATE TEMP TABLE IF NOT EXISTS ext_new (record_key text PRIMARY KEY, payload jsonb, sha256 text, ord int) ON COMMIT DROP`,
  );
  await db.query(`TRUNCATE ext_new`);
  await insertJson(
    db,
    `INSERT INTO ext_new SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(record_key text, payload jsonb, sha256 text, ord int)`,
    rows.map(({ key, row }, ord) => {
      const p = payloadOf(def, row);
      return { record_key: key, payload: p, sha256: sha256(stableJson(p)), ord };
    }),
  );
  const c = (
    await db.query<{ added: number; changed: number; removed: number }>(
      `SELECT (SELECT count(*) FROM ext_new n WHERE NOT EXISTS (SELECT 1 FROM ext.raw_record r WHERE r.dataset_id = $1 AND r.record_key = n.record_key))::int AS added,
              (SELECT count(*) FROM ext_new n JOIN ext.raw_record r ON r.dataset_id = $1 AND r.record_key = n.record_key WHERE r.sha256 <> n.sha256)::int AS changed,
              (SELECT count(*) FROM ext.raw_record r WHERE r.dataset_id = $1 AND r.last_load_id = $2::bigint
                 AND NOT EXISTS (SELECT 1 FROM ext_new n WHERE n.record_key = r.record_key))::int AS removed`,
      [id, prevLoad ?? 0],
    )
  ).rows[0]!;
  await db.query(
    `INSERT INTO ext.raw_record (dataset_id, record_key, payload, sha256, first_load_id, last_load_id, changed_load_id, ord)
     SELECT $1, n.record_key, n.payload, n.sha256, $2, $2, $2, n.ord FROM ext_new n
     ON CONFLICT (dataset_id, record_key) DO UPDATE SET
       changed_load_id = CASE WHEN ext.raw_record.sha256 <> EXCLUDED.sha256 THEN EXCLUDED.last_load_id ELSE ext.raw_record.changed_load_id END,
       payload = EXCLUDED.payload, sha256 = EXCLUDED.sha256, last_load_id = EXCLUDED.last_load_id, ord = EXCLUDED.ord`,
    [id, load],
  );

  // 2) 정규화 층 — 지금 자료에 있는 기록만
  let normalized = 0;
  if (def.kind === 'station') {
    await db.query(`DELETE FROM ext.station_record WHERE dataset_id = $1`, [id]);
    const items = rows.flatMap(({ key, row }) => {
      const o = def.station(row);
      return o ? [{ record_key: key, ...o, lat: o.geom?.lat ?? null, lng: o.geom?.lng ?? null, geom: undefined }] : [];
    });
    normalized = items.length;
    await insertJson(
      db,
      `INSERT INTO ext.station_record (dataset_id, record_key, opr_code, opr_name, line_code, line_name, station_code, kric_key, stn_no,
         route_code, seq, name_ko, name_sub, name_en, name_rom, name_ja, name_zh_hans, name_zh_hant, address_road, address_jibun, geom, region)
       SELECT $2, x.record_key, x.opr_code, x.opr_name, x.line_code, x.line_name, x.station_code, x.kric_key, x.stn_no,
              x.route_code, x.seq, x.name_ko, x.name_sub, x.name_en, x.name_rom, x.name_ja, x.name_zh_hans, x.name_zh_hant,
              x.address_road, x.address_jibun,
              CASE WHEN x.lat IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint(x.lng, x.lat), 4326)::geography END, x.region
         FROM jsonb_to_recordset($1::jsonb) AS x(record_key text, opr_code text, opr_name text, line_code text, line_name text,
              station_code text, kric_key text, stn_no text, route_code text, seq int, name_ko text, name_sub text, name_en text,
              name_rom text, name_ja text, name_zh_hans text, name_zh_hant text, address_road text, address_jibun text,
              lat float8, lng float8, region text)`,
      items,
      [id],
    );
    if (def.events) {
      const ev = rows.flatMap(({ key, row }) => def.events!(row).map((e) => ({ record_key: key, ...e })));
      await db.query(`DELETE FROM ext.station_event WHERE dataset_id = $1`, [id]);
      await insertJson(
        db,
        `INSERT INTO ext.station_event (dataset_id, record_key, seq, event_date, event_raw, kind)
         SELECT $2, x.record_key, x.seq, x.event_date, x.event_raw, x.kind
           FROM jsonb_to_recordset($1::jsonb) AS x(record_key text, seq int, event_date date, event_raw text, kind text)`,
        ev,
        [id],
      );
    }
  } else if (def.kind === 'distance') {
    await db.query(`DELETE FROM ext.distance_record WHERE dataset_id = $1`, [id]);
    const items = def.distance(rows).map(({ key, out }) => ({ record_key: key, ...out }));
    normalized = items.length;
    await insertJson(
      db,
      `INSERT INTO ext.distance_record (dataset_id, record_key, opr_name, line_name, from_name, to_name, km, basis, ord)
       SELECT $2, x.record_key, x.opr_name, x.line_name, x.from_name, x.to_name, x.km, x.basis, x.ord
         FROM jsonb_to_recordset($1::jsonb) AS x(record_key text, opr_name text, line_name text, from_name text, to_name text,
              km numeric, basis text, ord int)
       ON CONFLICT DO NOTHING`,
      items,
      [id],
    );
  } else if (def.kind === 'transfer') {
    await db.query(`DELETE FROM ext.transfer_record WHERE dataset_id = $1`, [id]);
    const items = rows.flatMap(({ key, row }) => {
      const o = def.transfer(row);
      return o ? [{ record_key: key, ...o }] : [];
    });
    normalized = items.length;
    await insertJson(
      db,
      `INSERT INTO ext.transfer_record (dataset_id, record_key, kric_key, to_line_code, to_line_text, board_position, distance_m)
       SELECT $2, x.record_key, x.kric_key, x.to_line_code, x.to_line_text, x.board_position, x.distance_m
         FROM jsonb_to_recordset($1::jsonb) AS x(record_key text, kric_key text, to_line_code text, to_line_text text,
              board_position text, distance_m numeric)`,
      items,
      [id],
    );
  } else if (def.kind === 'code') {
    await db.query(`DELETE FROM ext.code_record WHERE dataset_id = $1`, [id]);
    const items = rows.flatMap(({ key, row }) => {
      const o = def.code(row);
      return o ? [{ record_key: key, ...o }] : [];
    });
    normalized = items.length;
    await insertJson(
      db,
      `INSERT INTO ext.code_record (dataset_id, record_key, code_type, code, value)
       SELECT $2, x.record_key, x.code_type, x.code, x.value FROM jsonb_to_recordset($1::jsonb) AS x(record_key text, code_type text, code text, value text)`,
      items,
      [id],
    );
  }
  await db.query(`UPDATE ext.load SET row_count = $2, added = $3, changed = $4, removed = $5 WHERE id = $1`, [
    load,
    rows.length,
    c.added,
    c.changed,
    c.removed,
  ]);
  return { rows: rows.length, normalized, added: c.added, changed: c.changed, removed: c.removed, duplicate_keys: dup };
}

/** 대응 다시 계산(7절). 수동 대응은 남기고, 나머지를 지운 뒤 규칙 순서대로 */
export async function matchAll(db: Queryable): Promise<Record<string, Record<string, number>>> {
  const ids = (rule: string) =>
    Object.entries(DATASETS)
      .filter(([, d]) => d.kind === 'station' && d.match === rule)
      .map(([id]) => id);
  await db.query(`DELETE FROM ext.match WHERE method <> 'manual'`);
  await db.query(`DELETE FROM ext.match_issue`);
  // TAGO id = MTR + 운영기관 + 선 + 역 → 레일포털 코드
  await db.query(
    `UPDATE ext.station_record t SET kric_key = k.kric_key, opr_code = k.opr_code, line_code = k.line_code
       FROM ext.station_record k
      WHERE t.dataset_id = 'tago-subway-station-list' AND k.dataset_id = 'kric-station-info'
        AND t.station_code = 'MTR' || k.opr_code || k.line_code || k.station_code`,
  );
  const issue = (sql: string, params: unknown[]) =>
    db.query(
      `INSERT INTO ext.match_issue (dataset_id, record_key, reason, candidates) ${sql}
       ON CONFLICT (dataset_id, record_key) DO NOTHING`,
      params,
    );
  // 1. 코드: 우리 정거장의 TAGO id
  await db.query(
    `INSERT INTO ext.match (dataset_id, record_key, entity_type, entity_id, method)
     SELECT r.dataset_id, r.record_key, 'line_station', min(x.entity_id), 'code'
       FROM ext.station_record r
       JOIN public.external_ref x ON x.system = 'tago_subway' AND x.code = 'MTR' || replace(r.kric_key, '|', '')
       JOIN public.line_station ls ON ls.id = x.entity_id AND ls.deleted_at IS NULL
      WHERE r.dataset_id = ANY ($1) AND r.kric_key IS NOT NULL
      GROUP BY 1, 2
     ON CONFLICT (dataset_id, record_key) DO NOTHING`,
    [ids('code')],
  );
  await issue(
    `SELECT r.dataset_id, r.record_key, CASE WHEN r.kric_key IS NULL THEN 'no_code' ELSE 'no_candidate' END, NULL
       FROM ext.station_record r
      WHERE r.dataset_id = ANY ($1) AND NOT EXISTS (SELECT 1 FROM ext.match m WHERE m.dataset_id = r.dataset_id AND m.record_key = r.record_key)`,
    [ids('code')],
  );
  // 2. 레일포털을 거쳐: 선명 대응표(한 선명이 레일포털 선 여럿일 수 있다 — 0004) → 그 선들의 같은 이름 역.
  //    같은 이름 역이 여럿이면 역번호(자료의 역번호 = 레일포털 역 코드)가 같은 것 하나로 좁힌다
  await db.query(
    `CREATE TEMP TABLE IF NOT EXISTS ext_cand (dataset_id text, record_key text, reason text, cands text[]) ON COMMIT DROP`,
  );
  await db.query(`TRUNCATE ext_cand`);
  await db.query(
    `INSERT INTO ext_cand
     SELECT x.dataset_id, x.record_key, x.reason,
            CASE WHEN cardinality(x.cands) > 1 AND cardinality(x.by_no) = 1 THEN x.by_no ELSE x.cands END
       FROM (SELECT r.dataset_id, r.record_key, CASE WHEN bool_and(a.kric_opr_code IS NULL) THEN 'no_alias' END AS reason,
                    array_agg(DISTINCT k.record_key) FILTER (WHERE k.record_key IS NOT NULL) AS cands,
                    array_agg(DISTINCT k.record_key) FILTER (WHERE k.record_key IS NOT NULL AND k.station_code = r.stn_no) AS by_no
               FROM ext.station_record r
               LEFT JOIN ext.line_alias a ON a.dataset_id = r.dataset_id AND a.opr_name = coalesce(r.opr_name, '') AND a.line_name = r.line_name
               LEFT JOIN ext.station_record k ON k.dataset_id = 'kric-station-info' AND k.opr_code = a.kric_opr_code
                                            AND k.line_code = a.kric_line_code AND k.name_key = r.name_key
              WHERE r.dataset_id = ANY ($1) AND r.line_name IS NOT NULL
              GROUP BY 1, 2) x`,
    [ids('kric_alias')],
  );
  await db.query(
    `INSERT INTO ext.match (dataset_id, record_key, entity_type, entity_id, method)
     SELECT c.dataset_id, c.record_key, m.entity_type, m.entity_id, 'kric'
       FROM ext_cand c JOIN ext.match m ON m.dataset_id = 'kric-station-info' AND m.record_key = c.cands[1]
      WHERE c.reason IS NULL AND cardinality(c.cands) = 1
     ON CONFLICT (dataset_id, record_key) DO NOTHING`,
  );
  await issue(
    `SELECT c.dataset_id, c.record_key,
            coalesce(c.reason, CASE WHEN c.cands IS NULL THEN 'no_candidate' WHEN cardinality(c.cands) > 1 THEN 'ambiguous' ELSE 'not_matched_upstream' END),
            c.cands
       FROM ext_cand c
      WHERE NOT EXISTS (SELECT 1 FROM ext.match m WHERE m.dataset_id = c.dataset_id AND m.record_key = c.record_key)`,
    [],
  );
  // 3. 이름: 이름이 같은 역 그룹 하나(선명이 없는 기록 포함). 여럿이면 자료의 운영기관(ext.operator_alias — 그 운영기관의
  //    철도 노선·정거장이 있는 역 그룹)과 지역(TAGO 도시 코드 → 이름, ref_region 이름 또는 ext.region_alias)으로 좁힌다(0004)
  await db.query(`TRUNCATE ext_cand`);
  await db.query(
    `INSERT INTO ext_cand
     WITH r AS (
       SELECT r.*,
              CASE WHEN r.dataset_id = 'tago-train-city-stations'
                   THEN (SELECT c.value FROM ext.code_record c WHERE c.dataset_id = 'tago-train-city-codes' AND c.code = r.region)
                   ELSE r.region END AS region_text
         FROM ext.station_record r
        WHERE (r.dataset_id = ANY ($1) OR (r.dataset_id = ANY ($2) AND r.line_name IS NULL))
          AND NOT EXISTS (SELECT 1 FROM ext.match m WHERE m.dataset_id = r.dataset_id AND m.record_key = r.record_key)
     ), c AS (
       SELECT r.dataset_id, r.record_key, s.id,
              (r.opr_name IS NULL OR NOT EXISTS (SELECT 1 FROM ext.operator_alias oa WHERE oa.opr_name = r.opr_name)
               OR EXISTS (SELECT 1 FROM public.line_station ls
                            JOIN ext.operator_alias oa ON oa.opr_name = r.opr_name
                            LEFT JOIN public.line_operator lo ON lo.line_id = ls.line_id AND lo.operator_id = oa.operator_id
                           WHERE ls.station_id = s.id AND ls.deleted_at IS NULL
                             AND (ls.operator_id = oa.operator_id OR lo.operator_id IS NOT NULL))) AS op_ok,
              (r.region_text IS NULL
               OR NOT EXISTS (SELECT 1 FROM public.ref_region g WHERE g.name_ko = r.region_text
                              UNION ALL SELECT 1 FROM ext.region_alias ra WHERE ra.region_text = r.region_text)
               OR s.region_code IN (SELECT g.code FROM public.ref_region g WHERE g.name_ko = r.region_text
                                    UNION ALL SELECT ra.region_code FROM ext.region_alias ra WHERE ra.region_text = r.region_text)) AS region_ok
         FROM r
         LEFT JOIN public.station s ON s.deleted_at IS NULL AND ext.name_key(s.name_ko) = r.name_key
     )
     SELECT dataset_id, record_key, NULL,
            CASE WHEN count(id) > 1 AND count(id) FILTER (WHERE op_ok AND region_ok) = 1
                 THEN array_agg(id) FILTER (WHERE op_ok AND region_ok)
                 ELSE array_agg(DISTINCT id) FILTER (WHERE id IS NOT NULL) END
       FROM c GROUP BY 1, 2`,
    [ids('name'), ids('kric_alias')],
  );
  await db.query(
    `INSERT INTO ext.match (dataset_id, record_key, entity_type, entity_id, method)
     SELECT c.dataset_id, c.record_key, 'station', c.cands[1], 'name' FROM ext_cand c WHERE cardinality(c.cands) = 1
     ON CONFLICT (dataset_id, record_key) DO NOTHING`,
  );
  await db.query(
    `DELETE FROM ext.match_issue i USING ext_cand c WHERE i.dataset_id = c.dataset_id AND i.record_key = c.record_key`,
  );
  await issue(
    `SELECT c.dataset_id, c.record_key, CASE WHEN c.cands IS NULL THEN 'no_candidate' ELSE 'ambiguous' END, c.cands
       FROM ext_cand c WHERE NOT EXISTS (SELECT 1 FROM ext.match m WHERE m.dataset_id = c.dataset_id AND m.record_key = c.record_key)`,
    [],
  );
  // 요약
  const out: Record<string, Record<string, number>> = {};
  const { rows } = await db.query<{ dataset_id: string; k: string; n: number }>(
    `SELECT dataset_id, 'match_' || method AS k, count(*)::int AS n FROM ext.match GROUP BY 1, 2
     UNION ALL SELECT dataset_id, 'issue_' || reason, count(*)::int FROM ext.match_issue GROUP BY 1, 2`,
  );
  for (const r of rows) (out[r.dataset_id] ??= {})[r.k] = r.n;
  return out;
}

/** 원본 층의 최신 한 벌을 파일 모양으로 — 자료 안 순서(ord, 없으면 키 순) */
async function snapshotFromDb(db: Queryable, id: string): Promise<SnapshotFile | null> {
  const last = (
    await db.query<{ id: string; fetched_at: string | null; name_ko: string | null; source_id: string | null }>(
      `SELECT l.id::text, l.fetched_at::text, d.name_ko, d.source_id
         FROM ext.load l JOIN ext.dataset d ON d.id = l.dataset_id
        WHERE l.dataset_id = $1 ORDER BY l.id DESC LIMIT 1`,
      [id],
    )
  ).rows[0];
  if (!last) return null;
  const raw = (
    await db.query<{ payload: Row; ord: number | null }>(
      `SELECT payload, ord FROM ext.raw_record
        WHERE dataset_id = $1 AND last_load_id = (SELECT max(last_load_id) FROM ext.raw_record WHERE dataset_id = $1)
        ORDER BY ord NULLS LAST, record_key`,
      [id],
    )
  ).rows;
  // 순서가 뜻이 있는 자료(역간거리)는 자료 안 순서가 없으면 다시 변환하지 않는다(0004 전에 적재한 것 — 파일로 다시 적재)
  if (DATASETS[id]?.kind === 'distance' && raw.some((r) => r.ord === null))
    throw new Error(`ext-load --from-db: ${id} 는 원본 층에 자료 안 순서(ord)가 없다 — 받은 파일로 다시 적재할 것`);
  const rows = raw.map((r) => r.payload);
  return {
    name_ko: last.name_ko ?? undefined,
    fetched_at: last.fetched_at ?? undefined,
    source_id: last.source_id,
    rows,
  };
}

export async function runExtLoad(db: Queryable, o: ExtLoadOptions): Promise<ImportResult> {
  if (!o.fromRaw && !o.fromDb) throw new Error('ext-load: --from-raw <폴더> 또는 --from-db 가 필요함');
  const files = o.fromRaw
    ? filesIn(o.fromRaw)
    : Object.keys(DATASETS)
        .sort()
        .map((id) => ({ id, path: '' }));
  return withRun(
    db,
    EXT_TASK,
    {
      trigger: o.trigger,
      params: { fromRaw: o.fromRaw ?? null, fromDb: !!o.fromDb, only: o.only ?? null },
      dryRun: o.dryRun,
    },
    async (run) => {
      const say = (m: string) => {
        run.log.push(m);
        o.log?.(m);
      };
      const stats: Record<string, unknown> = {};
      const skipped: string[] = [];
      await db.query('BEGIN');
      try {
        say(`# ext-load ${o.fromRaw ?? '(원본 층에서 다시 변환)'}`);
        say('');
        say('| 데이터셋 | 종류 | 행 | 정규화 | 새로 | 바뀜 | 빠짐 | 키 겹침 |');
        say('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
        for (const f of files) {
          const def = DATASETS[f.id];
          if (!def || (o.only && !o.only.includes(f.id))) {
            if (!def) skipped.push(f.id);
            continue;
          }
          const file = f.path
            ? (JSON.parse(readFileSync(f.path, 'utf8')) as SnapshotFile)
            : await snapshotFromDb(db, f.id);
          if (!file) continue;
          const r = await loadDataset(db, f.id, def, file, run.id || null);
          stats[f.id] = r;
          say(
            `| \`${f.id}\` | ${def.kind} | ${r.rows} | ${r.normalized} | ${r.added} | ${r.changed} | ${r.removed} | ${r.duplicate_keys} |`,
          );
        }
        const match = await matchAll(db);
        stats.match = match;
        stats.skipped = skipped;
        say('');
        say('## 대응');
        say('');
        for (const [id, m] of Object.entries(match).sort())
          say(
            `- \`${id}\`: ${Object.entries(m)
              .map(([k, n]) => `${k} ${n}`)
              .join(' · ')}`,
          );
        if (skipped.length) say(`\n받지 않은 파일(정의 없음 — 시간표 등): ${skipped.join(', ')}`);
        await db.query(o.dryRun ? 'ROLLBACK' : 'COMMIT');
      } catch (e) {
        await db.query('ROLLBACK').catch(() => {});
        throw e;
      }
      return { stats };
    },
  );
}
