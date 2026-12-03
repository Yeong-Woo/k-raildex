/**
 * [OSM 수집] → [OSM 객체](FR-ADM-068): 역·철도 노선 목록 → 행 클릭 → 세부(태그·대응·구성 선로)와 지도.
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
      ('n', 880003, 'station', '{"railway":"station","name":"엉뚱이름역"}', ST_SetSRID(ST_MakePoint(127.0502, 37.4801), 4326)),
      ('n', 880002, 'station', '{"railway":"station","name":"외딴역"}', ST_SetSRID(ST_MakePoint(128.5, 36.0), 4326))`);
    await c.query(`INSERT INTO osm.way (id, tags, is_construction, geom) VALUES
      (880201, '{"railway":"rail","name":"객체시험선"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.0, 37.5), ST_MakePoint(127.05, 37.48)), 4326)),
      (880202, '{"railway":"construction","name":"객체시험선 연장"}', true, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.05, 37.48), ST_MakePoint(127.1, 37.46)), 4326)),
      (880203, '{"railway":"proposed","proposed:railway":"subway","name":"객체계획선"}', false, ST_SetSRID(ST_MakeLine(ST_MakePoint(127.0, 37.55), ST_MakePoint(127.05, 37.56)), 4326))`);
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
  // 줄 가운데에는 대응한 정거장 링크가 있다(0072 — 가 = 정거장 둘) — ref 칸을 눌러 고른다
  await row.getByText('n880001').click();
  const detail = page.getByTestId('osm-object-detail');
  await expect(detail).toContainText('시험공사');
  await expect(detail.getByTestId('osm-object-tags')).toContainText('railway');
  await expect(detail.getByTestId('osm-object-links').getByRole('link', { name: '가역 · 시험 1호선' })).toBeVisible();
  // 연결된 우리 데이터: 종류·id·연결 방식
  // 0072: 역 쪽 대응은 정거장 단위(가 = 시험 1·2호선 정거장 둘)
  const link = detail.getByTestId('osm-object-link-row').filter({ hasText: 'ls-fx-one--fx-a' });
  await expect(link).toHaveCount(1);
  await expect(link).toContainText('정거장');
  await expect(link).toContainText('이름 자동');
  await waitSource(page, 'osm-object');
  await page.screenshot({ path: 'node_modules/.e2e-results/osm-objects-station.png' });

  // 대응 없음 필터
  await page.getByTestId('osm-object-q').fill('');
  await page.getByTestId('osm-object-q').press('Enter');
  await page.getByLabel('연결').selectOption('unmatched');
  await expect(page.getByTestId('osm-object-row').filter({ hasText: '외딴역' })).toHaveCount(1);
  await expect(page.getByTestId('osm-object-row').filter({ hasText: '가역' })).toHaveCount(0);

  // 노선: relation → 구성 선로 2(공사 중 하나)
  await page.getByTestId('osm-object-cat-line').click();
  await expect(page.getByTestId('osm-object-match-help')).toContainText('relation id 를 지정');
  // 상태: 공사 중(일부 포함)엔 있고 폐선엔 없다
  await page.getByLabel('상태').selectOption('disused');
  await expect(page.getByTestId('osm-object-row').filter({ hasText: '객체시험선' })).toHaveCount(0);
  await page.getByLabel('상태').selectOption('construction');
  const lrow = page.getByTestId('osm-object-row').filter({ hasText: '객체시험선' });
  await expect(lrow).toHaveCount(1);
  await expect(lrow).toContainText('일부 공사 중');
  await lrow.click();
  await expect(page.getByTestId('osm-object-member')).toHaveCount(2);
  await expect(page.getByTestId('osm-object-member').nth(1)).toContainText('공사 중');
  await page.getByTestId('osm-object-member').nth(1).click();
  await page.waitForTimeout(800);
  await waitSource(page, 'osm-object');
  await page.screenshot({ path: 'node_modules/.e2e-results/osm-objects-line.png' });

  // 계획 선로: 이름 묶음 → 연결 없음 안내, 지도에 계획 선로
  await page.getByTestId('osm-object-cat-proposed').click();
  const prow = page.getByTestId('osm-object-row').filter({ hasText: '객체계획선' });
  await expect(prow).toHaveCount(1);
  await prow.click();
  await expect(page.getByTestId('osm-object-links')).toContainText('연결된 우리 데이터가 없습니다');
  await expect(page.getByTestId('osm-object-member')).toHaveCount(1);
  await page.waitForTimeout(800);
  await waitSource(page, 'osm-object');
  await page.screenshot({ path: 'node_modules/.e2e-results/osm-objects-proposed.png' });
});

test('역·시설·철도 노선 편집: 고른 역 그룹의 OSM 대응 표식·거리, OSM 객체 점 팝업·켜고 끄기', async ({ page }) => {
  await page.goto('/map?tab=edit&station=stn-fx-a');
  await expect(page.getByTestId('map-selected-station')).toContainText('가');
  await expect(page.getByTestId('edit-osm-toggle')).toBeChecked();
  // 대응한 OSM 객체(가역, 이름 자동) — 빨강 표식 하나 + 우리 좌표 고리, 거리(약 44 m)
  await expect(page.getByTestId('osm-match-list')).toContainText('n880001');
  await expect(page.getByTestId('osm-match-distance')).toContainText(/우리 좌표에서 \d+ m/);
  await expect(page.getByTestId('osm-match-marker')).toHaveCount(1);
  await expect(page.getByTestId('our-coord-marker')).toHaveCount(1);
  // 범위 안 OSM 객체 점(줌 12 이상) + ODbL 표시
  await expect(page.getByTestId('edit-osm-count')).toContainText(/\d+개/);
  await expect(page.getByTestId('odbl-attribution')).toContainText('OpenStreetMap contributors, ODbL');
  await waitSource(page, 'osm-features');
  // 우리 역 점과 떨어지게 크게 확대한 뒤 OSM 점을 누르면 팝업(대응한 역 그룹 표시)
  await page.evaluate(() =>
    (
      window as unknown as { __kraildexMap: { jumpTo(o: { center: [number, number]; zoom: number }): void } }
    ).__kraildexMap.jumpTo({ center: [127.0005, 37.5], zoom: 18 }),
  );
  await waitSource(page, 'osm-features');
  const box = (await page.getByTestId('edit-map').boundingBox())!;
  const p = await page.evaluate(() =>
    (
      window as unknown as { __kraildexMap: { project(c: [number, number]): { x: number; y: number } } }
    ).__kraildexMap.project([127.0005, 37.5]),
  );
  await page.mouse.click(box.x + p.x, box.y + p.y);
  const pop = page.getByTestId('osm-feature-popup');
  await expect(pop).toContainText('가역');
  await expect(pop).toContainText('정거장');
  await expect(pop.getByRole('link', { name: 'n880001' })).toHaveAttribute(
    'href',
    'https://www.openstreetmap.org/node/880001',
  );
  // 끄면 점·ODbL 표시가 사라진다(고른 역 그룹 대응 표식은 그대로)
  await page.getByTestId('edit-osm-toggle').uncheck();
  await expect(page.getByTestId('odbl-attribution')).toHaveCount(0);
  await expect(page.getByTestId('osm-match-marker')).toHaveCount(1);
});

const REFRESH_OSM =
  'REFRESH MATERIALIZED VIEW osm.mv_line_station_feature; REFRESH MATERIALIZED VIEW osm.mv_station_feature';

/** 개체 osm_map 읽기·되돌리기(API — 쓰기는 도메인 적용기) */
async function osmMap(page: Page, type: string, id: string) {
  const r = await page.request.get(`${process.env.E2E_API_URL}/v1/admin/${type}/${id}`);
  return (await r.json()) as { version: number; data: { osm_map: Record<string, unknown> | null } };
}
async function restoreOsmMap(page: Page, type: string, id: string, value: Record<string, unknown> | null) {
  const cur = await osmMap(page, type, id);
  const r = await page.request.patch(`${process.env.E2E_API_URL}/v1/admin/${type}/${id}`, {
    headers: { 'If-Match': String(cur.version) },
    data: { osm_map: value },
  });
  expect(r.ok(), await r.text()).toBe(true);
}

test('OSM 객체에서 우리 데이터와 연결·끊기: 역 → 정거장, 계획 선로 → 착공 전 노선', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  const stationBefore = (await osmMap(page, 'line_station', 'ls-fx-one--fx-b')).data.osm_map;
  const lineBefore = (await osmMap(page, 'line', 'line-fx-ext')).data.osm_map;
  try {
    // 역: 이름이 다른 OSM 역 → 둘레 추천에 "나"(약 15m) → 연결
    // 옛 주소 cat=station 은 역·시설(feature)로 — 기본 = 역(정거장, 2026-12-01), 시설로도 잇을 수 있다
    await page.goto('/osm?view=objects&cat=station&ref=n880003');
    const panel = page.getByTestId('osm-link-panel');
    await expect(page.getByTestId('osm-object-cat-feature')).toHaveClass(/border-primary/);
    await expect(panel.getByTestId('osm-link-target-line_station')).toHaveClass(/border-primary/);
    await expect(panel.getByTestId('osm-link-target-facility')).toBeVisible();
    const cand = panel.getByTestId('osm-link-candidate').filter({ hasText: 'ls-fx-one--fx-b' });
    await expect(cand).toContainText('m');
    await cand.getByTestId('osm-link-add').click();
    await expect
      .poll(async () => (await osmMap(page, 'line_station', 'ls-fx-one--fx-b')).data.osm_map?.feature_refs)
      .toEqual(['n880003']);
    // 정거장 대응은 물리화 뷰 — E2E 에는 worker 가 없어 직접 갱신
    await withDb((c) => c.query(REFRESH_OSM));
    await page.reload();
    const row = page.getByTestId('osm-object-link-row');
    await expect(row).toContainText('ls-fx-one--fx-b');
    await expect(row).toContainText('지정');
    await panel.getByTestId('osm-link-candidate').filter({ hasText: 'ls-fx-one--fx-b' }).getByText('연결됨').waitFor();
    // 끊기 → 지정 해제 + 제외
    await row.getByTestId('osm-link-remove').click();
    await expect
      .poll(async () => (await osmMap(page, 'line_station', 'ls-fx-one--fx-b')).data.osm_map)
      .toMatchObject({
        feature_refs: [],
        exclude_refs: ['n880003'],
      });

    // 계획 선로 → 착공 전 노선(LG-5, id 검색 — 공사 중 연장 구간 노선) → 연결(선로 id 지정) → 끊기
    await page.goto('/osm?view=objects&cat=proposed&ref=w880203');
    await page.getByTestId('osm-link-q').fill('line-fx-ext');
    const pc = panel.getByTestId('osm-link-candidate').filter({ hasText: 'line-fx-ext' });
    await pc.getByTestId('osm-link-add').click();
    const prow = page.getByTestId('osm-object-link-row').filter({ hasText: 'line-fx-ext' });
    await expect(prow).toContainText('선로 id 지정');
    expect((await osmMap(page, 'line', 'line-fx-ext')).data.osm_map?.way_ids).toEqual([880203]);
    await page.screenshot({ path: 'node_modules/.e2e-results/osm-objects-link.png', fullPage: true });
    await prow.getByTestId('osm-link-remove').click();
    await expect(page.getByTestId('osm-object-links')).toContainText('연결된 우리 데이터가 없습니다');
    expect((await osmMap(page, 'line', 'line-fx-ext')).data.osm_map).toMatchObject({
      way_ids: [],
      exclude_way_ids: [880203],
    });
  } finally {
    await restoreOsmMap(page, 'line_station', 'ls-fx-one--fx-b', stationBefore);
    await restoreOsmMap(page, 'line', 'line-fx-ext', lineBefore);
    await withDb((c) => c.query(REFRESH_OSM));
  }
});

test('미래 노선 편집: 노선에 연결된 OSM 계획 선로를 참고로 그린다', async ({ page }) => {
  const before = (await osmMap(page, 'line', 'line-fx-ext')).data.osm_map;
  try {
    await restoreOsmMap(page, 'line', 'line-fx-ext', { ...(before ?? {}), way_ids: [880203] });
    // 계획 plan-fx-ext 의 기본 편집 노선 = 연장 구간 노선 line-fx-ext
    await page.goto('/map?tool=geometry&plan=plan-fx-ext');
    await expect(page.getByTestId('line-selected')).toContainText('시험 1호선 연장');
    const box = page.getByTestId('line-osm-ways');
    await expect(box).toContainText('연결된 OSM 계획 선로 1개');
    await waitSource(page, 'line-osm-ways');
    await page.waitForTimeout(500);
    await page.screenshot({ path: 'node_modules/.e2e-results/line-osm-ways.png' });
    // 끄면 지도에서 빠진다
    await box.getByRole('checkbox').uncheck();
    await expect(box.getByRole('checkbox')).not.toBeChecked();
  } finally {
    await restoreOsmMap(page, 'line', 'line-fx-ext', before);
  }
});

test('OSM 탭: 노선 [OSM](위치에서 분리)·역 그룹 [OSM] 좌표·OSM 객체 지도 범위 객체', async ({ page }) => {
  await page.goto('/data/line/line-fx-one?tab=osm');
  await expect(page.getByTestId('line-osm-panel')).toBeVisible();
  await expect(page.getByText('OSM 선형 대응').first()).toBeVisible();
  await expect(page.getByTestId('line-osm-mapping-link')).toHaveAttribute(
    'href',
    /\/map\?tab=edit&target=line&mode=osm&line=line-fx-one/,
  );
  // 정보 탭에는 OSM 대응이 없다
  await page.goto('/data/line/line-fx-one');
  await expect(page.getByText('OSM 선형 대응')).toHaveCount(0);

  await page.goto('/data/station/stn-fx-b?tab=osm');
  await expect(page.getByTestId('osm-own-coord')).toContainText('37.48');
  await expect(page.getByTestId('osm-mini-map')).toBeVisible();

  await page.goto('/osm?view=objects&cat=way');
  await expect(page.getByTestId('osm-object-view-legend')).toContainText('지도 범위의 OSM 선로');
});

test('OSM 객체 [우리 데이터]: 정거장·시설·노선을 OSM 연결 상태로 거른다(2026-12-01)', async ({ page }) => {
  await page.goto('/osm?view=objects&cat=feature');
  await page.getByTestId('osm-object-side-ours').click();
  await expect(page).toHaveURL(/side=ours/);
  const box = page.getByTestId('osm-our-data');
  // 기본 = 정거장 · 연결 없음
  await expect(box.getByTestId('osm-our-type-line_station')).toHaveClass(/border-primary/);
  await expect(box.getByTestId('osm-our-state')).toHaveValue('none');
  // 연결됨 → 이름 자동으로 이어진 가(시험 1호선) 정거장
  await box.getByTestId('osm-our-state').selectOption('matched');
  const row = box.getByTestId('osm-our-row').filter({ hasText: 'ls-fx-one--fx-a' });
  await expect(row).toContainText('연결됨');
  await row.getByRole('link').click();
  await expect(page).toHaveURL(/\/data\/line_station\/ls-fx-one--fx-a\?tab=osm/);
  // 노선 분류 = 노선 선형 상태
  await page.goto('/osm?view=objects&cat=line&side=ours');
  await expect(page.getByTestId('osm-our-data')).toContainText('노선');
  await page.getByTestId('osm-our-state').selectOption('');
  await expect(page.getByTestId('osm-our-row').filter({ hasText: 'line-fx-one' })).toHaveCount(1);
});
