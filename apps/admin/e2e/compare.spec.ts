/**
 * [자료 대조](docs/design/data-compare-review.md): 외부 기준 자료(ext)와 도감 주소가 엇갈린 정거장 → 도감 유지·이 값으로.
 * 전역 준비에는 ext 자료가 없으므로 데이터셋 둘과 기록을 E2E DB 의 ext 스키마에 직접 넣는다(도감 쪽은 정거장 주소 한 칸만).
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, toast } from './fixtures';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const requireFromDb = createRequire(path.join(ROOT, 'packages/db/package.json'));
type PgClient = {
  connect(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
};
const pg = requireFromDb('pg') as { Client: new (o: { connectionString: string }) => PgClient };

async function withDb<T>(fn: (c: PgClient) => Promise<T>): Promise<T> {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error('E2E_DATABASE_URL 없음 — globalSetup 이 돌지 않았습니다');
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

const LS = 'ls-fx-one--fx-b';
const CLEAR = `DELETE FROM ext.compare_decision; DELETE FROM ext.match WHERE dataset_id LIKE 'e2e-%';
  DELETE FROM ext.station_record WHERE dataset_id LIKE 'e2e-%'; DELETE FROM ext.raw_record WHERE dataset_id LIKE 'e2e-%';
  DELETE FROM ext.load WHERE dataset_id LIKE 'e2e-%'; DELETE FROM ext.dataset WHERE id LIKE 'e2e-%'`;

test.beforeAll(async () => {
  await withDb(async (c) => {
    await c.query(CLEAR);
    const src = (await c.query(`SELECT id FROM source WHERE deleted_at IS NULL ORDER BY id LIMIT 1`)).rows[0]!
      .id as string;
    await c.query(`UPDATE line_station SET address_road = '서울특별시 대조구 원래로 1' WHERE id = $1`, [LS]);
    for (const [id, pr, addr] of [
      ['e2e-a', 10, '서울특별시 대조구 자료로 2'],
      ['e2e-b', 20, '서울특별시 대조구 자료로 3'],
    ] as const) {
      await c.query(
        `INSERT INTO ext.dataset (id, provider, kind, name_ko, source_id, priority, transform_version) VALUES ($1, 'kric', 'station', $2, $3, $4, 1)`,
        [id, `시험 자료 ${id}`, src, pr],
      );
      const load = (
        await c.query(
          `INSERT INTO ext.load (dataset_id, transform_version, params) VALUES ($1, 1, '{}') RETURNING id`,
          [id],
        )
      ).rows[0]!.id;
      await c.query(
        `INSERT INTO ext.raw_record (dataset_id, record_key, payload, sha256, first_load_id, last_load_id, changed_load_id)
         VALUES ($1, 'k1', '{}', 'x', $2, $2, $2)`,
        [id, load],
      );
      await c.query(
        `INSERT INTO ext.station_record (dataset_id, record_key, name_ko, address_road) VALUES ($1, 'k1', '나', $2)`,
        [id, addr],
      );
      await c.query(
        `INSERT INTO ext.match (dataset_id, record_key, entity_type, entity_id, method) VALUES ($1, 'k1', 'line_station', $2, 'code')`,
        [id, LS],
      );
    }
  });
});
test.afterAll(async () => withDb((c) => c.query(CLEAR)));

test('자료 대조: 탭 건수 → 도감 유지(목록에서 빠짐) → 자료 값이 바뀌면 다시 → 이 값으로(변경 묶음)', async ({
  page,
}) => {
  await page.goto('/compare');
  await expect(page.getByRole('tab', { name: /주소 1/ })).toHaveAttribute('aria-selected', 'true');
  const row = page.getByTestId('compare-row').filter({ hasText: LS });
  await expect(row).toContainText('도로명 주소');
  await expect(row).toContainText('서울특별시 대조구 원래로 1');
  await expect(row).toContainText('시험 자료 e2e-a');

  await row.getByRole('button', { name: '도감 유지' }).click();
  await expect(toast(page, '도감 값 유지 1칸')).toBeVisible();
  await expect(page.getByTestId('compare-row').filter({ hasText: LS })).toHaveCount(0);

  await withDb((c) =>
    c.query(`UPDATE ext.station_record SET address_road = '서울특별시 대조구 자료로 9' WHERE dataset_id = 'e2e-b'`),
  );
  await page.reload();
  const again = page.getByTestId('compare-row').filter({ hasText: LS });
  await expect(again).toContainText('서울특별시 대조구 자료로 9');

  await again.locator('li').filter({ hasText: '자료로 2' }).getByRole('button', { name: '이 값으로' }).click();
  await expect(toast(page, /반영함 — 변경 묶음/)).toBeVisible();
  await expect(page.getByTestId('compare-row').filter({ hasText: LS })).toContainText('서울특별시 대조구 자료로 2');
});
