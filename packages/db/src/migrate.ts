/**
 * SQL 마이그레이션 러너. packages/db/sql/*.sql 을 이름 순으로 각각 한 트랜잭션에서 적용한다.
 * 적용 기록은 schema_migration(name, sha256). 이미 적용된 파일의 내용이 바뀌면 오류(새 파일로 고칠 것).
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { Client, Pool, PoolClient } from 'pg';

/** 기준선 파일과, 그 기준선이 담은 마지막 옛 마이그레이션 */
const BASELINE = '0001_baseline.sql';
const LAST_LEGACY = '0092_sources_optional.sql';

export const SQL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'sql');

export interface MigrationFile {
  name: string;
  sql: string;
  sha256: string;
}

export function listMigrations(dir = SQL_DIR): MigrationFile[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
    .map((name) => {
      const sql = readFileSync(join(dir, name), 'utf8');
      return { name, sql, sha256: createHash('sha256').update(sql).digest('hex') };
    });
}

type Queryable = Pick<Client | PoolClient, 'query'>;

export async function migrate(db: Queryable | Pool, opts: { log?: (msg: string) => void } = {}): Promise<string[]> {
  const log = opts.log ?? (() => {});
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migration (
    name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  const { rows } = await db.query<{ name: string; sha256: string }>('SELECT name, sha256 FROM schema_migration');
  const applied = new Map(rows.map((r) => [r.name, r.sha256]));
  // 기준선(2026-12-03): 옛 0001~0092 를 스키마 한 벌(0001_baseline.sql)로 합쳤다. 옛 파일로 0092 까지 적용한 DB 는
  // 이미 그 스키마이므로 기준선을 다시 돌리지 않고 적용된 것으로 기록만 한다. 0092 전에서 멈춘 DB 는 옛 파일(git 이력)로 먼저 올린다.
  const baseline = listMigrations().find((m) => m.name === BASELINE);
  if (baseline && !applied.has(BASELINE) && applied.size > 0) {
    if (!applied.has(LAST_LEGACY))
      throw new Error(
        `이 DB 는 옛 마이그레이션이 ${LAST_LEGACY} 까지 적용되지 않았음 — 기준선을 쓰려면 옛 파일(git 이력)로 0092 까지 먼저 적용할 것`,
      );
    await db.query('INSERT INTO schema_migration (name, sha256) VALUES ($1, $2)', [BASELINE, baseline.sha256]);
    applied.set(BASELINE, baseline.sha256);
    log(`기준선 ${BASELINE} 을 적용된 것으로 기록(옛 마이그레이션 ${applied.size - 1}개가 적용된 DB)`);
  }
  const done: string[] = [];
  for (const m of listMigrations()) {
    const prev = applied.get(m.name);
    if (prev) {
      if (prev !== m.sha256) throw new Error(`이미 적용된 마이그레이션 ${m.name} 의 내용이 바뀜 — 새 파일로 고칠 것`);
      continue;
    }
    log(`apply ${m.name}`);
    await db.query('BEGIN');
    try {
      await db.query(m.sql);
      await db.query('INSERT INTO schema_migration (name, sha256) VALUES ($1, $2)', [m.name, m.sha256]);
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw new Error(`${m.name}: ${(e as Error).message}`, { cause: e });
    }
    done.push(m.name);
  }
  // 새로 적용한 것이 있으면 계획 통계를 다시 낸다(표·구체화 뷰 — 품질 검토 F-3)
  if (done.length > 0) await db.query('ANALYZE');
  return done;
}
