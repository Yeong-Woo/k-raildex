/**
 * LG.4 이관 CLI(docs/11-implementation-plan.md 8-2절).
 *   tsx src/cli-lg-migrate.ts [--overrides <json>] [--report <md>] [--apply]
 * 기본은 미리 보기 — 같은 변경 묶음을 적용한 상태에서 리포트를 만들고 되돌린다(DB 는 그대로).
 * --apply 일 때만 커밋한다. 쓰기는 도메인 적용기 변경 묶음 하나(되돌리기 가능).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { lgReportMarkdown, runLgMigration, type LgOverrides } from './lg-migrate';
import { ensureServiceUser } from './users';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL 이 필요합니다');
  process.exit(1);
}
const overridesPath = opt('--overrides');
const overrides = overridesPath ? (JSON.parse(readFileSync(overridesPath, 'utf8')) as LgOverrides) : {};
const apply = args.includes('--apply');
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  // 이관 작성자 = 기존 이관 서비스 사용자(없으면 만든다)
  const author = await ensureServiceUser(client, 'system', 'legacy-migration');
  const { plan, result } = await runLgMigration(client, author, { overrides, apply });
  const md = lgReportMarkdown(plan);
  const reportPath = opt('--report');
  if (reportPath) writeFileSync(reportPath, md);
  else console.log(md);
  console.log(
    apply ? `적용함: ${result?.changeset_id ?? '변경 없음'}` : `미리 보기(되돌림): 변경 ${plan.ops.length}건`,
  );
} finally {
  await client.end();
}
