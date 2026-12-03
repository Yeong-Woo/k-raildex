/**
 * 마이그레이션 기준선 만들기·검증(품질 검토 S-7, 2026-12-03).
 *   tsx scripts/make-baseline.ts <out.sql>            지금 sql/*.sql 을 모두 적용한 DB 를 떠서 기준선 SQL 을 만든다
 *   tsx scripts/make-baseline.ts --verify <a.sql>     <a.sql> 만 적용한 DB 와 지금 sql/*.sql 을 적용한 DB 를 비교한다
 * PostGIS 컨테이너(Testcontainers)를 띄워 그 안에서 pg_dump 를 돌린다. 운영 DB 는 건드리지 않는다.
 * 기준선 = 스키마(pg_dump --schema-only) + 마이그레이션이 넣은 자료(--data-only, schema_migration 제외) + 구체화 뷰 채우기.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { listMigrations } from '../src/migrate';

const args = process.argv.slice(2);
const verify = args[0] === '--verify';
const file = verify ? args[1]! : args[0]!;

async function dump(c: StartedPostgreSqlContainer, db: string, flags: string[]): Promise<string> {
  const r = await c.exec(['pg_dump', '-U', c.getUsername(), '-d', db, '--no-owner', '--no-privileges', ...flags]);
  if (r.exitCode !== 0) throw new Error(r.stderr || r.output);
  // pg_dump 17 의 \restrict·\unrestrict(무작위 토큰)와 주석은 비교·실행에 필요 없다
  return r.stdout
    .split('\n')
    .filter((l) => !l.startsWith('\\') && !l.startsWith('--'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

async function withDb<T>(c: StartedPostgreSqlContainer, name: string, fn: (db: pg.Client) => Promise<T>): Promise<T> {
  const admin = new pg.Client({ connectionString: c.getConnectionUri() });
  admin.on('error', () => {});
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const u = new URL(c.getConnectionUri());
  u.pathname = `/${name}`;
  const db = new pg.Client({ connectionString: u.toString() });
  db.on('error', () => {}); // 컨테이너를 내릴 때 끊기는 연결
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

const DATA_FLAGS = ['--data-only', '--inserts', '--exclude-table=schema_migration', '--exclude-table=spatial_ref_sys'];

const c = await new PostgreSqlContainer('postgis/postgis:17-3.5').start();
try {
  // A: 지금의 마이그레이션 전부
  await withDb(c, 'kr_full', async (db) => {
    for (const m of listMigrations()) await db.query(m.sql);
  });
  const schemaA = await dump(c, 'kr_full', ['--schema-only']);
  const dataA = await dump(c, 'kr_full', DATA_FLAGS);
  if (!verify) {
    const mvs = [...schemaA.matchAll(/^CREATE MATERIALIZED VIEW ([\w.]+) AS/gm)].map((m) => m[1]!);
    const out = [
      '-- 0001: 기준선 — 2026-12-03 까지의 마이그레이션 0001~0092 를 적용한 스키마 한 벌(품질 검토 S-7).',
      '-- scripts/make-baseline.ts 가 만들었다(PostGIS 컨테이너에서 0001~0092 를 적용한 뒤 pg_dump). 손으로 고치지 않는다 — 새 변경은 0002~ 로.',
      '-- 옛 파일은 git 이력에 있다. 이미 0092 까지 적용된 DB 는 러너가 이 파일을 적용된 것으로 기록만 한다(src/migrate.ts).',
      '',
      // pg_dump 는 search_path 를 비우고 이름을 모두 스키마까지 적는다. 그런데 SQL 함수(fuzzy_from 등)의 본문은 다른 함수를
      // 스키마 없이 부르고, 생성 열·CHECK 에서 인라인되므로 빈 search_path 로는 표를 만들 수 없다 → public, osm 으로 둔다
      schemaA.replace(
        "SELECT pg_catalog.set_config('search_path', '', false);",
        "SELECT pg_catalog.set_config('search_path', 'public, osm', false);",
      ),
      '',
      '-- 마이그레이션이 넣은 자료. CHECK·생성 열이 부르는 함수(fuzzy_valid 등)가 이름을 스키마 없이 쓰므로 search_path 를 되돌려 놓고 넣는다',
      'RESET search_path;',
      dataA.replace(/^SELECT pg_catalog\.set_config\('search_path', '', false\);\n/m, ''),
      '',
      '-- 구체화 뷰 채우기(만든 순서 = 의존 순서)',
      ...mvs.map((v) => `REFRESH MATERIALIZED VIEW ${v};`),
      '',
      '-- pg_dump 가 비운 search_path 를 되돌린다(같은 연결에서 다음 마이그레이션·시드가 이어서 돈다)',
      'RESET search_path;',
      '',
    ].join('\n');
    writeFileSync(file, out);
    console.log(`기준선 ${file}: ${out.split('\n').length}줄, 구체화 뷰 ${mvs.length}개`);
  } else {
    // 뷰·식은 다시 읽어 들이면 표기가 달라진다(괄호 정리, UNION 갈래의 열 별칭) — 덤프 글자가 아니라 카탈로그로 견준다.
    // 뷰의 뜻이 같은지는 전체 시험(pnpm test — 기준선으로 만든 DB 에서 돈다)이 본다
    const CATALOG: Record<string, string> = {
      열: `SELECT table_schema, table_name, column_name,
                  -- 열을 지운 표는 번호에 빈 자리가 있다 — 순서만 견준다
                  row_number() OVER (PARTITION BY table_schema, table_name ORDER BY ordinal_position) AS pos, data_type, udt_name, is_nullable,
                  regexp_replace(coalesce(column_default, ''), '[()]', '', 'g') AS def,
                  regexp_replace(coalesce(generation_expression, ''), '[()]', '', 'g') AS gen
             FROM information_schema.columns WHERE table_schema IN ('public', 'osm', 'ingest') ORDER BY 1, 2, 4`,
      제약: `SELECT conrelid::regclass::text AS rel, conname, contype, condeferrable, condeferred,
                    regexp_replace(pg_get_constraintdef(oid), '[()]', '', 'g') AS def
               FROM pg_constraint WHERE connamespace::regnamespace::text IN ('public', 'osm', 'ingest') ORDER BY 1, 2`,
      색인: `SELECT schemaname, tablename, indexname, regexp_replace(indexdef, '[()]', '', 'g') AS def
               FROM pg_indexes WHERE schemaname IN ('public', 'osm', 'ingest') ORDER BY 1, 2, 3`,
      함수: `SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args, pg_get_function_result(p.oid) AS res,
                    p.provolatile, md5(p.prosrc) AS body, p.proconfig::text AS cfg
               FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname IN ('public', 'osm', 'ingest')
                AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') ORDER BY 1, 2, 3`,
      트리거: `SELECT tgrelid::regclass::text AS rel, tgname, tgfoid::regproc::text AS fn, tgtype, tgdeferrable, tginitdeferred
                 FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2`,
      '표·뷰': `SELECT n.nspname, c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname IN ('public', 'osm', 'ingest') AND c.relkind IN ('r', 'v', 'm', 'S') ORDER BY 1, 2`,
    };
    const u = (name: string) => {
      const x = new URL(c.getConnectionUri());
      x.pathname = `/${name}`;
      return x.toString();
    };
    const catalog = async (name: string) => {
      const db = new pg.Client({ connectionString: u(name) });
      db.on('error', () => {});
      await db.connect();
      const out: Record<string, string[]> = {};
      for (const [k, q] of Object.entries(CATALOG)) out[k] = (await db.query(q)).rows.map((r) => JSON.stringify(r));
      await db.end();
      return out;
    };
    await withDb(c, 'kr_base', async (db) => {
      await db.query(readFileSync(file, 'utf8'));
    });
    const [ca, cb] = [await catalog('kr_full'), await catalog('kr_base')];
    let ok = true;
    for (const k of Object.keys(CATALOG)) {
      const onlyA = ca[k]!.filter((x) => !cb[k]!.includes(x));
      const onlyB = cb[k]!.filter((x) => !ca[k]!.includes(x));
      console.log(`${k}: ${ca[k]!.length}개 — ${onlyA.length + onlyB.length ? '다름' : '같음'}`);
      for (const x of onlyA.slice(0, 3)) console.log('   전체에만:', x.slice(0, 300));
      for (const x of onlyB.slice(0, 3)) console.log('   기준선에만:', x.slice(0, 300));
      if (onlyA.length + onlyB.length) ok = false;
    }
    const dataB = await dump(c, 'kr_base', DATA_FLAGS);
    console.log(`마이그레이션이 넣은 자료: ${dataA === dataB ? '같음' : '다름'}`);
    if (dataA !== dataB) ok = false;
    // 구체화 뷰가 채워졌는지(REFRESH … CONCURRENTLY 가 돌 수 있어야 한다)
    await withDb(c, 'kr_base2', async (db) => {
      await db.query(readFileSync(file, 'utf8'));
      await db.query('SELECT refresh_derived(); SELECT refresh_trip_path();');
      const sp = await db.query<{ search_path: string }>('SHOW search_path');
      console.log('갱신 함수 실행: 됨 · search_path =', sp.rows[0]!.search_path);
    });
    if (!ok) process.exitCode = 1;
  }
} catch (e) {
  console.error('실패:', (e as Error).message);
  process.exitCode = 1;
} finally {
  await c.stop();
}
