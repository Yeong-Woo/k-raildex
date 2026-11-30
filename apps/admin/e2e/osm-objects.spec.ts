/**
 * [OSM 수집] → [OSM 객체](FR-ADM-068): 역·노선 목록 → 행 클릭 → 세부(태그·대응·구성 선로)와 지도.
 * 전역 준비는 OSM 이 없으므로 작은 OSM 객체·relation 을 E2E DB 의 osm 스키마에 직접 넣는다(자체 데이터는 건드리지 않음).
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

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

const CLEAR =
  'DELETE FROM osm.feature WHERE osm_id BETWEEN 880000 AND 880099; DELETE FROM osm.relation WHERE id = 880100; DELETE FROM osm.way WHERE id BETWEEN 880200 AND 880299';

test.beforeAll(async () => {
  await withDb(async (c) => {
    await c.query(CLEAR);
    // 픽스처 역 "가"(127.0, 37.5) 옆 "가역"(이름 자동 대응), 대응 없는 역 하나
    await c.query(`INSERT INTO osm.feature (osm_type, osm_id, kind, tags, geom) VALUES
      ('n', 880001, 'station', '{"railway":"station","name":"가역","name:en":"Ga","operator":"시험공사"}', ST_SetSRID(ST_MakePoint(127.0005, 37.5), 4326)),
      ('n', 880002, 'station', '{"railway":"station","name":"외딴역"}', ST_SetSRID(ST_MakePoint(128.5, 36.0), 4326))`);
    await c.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
      (880201, '{"railway":"rail","name":"객체시험선"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.0, 37.5), ST_MakePoint(127.05, 37.48)), 4326)),
      (880202, '{"railway":"construction","name":"객체시험선 연장"}', true, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.05, 37.48), ST_MakePoint(127.1, 37.46)), 4326))`);
    await c.query(
      `INSERT INTO osm.relation (id, tags) VALUES (880100, '{"type":"route","route":"train","name":"객체시험선","ref":"X9"}')`,
    );
    await c.query(
      `INSERT INTO osm.relation_member (relation_id, way_id, seq) VALUES (880100, 880201, 1), (880100, 880202, 2)`,
    );
    await c.query('SELECT refresh_derived()');
  });
});
test.afterAll(async () => {
  await withDb(async (c) => {
    await c.query(CLEAR);
    await c.query('SELECT refresh_derived()');
  });
});

async function waitSource(page: Page, src: string) {
  await page.waitForFunction((s) => {
    const m = (
      window as unknown as {
        __kraildexMap?: { getSource(id: string): unknown; isSourceLoaded(id: string): boolean; isMoving(): boolean };
      }
    ).__kraildexMap;
    return !!m && !!m.getSource(s) && m.isSourceLoaded(s) && !m.isMoving();
  }, src);
}

test('OSM 객체: 역 목록 → 세부·지도, 노선 → 구성 선로', async ({ page }) => {
  await page.goto('/osm');
  await page.getByTestId('osm-view-objects').click();
  await expect(page).toHaveURL(/view=objects/);

  // 역: 검색 → 대응 있음
  await page.getByTestId('osm-object-q').fill('가역');
  await page.getByTestId('osm-object-q').press('Enter');
  const row = page.getByTestId('osm-object-row').filter({ hasText: '가역' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('n880001');
  await row.click();
  const detail = page.getByTestId('osm-object-detail');
  await expect(detail).toContainText('시험공사');
  await expect(detail.getByTestId('osm-object-tags')).toContainText('railway');
  await expect(detail.getByRole('link', { name: /^가$/ })).toBeVisible();
  await waitSource(page, 'osm-object');
  await page.screenshot({ path: 'node_modules/.e2e-results/osm-objects-station.png' });

  // 대응 없음 필터
  await page.getByTestId('osm-object-q').fill('');
  await page.getByTestId('osm-object-q').press('Enter');
  await page.getByLabel('대응').selectOption('unmatched');
  await expect(page.getByTestId('osm-object-row').filter({ hasText: '외딴역' })).toHaveCount(1);
  await expect(page.getByTestId('osm-object-row').filter({ hasText: '가역' })).toHaveCount(0);

  // 노선: relation → 구성 선로 2(공사 중 하나)
  await page.getByTestId('osm-object-cat-line').click();
  const lrow = page.getByTestId('osm-object-row').filter({ hasText: '객체시험선' });
  await expect(lrow).toHaveCount(1);
  await lrow.click();
  await expect(page.getByTestId('osm-object-member')).toHaveCount(2);
  await expect(page.getByTestId('osm-object-member').nth(1)).toContainText('공사 중');
  await page.getByTestId('osm-object-member').nth(1).click();
  await page.waitForTimeout(800);
  await waitSource(page, 'osm-object');
  await page.screenshot({ path: 'node_modules/.e2e-results/osm-objects-line.png' });
});
