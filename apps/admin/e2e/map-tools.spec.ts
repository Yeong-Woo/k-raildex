/**
 * 지도 도구(FR-ADM-050·073·074): 노선 편집(역 점 클릭 → 정거장 추가·저장) · 미래 노선 편집(LG — 계획의 노선을 골라 경유역 클릭 →
 * 노선 schematic 선형 저장, 표시 선형 출처 지정) · OSM 매핑 점검(way 클릭 → relation 추가).
 * 전역 준비는 픽스처만 넣으므로(OSM 없음) 작은 OSM 추출을 E2E DB 에 직접 넣는다(osm 스키마만 — 자체 데이터는 API 로만 바꾼다).
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, pickRef, test, toast } from './fixtures';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const requireFromDb = createRequire(path.join(ROOT, 'packages/db/package.json'));
type PgClient = {
  connect(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
};
const pg = requireFromDb('pg') as { Client: new (o: { connectionString: string }) => PgClient };

type Coord = [number, number];
/** 픽스처 역(가·나·다) 옆을 지나는 way 와 relation */
const WAYS: { id: number; tags: Record<string, string>; coords: Coord[]; construction?: boolean }[] = [
  {
    id: 7001,
    tags: { railway: 'subway', name: '시험 1호선', ref: 'T1' },
    coords: [
      [127.0, 37.5],
      [127.05, 37.48],
    ],
  },
  {
    id: 7002,
    tags: { railway: 'subway', name: '시험 1호선', ref: 'T1' },
    coords: [
      [127.05, 37.48],
      [127.1, 37.45],
    ],
  },
  {
    id: 7003,
    tags: { railway: 'construction', construction: 'subway', name: '시험 1호선 연장' },
    coords: [
      [127.1, 37.45],
      [127.15, 37.42],
    ],
    construction: true,
  },
];
const RELATION = 990001;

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

/** 작은 OSM 추출(osm 스키마 전체 교체) */
async function loadOsm(): Promise<void> {
  await withDb(async (c) => {
    await c.query(
      'DELETE FROM osm.relation_member; DELETE FROM osm.relation; DELETE FROM osm.way; DELETE FROM osm.extract',
    );
    const ex = await c.query(
      `INSERT INTO osm.extract (kind, fetched_at, note) VALUES ('ways', now(), 'e2e') RETURNING id`,
    );
    const extractId = ex.rows[0]!.id;
    for (const w of WAYS)
      await c.query(
        `INSERT INTO osm.way (id, extract_id, tags, is_construction, geom)
         VALUES ($1, $2, $3, $4, ST_SetSRID(ST_GeomFromGeoJSON($5), 4326))`,
        [
          w.id,
          extractId,
          JSON.stringify(w.tags),
          !!w.construction,
          JSON.stringify({ type: 'LineString', coordinates: w.coords }),
        ],
      );
    await c.query(`INSERT INTO osm.relation (id, extract_id, tags) VALUES ($1, $2, $3)`, [
      RELATION,
      extractId,
      JSON.stringify({ type: 'route', route: 'subway', name: '시험 1호선 노선', ref: 'T1' }),
    ]);
    await c.query(
      `INSERT INTO osm.relation_member (relation_id, way_id, seq) VALUES ($1, 7001, 1), ($1, 7002, 2), ($1, 7003, 3)`,
      [RELATION],
    );
  });
}

/** 지도 좌표 → 화면 좌표(지도 인스턴스는 도구 화면이 window.__kraildexMap 에 둔다) */
async function clickLngLat(page: Page, testId: string, c: Coord): Promise<void> {
  const box = (await page.getByTestId(testId).boundingBox())!;
  const p = await page.evaluate(
    (ll) =>
      (window as unknown as { __kraildexMap: { project(c: Coord): { x: number; y: number } } }).__kraildexMap.project(
        ll,
      ),
    c,
  );
  await page.mouse.click(box.x + p.x, box.y + p.y);
}

/** 소스가 들어오고 지도가 멈출 때까지 */
async function waitMapReady(page: Page, source: string): Promise<void> {
  await page.waitForFunction((src) => {
    const m = (
      window as unknown as {
        __kraildexMap?: { getSource(id: string): unknown; isSourceLoaded(id: string): boolean; loaded(): boolean };
      }
    ).__kraildexMap;
    return !!m && !!m.getSource(src) && m.isSourceLoaded(src) && m.loaded();
  }, source);
}

test.beforeAll(loadOsm);
test.afterAll(async () => {
  await withDb((c) =>
    c.query('DELETE FROM osm.relation_member; DELETE FROM osm.relation; DELETE FROM osm.way; DELETE FROM osm.extract'),
  );
});

/** 노선 자체 선형(읽기 응답) → 계약 필드만 */
type OwnGeom = {
  kind: string;
  via_station_ids?: string[] | null;
  geom?: unknown;
  accuracy_m?: number | null;
  method_note?: string | null;
  source_id: string;
  note?: string | null;
};
const contractGeom = (g: OwnGeom) => ({
  kind: g.kind,
  via_station_ids: g.via_station_ids ?? null,
  geom: g.geom ?? null,
  accuracy_m: g.accuracy_m ?? null,
  method_note: g.method_note ?? null,
  source_id: g.source_id,
  note: g.note ?? null,
});

test('미래 노선 편집: 신설·연장 노선이 없는 계획은 노선을 먼저 더하라고 안내한다', async ({ page }) => {
  await page.goto('/map?tool=geometry&plan=plan-fx-withdrawn');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('계획 선형');
  await expect(page.getByTestId('plan-shape')).toBeVisible();
  const empty = page.getByTestId('plan-no-lines');
  await expect(empty).toContainText('노선과 역할');
  await expect(empty).toContainText('새 노선 만들기');
  await expect(empty.getByRole('link', { name: '계획 편집 열기' })).toHaveAttribute(
    'href',
    /\/data\/plan\/plan-fx-withdrawn/,
  );
  // 편집할 노선이 없으므로 선형 편집 도구도 없다
  await expect(page.getByTestId('line-selected')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '개략(경유역)' })).toHaveCount(0);
});

test('미래 노선 편집: 계획의 노선에 경유역을 클릭해 schematic 선형을 저장하고 표시 선형 출처를 지정한다', async ({
  page,
}) => {
  const api = process.env.E2E_API_URL;
  const LINE = 'line-fx-replace';
  const lineOf = async () =>
    (await (await page.request.get(`${api}/v1/admin/line/${LINE}`)).json()) as {
      version: number;
      data: { geometries: OwnGeom[]; geometry_source: string | null; geometry_source_note: string | null };
    };
  const before = await lineOf();
  // 픽스처: 대체 신선 노선은 도면 추출 선형 하나
  expect(before.data.geometries).toHaveLength(1);
  expect(before.data.geometries[0]!.kind).toBe('traced');
  page.on('dialog', (d) => void d.accept());
  try {
    await page.goto('/map?tool=geometry&plan=plan-fx-replace');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('계획 선형');
    await expect(page.getByTestId('plan-shape')).toBeVisible();
    // 계획의 신설·연장 노선만(대체 role 의 line-fx-two 는 빠진다) — 첫 대표 노선을 기본으로 고른다
    const rows = page.getByTestId('plan-line-row');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('신설');
    await expect(rows.first()).toContainText('시험 2호선 대체 신선');
    await expect(rows.first()).toContainText('대표');
    await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('line-selected')).toContainText('시험 2호선 대체 신선');
    await expect(page.getByTestId('line-geometry-row')).toHaveCount(1);
    await expect(page.getByTestId('line-shape')).toContainText('도면 추출');

    await page.getByRole('button', { name: '개략(경유역)' }).click();
    const draft = page.getByTestId('geometry-draft');
    await expect(draft).toBeVisible();

    // 역 범위로 옮긴 뒤 가·나·다 순서로 클릭
    await waitMapReady(page, 'stations');
    await page.evaluate(() =>
      (
        window as unknown as { __kraildexMap: { jumpTo(o: { center: Coord; zoom: number }): void } }
      ).__kraildexMap.jumpTo({ center: [127.05, 37.475], zoom: 11 }),
    );
    await waitMapReady(page, 'stations');
    for (const c of [
      [127.0, 37.5],
      [127.05, 37.48],
      [127.1, 37.45],
    ] as Coord[])
      await clickLngLat(page, 'geometry-map', c);
    const via = draft.getByTestId('via-list').locator('li');
    await expect(via).toHaveCount(3);
    await expect(via.first()).toContainText('stn-fx-a');
    await expect(via.last()).toContainText('stn-fx-c');
    await expect(draft.getByTestId('draft-length')).toContainText(/길이 1[0-9]\.\d\dkm/);

    // 되돌리기 → 다시 클릭
    await draft.getByRole('button', { name: '되돌리기' }).click();
    await expect(via).toHaveCount(2);
    await clickLngLat(page, 'geometry-map', [127.1, 37.45]);
    await expect(via).toHaveCount(3);

    // 출처 없이는 저장 불가
    await expect(draft.getByTestId('draft-problems')).toContainText('출처');
    await expect(draft.getByRole('button', { name: '선형 저장' })).toBeDisabled();
    await pickRef(page, draft.getByTestId('geometry-source'), '시험', /시험용 고시/);
    await draft.getByLabel('방법 메모').fill('E2E 경유역 클릭');
    await draft.getByRole('button', { name: '선형 저장' }).click();
    await expect(toast(page, '노선 선형을 저장했습니다')).toBeVisible();
    await expect(page.getByTestId('line-geometry-row')).toHaveCount(2);
    // 기본 우선순위: 도면 추출 > 개략 — 표시 선형은 그대로
    await expect(page.getByTestId('line-shape')).toContainText('도면 추출');
    await expect(page.getByTestId('line-shape')).not.toContainText('수동 지정');

    // 노선에 저장된다(계획은 선형을 갖지 않는다)
    const after = await lineOf();
    expect(after.data.geometries).toHaveLength(2);
    expect(after.data.geometries[1]).toMatchObject({
      kind: 'schematic',
      via_station_ids: ['stn-fx-a', 'stn-fx-b', 'stn-fx-c'],
      method_note: 'E2E 경유역 클릭',
      source_id: 'src-fixture-notice',
    });

    // 표시 선형 출처 수동 지정(LG-9) — 근거가 있어야 저장
    const src = page.getByTestId('line-geometry-source');
    await src.getByLabel('표시 선형 출처', { exact: true }).selectOption('schematic');
    await expect(src.getByRole('button', { name: '출처 저장' })).toBeDisabled();
    await src.getByLabel('선형 출처 지정 근거').fill('E2E: 개략 선형으로 표시');
    await src.getByRole('button', { name: '출처 저장' }).click();
    await expect(toast(page, '표시 선형 출처를 저장했습니다')).toBeVisible();
    await expect(page.getByTestId('line-shape')).toContainText('수동 지정');
    await expect(page.getByTestId('line-shape')).toContainText('선형 미확정(개략)');
    expect((await lineOf()).data).toMatchObject({
      geometry_source: 'schematic',
      geometry_source_note: 'E2E: 개략 선형으로 표시',
    });

    // 기본 우선순위로 되돌리기
    await src.getByLabel('표시 선형 출처', { exact: true }).selectOption('');
    await src.getByRole('button', { name: '출처 저장' }).click();
    await expect(page.getByTestId('line-shape')).not.toContainText('수동 지정');
    await expect(page.getByTestId('line-shape')).toContainText('도면 추출');
    expect((await lineOf()).data.geometry_source).toBeNull();

    // 더한 선형 지우기
    await page.getByRole('button', { name: '2번 선형 삭제' }).click();
    await expect(page.getByTestId('line-geometry-row')).toHaveCount(1);
    expect((await lineOf()).data.geometries).toHaveLength(1);
  } finally {
    // 실패해도 픽스처를 되돌린다
    const cur = await lineOf();
    const r = await page.request.patch(`${api}/v1/admin/line/${LINE}`, {
      headers: { 'If-Match': String(cur.version) },
      data: {
        geometries: before.data.geometries.map(contractGeom),
        geometry_source: before.data.geometry_source,
        geometry_source_note: before.data.geometry_source_note,
      },
    });
    expect(r.ok(), await r.text()).toBe(true);
  }
});

test('미래 노선 편집: 노선 상세 [선형 편집]은 노선을 바로 열고, 이 노선을 잇는 계획으로 옮겨 갈 수 있다', async ({
  page,
}) => {
  await page.goto('/data/line/line-fx-ext');
  await page.getByTestId('line-geometry-edit').click();
  await expect(page).toHaveURL(/target=line/);
  await expect(page).toHaveURL(/mode=shape/);
  await expect(page).toHaveURL(/line=line-fx-ext/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('지도 편집');
  await expect(page.getByTestId('plan-selected')).toHaveCount(0);
  await expect(page.getByTestId('line-selected')).toContainText('시험 1호선 연장');
  // 픽스처: 연장 구간 노선은 개략 선형(다→라) 하나
  const row = page.getByTestId('line-geometry-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('개략(경유역)');
  await expect(row).toContainText('경유역 2');
  await expect(page.getByTestId('line-shape')).toBeVisible();

  // 이 노선을 잇는 계획 → 계획 맥락(노선은 그대로)
  await page
    .getByTestId('line-plans')
    .getByRole('button', { name: /시험 1호선 연장/ })
    .click();
  await expect(page).toHaveURL(/plan=plan-fx-ext/);
  await expect(page).toHaveURL(/line=line-fx-ext/);
  await expect(page.getByTestId('plan-selected')).toBeVisible();
  const pl = page.locator('[data-testid="plan-line-row"][data-id="line-fx-ext"]');
  await expect(pl).toContainText('연장');
  await expect(pl).toHaveAttribute('aria-pressed', 'true');
});

test('OSM 매핑 점검: way 를 클릭해 relation 을 노선 osm_map 에 더한다', async ({ page }) => {
  const api = process.env.E2E_API_URL;
  const ways = (await (await page.request.get(`${api}/v1/admin/map/osm-ways?bbox=126.9,37.3,127.3,37.6`)).json()) as {
    features: unknown[];
    attribution: string;
    truncated: boolean;
  };
  expect(ways.features).toHaveLength(3);
  expect(ways.attribution).toContain('OpenStreetMap');

  // OSM 매핑 점검 = 지도 편집 → 철도 노선 → OSM 대응(2026-12-03 한 곳으로). 옛 주소는 그쪽으로 넘어간다
  await page.goto('/osm?view=mapping&line=line-fx-one');
  await expect(page).toHaveURL(/\/map\?tab=edit&target=line&mode=osm&line=line-fx-one/);
  await expect(page.getByTestId('odbl-attribution').first()).toContainText('OpenStreetMap contributors, ODbL');
  await expect(page.getByTestId('osm-assigned-count')).toHaveText('0');
  // 노선 역 범위로 맞춘 뒤(줌 ≥ 10) 범위 안 way 가 모두 미배정
  await expect(page.getByTestId('osm-view-count')).toContainText('범위 안 way 3');
  await expect(page.getByTestId('osm-view-count')).toContainText('미배정 3');
  await waitMapReady(page, 'osm-view');

  // way 7002 가운데를 클릭
  await clickLngLat(page, 'line-map', [127.075, 37.465]);
  const panel = page.getByTestId('osm-way-panel');
  await expect(panel).toContainText('way 7002');
  await expect(panel.getByTestId('osm-way-assigned')).toHaveText('미배정');
  const rel = panel.getByTestId('osm-way-relations');
  await expect(rel).toContainText(String(RELATION));
  await expect(rel).toContainText('시험 1호선 노선');
  await rel.getByRole('button', { name: 'osm_map 에 추가' }).click();
  // 통합 편집(2026-12-03): 고친 것은 초안에 담기고 지도 위 [저장] 하나로 저장한다(변경 묶음 하나)
  await expect(page.getByTestId('osm-map-pending')).toBeVisible();
  await expect(page.getByTestId('line-edit-count')).toHaveText('바뀐 것 1');
  await page.getByTestId('line-edit-preview').click();
  await expect(page.getByTestId('line-edit-preview-result')).toContainText('검증 통과');
  await page.getByTestId('line-edit-save').click();
  await expect(toast(page, '저장했습니다')).toBeVisible();
  await expect(page.getByTestId('line-edit-bar')).toHaveCount(0);

  await expect(page.getByTestId('osm-map-relations')).toContainText(String(RELATION));
  await expect(rel.getByRole('button', { name: '이미 있음' })).toBeDisabled();
  // 배정은 뷰(osm.v_line_way)라 바로 바뀐다 — 공사 중 way 포함 3개
  await expect(page.getByTestId('osm-assigned-count')).toHaveText('3');
  await expect(panel.getByTestId('osm-way-assigned')).toHaveText('line-fx-one');

  const line = (await (await page.request.get(`${api}/v1/admin/line/line-fx-one`)).json()) as {
    data: { osm_map: { relation_ids: number[] } | null };
  };
  expect(line.data.osm_map?.relation_ids).toEqual([RELATION]);
});

test('지도 정보 팝업: 편집 중이 아닐 때 역 점을 클릭하면 역 정보와 편집 링크가 뜬다', async ({ page }) => {
  await page.goto('/map?tool=geometry&plan=plan-fx-ext');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('계획 선형');
  await waitMapReady(page, 'stations');
  await page.evaluate(() =>
    (window as unknown as { __kraildexMap: { jumpTo(o: { center: Coord; zoom: number }): void } }).__kraildexMap.jumpTo(
      { center: [127.05, 37.475], zoom: 11 },
    ),
  );
  await waitMapReady(page, 'stations');
  await clickLngLat(page, 'geometry-map', [127.0, 37.5]);
  const popup = page.locator('.maplibregl-popup');
  await expect(popup).toContainText('가');
  await expect(popup).toContainText('stn-fx-a');
  // 고른 역은 지도에서 고리로 강조
  const hl = () =>
    page.evaluate(() =>
      (window as unknown as { __kraildexMap: { getStyle(): { layers: { id: string }[] } } }).__kraildexMap
        .getStyle()
        .layers.filter((l) => l.id.startsWith('kr-hl-'))
        .map((l) => l.id),
    );
  await expect.poll(hl).toContain('kr-hl-current-station-ring');
  await popup.getByRole('link', { name: /역 편집/ }).click();
  await expect(page).toHaveURL(/\/data\/station\/stn-fx-a/);
});

test('노선 편집: 지도에서 역을 클릭해 정거장에 넣고 저장하면 유지된다', async ({ page }) => {
  const api = process.env.E2E_API_URL;
  // 앞 시험(여러 건 입력)이 역을 더했을 수 있으므로 지금 목록을 기준으로 본다
  const stationsOf = async () =>
    (
      (await (await page.request.get(`${api}/v1/admin/lines/line-fx-two/stations`)).json()) as {
        items: { station_id: string; station_name_ko: string | null }[];
      }
    ).items;
  const before = await stationsOf();
  expect(before.map((x) => x.station_id)).not.toContain('stn-fx-c');

  // 옛 링크(노선 지도 편집 ?tool=line)는 지도 편집의 [노선] → [정거장]으로 연다(2026-11-30 — 한 지도 위에서)
  await page.goto('/map?tool=line&line=line-fx-two');
  await expect(page).toHaveURL(/target=line/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('지도 편집');
  await expect(page.getByTestId('edit-target-line')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('edit-line-mode-stops')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('lm-line-summary')).toContainText('시험 2호선');
  await expect(page.getByTestId('lm-line-summary').getByRole('link', { name: /노선 상세 편집/ })).toHaveAttribute(
    'href',
    /\/data\/line\/line-fx-two/,
  );
  const names = page.getByTestId('lm-station-name');
  await expect(names).toHaveText(before.map((x) => x.station_name_ko ?? x.station_id));
  await expect(page.getByTestId('lm-marker')).toHaveCount(before.length);

  await waitMapReady(page, 'current-stations');
  await page.evaluate(() =>
    (window as unknown as { __kraildexMap: { jumpTo(o: { center: Coord; zoom: number }): void } }).__kraildexMap.jumpTo(
      { center: [127.05, 37.45], zoom: 11 },
    ),
  );
  await waitMapReady(page, 'current-stations');

  // 추가 모드: 이미 있는 역(가)은 다시 넣지 않는다
  await page.getByRole('button', { name: '지도에서 역 추가' }).click();
  await clickLngLat(page, 'line-map', [127.0, 37.5]);
  const msg = page.getByTestId('lm-add-message');
  await expect(msg).toContainText('이미 이 노선의');
  await expect(names).toHaveCount(before.length);
  await expect(page.locator('.maplibregl-popup')).toHaveCount(0);

  // 다(stn-fx-c)를 클릭 → 경로가 가장 적게 늘어나는 자리에
  await clickLngLat(page, 'line-map', [127.1, 37.45]);
  await expect(msg).toContainText(/다\(stn-fx-c\) → \d+번째에 넣었습니다/);
  const at = Number(/(\d+)번째/.exec((await msg.textContent()) ?? '')![1]);
  await expect(names).toHaveCount(before.length + 1);
  await expect(names.nth(at - 1)).toHaveText('다');
  await expect(page.getByTestId('lm-dirty')).toBeVisible();
  await expect(page.getByTestId('lm-marker')).toHaveCount(before.length + 1);

  await expect(page.getByTestId('line-edit-count')).toHaveText('바뀐 것 1');
  await page.getByTestId('line-edit-preview').click();
  await expect(page.getByTestId('line-edit-preview-result')).toContainText('검증 통과');
  await page.getByTestId('line-edit-save').click();
  await expect(toast(page, '저장했습니다')).toBeVisible();
  await expect(page.getByTestId('line-edit-bar')).toHaveCount(0);
  await expect(page.getByTestId('lm-dirty')).toHaveCount(0);

  await page.reload();
  await expect(names).toHaveCount(before.length + 1);
  await expect(names.nth(at - 1)).toHaveText('다');
  const after = await stationsOf();
  expect(after.map((x) => x.station_id)[at - 1]).toBe('stn-fx-c');
  expect(after.filter((x) => x.station_id !== 'stn-fx-c').map((x) => x.station_id)).toEqual(
    before.map((x) => x.station_id),
  );

  // 추가 모드가 아니면 역 점 클릭 → 화면은 그대로, 팝업([이 노선에 추가]·[역 그룹 편집]). [역 그룹 편집]을 눌러야 전환
  await waitMapReady(page, 'current-stations');
  await page.evaluate(() =>
    (window as unknown as { __kraildexMap: { jumpTo(o: { center: Coord; zoom: number }): void } }).__kraildexMap.jumpTo(
      { center: [127.05, 37.45], zoom: 11 },
    ),
  );
  await waitMapReady(page, 'current-stations');
  await clickLngLat(page, 'line-map', [127.0, 37.4]);
  const pop = page.getByTestId('pick-popup');
  await expect(pop).toBeVisible();
  await expect(pop.getByTestId('pick-add')).toBeVisible();
  await expect(page.getByTestId('edit-line-mode-stops')).toHaveAttribute('aria-pressed', 'true');
  // 대상을 바꿔도 지도는 그대로(같은 인스턴스·같은 위치) — 목록만 바뀐다
  type TaggedMap = { __tag?: string; getCenter(): { lng: number; lat: number }; getZoom(): number };
  const view = () =>
    page.evaluate(() => {
      const m = (window as unknown as { __kraildexMap: TaggedMap }).__kraildexMap;
      const c = m.getCenter();
      return { tag: m.__tag ?? null, lng: c.lng.toFixed(5), lat: c.lat.toFixed(5), zoom: m.getZoom().toFixed(3) };
    });
  // 지도 레이어도 대상과 무관하게 같다(목록 강조 lm-·표식만 더해진다)
  const baseLayers = () =>
    page.evaluate(() =>
      (
        window as unknown as { __kraildexMap: { getStyle(): { layers: { id: string; paint?: unknown }[] } } }
      ).__kraildexMap
        .getStyle()
        .layers.filter((l) => !l.id.startsWith('lm-'))
        .map((l) => JSON.stringify([l.id, l.paint ?? null])),
    );
  expect((await baseLayers()).some((l) => l.includes('"current-station"'))).toBe(true);
  await pop.getByTestId('pick-edit').click();
  await expect(page).toHaveURL(/station=stn-fx-e/);
  await expect(page.getByTestId('edit-target-station')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('map-selected-station')).toBeVisible();
  // 역·시설 편집 안에서는 대상을 바꿔도 지도는 그대로(같은 인스턴스·같은 위치·같은 레이어) — 목록만 바뀐다
  await page.evaluate(() => ((window as unknown as { __kraildexMap: TaggedMap }).__kraildexMap.__tag = 'same'));
  // 고른 역 그룹으로 옮겨 가는 동안 기다린다(두 번 읽어 같으면 멈춘 것)
  let v0 = await view();
  await expect
    .poll(async () => {
      const v = await view();
      const same = JSON.stringify(v) === JSON.stringify(v0);
      v0 = v;
      return same;
    })
    .toBe(true);
  const layers0 = await baseLayers();
  await page.getByTestId('edit-target-facility').click();
  await expect(page.getByTestId('edit-target-facility')).toHaveAttribute('aria-pressed', 'true');
  expect(await baseLayers()).toEqual(layers0);
  expect(await view()).toEqual(v0);
  // 노선 대상과 하위 탭(정거장·선형·OSM 대응)도 같은 지도(2026-11-30 — 지도 편집 하나로), 고른 노선은 그대로
  await page.getByTestId('edit-target-line').click();
  await expect(page.getByTestId('lm-line-summary')).toContainText('시험 2호선');
  expect((await view()).tag).toBe('same');
  await page.getByTestId('edit-line-mode-shape').click();
  await expect(page).toHaveURL(/mode=shape/);
  await expect(page.getByTestId('line-selected')).toContainText('시험 2호선');
  expect((await view()).tag).toBe('same');
  await page.getByTestId('edit-line-mode-osm').click();
  await expect(page.getByTestId('osm-line-summary')).toBeVisible();
  expect((await view()).tag).toBe('same');
  // 공용 레이어(역 그룹 점 등)는 탭을 오가도 지워지지 않는다
  expect((await baseLayers()).some((l) => l.includes('"current-station"'))).toBe(true);
  await page.getByTestId('edit-line-mode-stops').click();
  await expect(page.getByTestId('lm-line-summary')).toContainText('시험 2호선');
  expect((await view()).tag).toBe('same');
  await page.getByTestId('lm-clear').click();
  await expect(page.getByTestId('lm-line-summary')).toHaveCount(0);
  await expect(page).not.toHaveURL(/line=line-fx-two/);
});

test('미래 노선 편집: 계획 목록을 품질 규칙으로 걸러 고른다', async ({ page }) => {
  const api = process.env.E2E_API_URL;
  const ent = (await (await page.request.get(`${api}/v1/admin/quality/entities/plan`)).json()) as {
    items: { id: string; issues: { rule: string }[] }[];
  };
  // 계획에 가장 많이 걸린 규칙
  const counts = new Map<string, number>();
  for (const it of ent.items)
    for (const r of new Set(it.issues.map((x) => x.rule))) counts.set(r, (counts.get(r) ?? 0) + 1);
  const [rule] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
  const expected = ent.items
    .filter((it) => it.issues.some((x) => x.rule === rule))
    .map((it) => it.id)
    .sort();

  await page.goto('/map?tool=geometry');
  const list = page.getByTestId('review-list-plan');
  await expect(list.getByTestId('review-row').first()).toBeVisible();
  await expect(list.locator('li')).toHaveCount(ent.items.length);
  await page.getByTestId('review-rule-filter').selectOption(rule);
  await expect
    .poll(async () => (await list.locator('li').evaluateAll((ls) => ls.map((l) => l.getAttribute('data-id')))).sort())
    .toEqual(expected);
  for (const tag of await list.getByTestId('review-tag').all())
    await expect(tag).toHaveAttribute('data-state', 'issue');

  // 선형 필터: 선형 없음 칩은 선형 없는 계획만
  await page.getByTestId('review-rule-filter').selectOption('');
  await page.getByRole('button', { name: /^선형 없음/ }).click();
  for (const row of await list.getByTestId('review-row').all()) await expect(row).toContainText('선형 없음');
  await page.getByRole('button', { name: /^전체/ }).click();

  await page.getByTestId('review-rule-filter').selectOption(rule);
  await list.locator(`li[data-id="${expected[0]}"]`).getByTestId('review-row').click();
  await expect(page).toHaveURL(new RegExp(`plan=${expected[0]}`));
  await expect(page.getByTestId('plan-selected')).toContainText(rule);
  await expect(page.getByTestId('plan-shape')).toBeVisible();
});

test('역·시설 편집 [시설]: 좌표 없는 시설을 고르고 지도에서 찍어 저장한다', async ({ page }) => {
  const api = process.env.E2E_API_URL;
  const r = await page.request.post(`${api}/v1/admin/facility`, {
    data: {
      id: 'fac-e2e-place',
      name_ko: '찍기시험기지',
      checked_at: '2026-11-27',
      sources: [{ source_id: 'src-fixture-notice' }],
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
  await page.goto('/map?tab=edit&target=facility');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('지도 편집');
  await expect(page.getByTestId('edit-target-facility')).toHaveAttribute('aria-pressed', 'true');
  await waitMapReady(page, 'current-lines');
  const list = page.getByTestId('review-list-facility');
  await list.locator('li[data-id="fac-e2e-place"]').getByTestId('review-row').click();
  await expect(page.getByTestId('facility-selected')).toContainText('찍기시험기지');
  // 좌표 없는 시설은 바로 찍기 모드
  await expect(page.getByTestId('facility-place')).toContainText('지도를 누르세요');
  await clickLngLat(page, 'facility-map', [127.05, 37.5]);
  await expect(page.getByTestId('facility-pending-coord')).toBeVisible();
  await page.getByRole('button', { name: '좌표 저장' }).click();
  await expect(
    page.locator('[data-sonner-toast]').filter({ hasText: '시설 좌표를 저장했습니다' }).first(),
  ).toBeVisible();
  const d = await (await page.request.get(`${api}/v1/admin/facility/fac-e2e-place`)).json();
  expect(d.data.coord_source).toBe('manual');
  expect(Math.abs(d.data.geom.lat - 37.5)).toBeLessThan(0.01);
  expect(Math.abs(d.data.geom.lng - 127.05)).toBeLessThan(0.01);
  const del = await page.request.delete(`${api}/v1/admin/facility/fac-e2e-place`, {
    headers: { 'If-Match': String(d.version) },
  });
  expect(del.ok()).toBe(true);
});

test('상세 [지도] 탭: 노선을 강조하고 둘레 역 그룹 목록에서 열면 그 역 그룹 지도 탭', async ({ page }) => {
  await page.goto('/data/line/line-fx-two?tab=map');
  await expect(page.getByTestId('entity-focus-map')).toBeVisible();
  await waitMapReady(page, 'fx-lines');
  const filter = await page.evaluate(() =>
    (window as unknown as { __kraildexMap: { getFilter(id: string): unknown } }).__kraildexMap.getFilter(
      'fx-line-primary',
    ),
  );
  expect(JSON.stringify(filter)).toContain('line-fx-two');
  const aside = page.getByTestId('entity-focus-list');
  await expect(aside).toContainText('강조');
  await expect(aside).toContainText('시험 2호선');
  await aside.getByRole('link', { name: '열기' }).nth(1).click();
  await expect(page).toHaveURL(/\/data\/station\/stn-[^?]+\?tab=map/);
  await expect(page.getByTestId('entity-focus-map')).toBeVisible();
});

test('역·시설·철도 노선 편집 [노선]: 고른 노선의 좌표 없는 정거장을 지도에서 찍어 정거장 좌표로 저장한다', async ({
  page,
}) => {
  const api = process.env.E2E_API_URL;
  const LINE = 'line-fx-two';
  const r = await page.request.post(`${api}/v1/admin/station`, {
    data: {
      id: 'stn-e2e-noxy',
      name_ko: '좌표없음시험',
      checked_at: '2026-11-29',
      sources: [{ source_id: 'src-fixture-notice' }],
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
  const SKIP = [
    '_key',
    'seq',
    'line_id',
    'created_at',
    'updated_at',
    'deleted_at',
    'last_changeset_id',
    'station_name_ko',
    'station_kind',
    'station_geom',
    'borrowed_from_id',
  ];
  const strip = (it: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(it).filter(([k]) => !SKIP.includes(k)));
  const items = async () =>
    (
      (await (await page.request.get(`${api}/v1/admin/lines/${LINE}/stations`)).json()) as {
        items: Record<string, unknown>[];
      }
    ).items;
  const put = async (list: Record<string, unknown>[]) => {
    const res = await page.request.put(`${api}/v1/admin/lines/${LINE}/stations`, { data: { items: list.map(strip) } });
    expect(res.ok(), await res.text()).toBe(true);
  };
  const before = await items();
  await put([...before, { station_id: 'stn-e2e-noxy', status: 'operating' }]);

  await page.goto(`/map?tab=edit&target=line&line=${LINE}`);
  await expect(page.getByTestId('lm-line-summary')).toContainText('시험 2호선');
  await waitMapReady(page, 'current-stations');
  const row = page.getByTestId('lm-row').filter({ hasText: '좌표없음시험' });
  await row.getByTestId('lm-place').click();
  await expect(row.getByTestId('lm-place-bar')).toContainText('지도를 클릭해');
  await clickLngLat(page, 'line-map', [127.08, 37.46]);
  await expect(page.getByTestId('lm-place-marker')).toBeVisible();
  await row.getByTestId('lm-place-save').click();
  // 찍은 좌표는 초안에 담긴다(출처 = 수기 확인) — 지도 위 [저장]으로 저장
  await expect(page.getByTestId('lm-dirty')).toHaveCount(0);
  await expect(page.getByTestId('line-edit-count')).toHaveText('바뀐 것 1');
  await page.getByTestId('line-edit-preview').click();
  await expect(page.getByTestId('line-edit-preview-result')).toContainText('검증 통과');
  await page.getByTestId('line-edit-save').click();
  await expect(toast(page, '저장했습니다')).toBeVisible();
  await expect(page.getByTestId('line-edit-bar')).toHaveCount(0);
  await expect(row.getByTestId('lm-place')).toHaveCount(0);

  const stopId = (await items()).find((x) => x.station_id === 'stn-e2e-noxy')!.id as string;
  const ls = await (await page.request.get(`${api}/v1/admin/line_station/${stopId}`)).json();
  expect(ls.data.coord_source).toBe('manual');
  expect(Math.abs(ls.data.geom.lat - 37.46)).toBeLessThan(0.01);
  expect(Math.abs(ls.data.geom.lng - 127.08)).toBeLessThan(0.01);
  const d = await (await page.request.get(`${api}/v1/admin/station/stn-e2e-noxy`)).json();

  // 정리: 정거장 빼고 역 그룹 삭제
  await put((await items()).filter((x) => x.station_id !== 'stn-e2e-noxy'));
  const del = await page.request.delete(`${api}/v1/admin/station/stn-e2e-noxy`, {
    headers: { 'If-Match': String(d.version) },
  });
  expect(del.ok(), await del.text()).toBe(true);
});

test('OSM 수집: 실행 기록 → 바뀐 점 표·종류 칩·지도(교체 전·후)', async ({ page }) => {
  let runId = 0;
  await withDb(async (c) => {
    const r = await c.query(
      `INSERT INTO ingest.run (task, trigger, status, started_at, finished_at, params, stats)
       VALUES ('osm-rail', 'manual', 'done', now() - interval '10 minutes', now(), '{"live": true}', '{"ways": 3, "features": 2}')
       RETURNING id`,
    );
    runId = Number(r.rows[0]!.id);
    await c.query(
      `INSERT INTO osm.run_change (run_id, kind, entity_type, entity_id, detail, geom_before, geom_after) VALUES
         ($1, 'line_lost', 'line', 'line-fx-one', '{"km_before": 12.3}',
          ST_GeomFromText('MULTILINESTRING((127.0 37.5, 127.1 37.45))', 4326), NULL),
         ($1, 'station_osm_gained', 'station', 'stn-fx-a', '{"refs_before": [], "refs_after": ["n1"]}',
          NULL, ST_GeomFromText('MULTIPOINT((127.0005 37.5))', 4326))`,
      [runId],
    );
  });
  try {
    await page.goto('/osm');
    await expect(page.getByTestId('osm-run-start')).toBeVisible();
    await expect(page.getByTestId('osm-run-list')).toContainText(`#${runId}`);
    await expect(page.getByTestId('osm-change-row')).toHaveCount(2);
    await expect(page.getByTestId('osm-change-list')).toContainText('12.3km → 없음');
    await page.getByTestId('osm-kind-station_osm_gained').click();
    await expect(page.getByTestId('osm-change-row')).toHaveCount(1);
    await expect(page.getByTestId('osm-change-row').first()).toContainText('없음 → n1');
    await page.getByTestId('osm-change-row').first().click();
    await expect(page.getByTestId('osm-change-map')).toBeVisible();
  } finally {
    await withDb((c) => c.query('DELETE FROM ingest.run WHERE id = $1', [runId]).then(() => undefined));
  }
});

test('지도 편집 [노선] → [정거장] 좌표 고치기: 정거장 표식을 끌어 옮기고 점검을 본 뒤 한 변경 묶음으로 저장한다', async ({
  page,
}) => {
  const api = process.env.E2E_API_URL;
  // 0072: 좌표는 정거장에
  const before = (await (await page.request.get(`${api}/v1/admin/line_station/ls-fx-two--fx-e`)).json()).derived as {
    point: { lat: number; lng: number };
  };
  await page.goto('/map?tab=edit&target=line&line=line-fx-two');
  await expect(page.getByTestId('lm-line-summary')).toContainText('시험 2호선');
  await waitMapReady(page, 'current-stations');
  await page.getByTestId('lm-fix-toggle').click();
  await expect(page.getByTestId('lm-fix-panel')).toBeVisible();
  // 표식이 지도 가장자리의 띄움 상자(OSM 객체 켜고 끄기) 밑에 오면 끌 수 없다 — 옮길 정거장을 가운데로
  await page.evaluate(
    (c) =>
      (window as unknown as { __kraildexMap: { jumpTo(o: { center: Coord }): void } }).__kraildexMap.jumpTo({
        center: c,
      }),
    [before.point.lng, before.point.lat] as Coord,
  );
  const mk = page.locator('[data-testid="lm-fix-marker"][data-stop="ls-fx-two--fx-e"]');
  await expect(mk).toBeVisible();
  const box = (await mk.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 - 30, { steps: 8 });
  await page.mouse.up();
  const row = page.getByTestId('lm-fix-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('옮김');
  await expect(page.getByTestId('lm-moved')).toHaveCount(1);
  await expect(page.getByTestId('lm-fix-ghost')).toHaveCount(1);
  // 좌표 출처를 고르기 전에는 저장할 수 없다
  await expect(page.getByTestId('line-edit-save')).toBeDisabled();
  await page.getByLabel('좌표 출처').selectOption('manual');
  await expect(page.getByTestId('line-edit-count')).toHaveText('바뀐 것 1');
  await page.getByTestId('line-edit-preview').click();
  await expect(page.getByTestId('line-edit-preview-result')).toContainText('검증 통과');
  await page.getByTestId('line-edit-save').click();
  await expect(toast(page, '저장했습니다')).toBeVisible();
  await expect(page.getByTestId('line-edit-bar')).toHaveCount(0);
  await expect(page.getByTestId('lm-fix-row')).toHaveCount(0);
  const after = (await (await page.request.get(`${api}/v1/admin/line_station/ls-fx-two--fx-e`)).json()).data as {
    geom: { lat: number; lng: number };
    coord_source: string;
    coord_same_as_id: string | null;
  };
  expect(after.coord_source).toBe('manual');
  expect(after.coord_same_as_id).toBeNull();
  expect(after.geom).not.toEqual(before.point);
});

test('상세 [지도] 탭: OSM 선로가 없는 노선도 표시 선형(자체 선형·OSM 계획 선로)으로 그린다', async ({ page }) => {
  // 대체 신선(착공 전)은 도면 추출 선형만 있다 — "지도 없음"이 아니어야 한다
  await page.goto('/data/line/line-fx-replace?tab=map');
  await expect(page.getByTestId('entity-focus-map')).toBeVisible();
  await waitMapReady(page, 'fx-lines');
  const aside = page.getByTestId('entity-focus-list');
  await expect(aside).toContainText('시험 2호선 대체 신선');
  await expect(aside.locator('li', { hasText: '시험 2호선 대체 신선' }).getByText('지도 없음')).toHaveCount(0);
});

test('철도 노선 통합 편집: 선형 탭과 정거장 탭에서 고친 것이 탭을 옮겨도 남고, 저장 한 번에 변경 묶음 하나가 된다', async ({
  page,
}) => {
  const api = process.env.E2E_API_URL;
  const LINE = 'line-fx-replace';
  const lineOf = async () =>
    (await (await page.request.get(`${api}/v1/admin/line/${LINE}`)).json()) as {
      version: number;
      data: { geometry_source: string | null; geometry_source_note: string | null };
    };
  const stationsOf = async () =>
    (
      (await (await page.request.get(`${api}/v1/admin/lines/${LINE}/stations`)).json()) as {
        items: { station_id: string }[];
      }
    ).items;
  expect(await stationsOf()).toHaveLength(0);
  expect((await lineOf()).data.geometry_source).toBeNull();
  try {
    // [선형] 표시 선형 출처를 고른다 — 저장하지 않고 초안에 담긴다
    await page.goto(`/map?tab=edit&target=line&mode=shape&line=${LINE}`);
    const src = page.getByTestId('line-geometry-source');
    await src.getByLabel('표시 선형 출처', { exact: true }).selectOption('traced');
    await src.getByLabel('선형 출처 지정 근거').fill('E2E: 도면 추출 선형으로 표시');
    await src.getByRole('button', { name: '출처 담기' }).click();
    await expect(page.getByTestId('line-edit-count')).toHaveText('바뀐 것 1');
    expect((await lineOf()).data.geometry_source).toBeNull();

    // [정거장] 탭으로 옮겨 지도에서 역 그룹을 넣는다 — 앞 탭의 초안은 그대로
    await page.getByTestId('edit-line-mode-stops').click();
    await expect(page.getByTestId('lm-line-summary')).toContainText('대체 신선');
    await waitMapReady(page, 'current-stations');
    await page.evaluate(() =>
      (
        window as unknown as { __kraildexMap: { jumpTo(o: { center: Coord; zoom: number }): void } }
      ).__kraildexMap.jumpTo({ center: [127.05, 37.475], zoom: 11 }),
    );
    await waitMapReady(page, 'current-stations');
    await page.getByRole('button', { name: '지도에서 역 추가' }).click();
    await clickLngLat(page, 'line-map', [127.0, 37.5]);
    await expect(page.getByTestId('lm-station-name')).toHaveText(['가']);
    await expect(page.getByTestId('line-edit-count')).toHaveText('바뀐 것 2');
    // 탭을 다녀와도 초안이 남는다
    await page.getByTestId('edit-line-mode-osm').click();
    await expect(page.getByTestId('osm-line-summary')).toBeVisible();
    await page.getByTestId('edit-line-mode-stops').click();
    await expect(page.getByTestId('lm-station-name')).toHaveText(['가']);
    await expect(page.getByTestId('line-edit-count')).toHaveText('바뀐 것 2');
    expect(await stationsOf()).toHaveLength(0);

    await page.getByTestId('line-edit-preview').click();
    await expect(page.getByTestId('line-edit-preview-result')).toContainText('새로 1 · 고침 1');
    await page.getByTestId('line-edit-save').click();
    await expect(toast(page, '저장했습니다')).toBeVisible();
    await expect(page.getByTestId('line-edit-bar')).toHaveCount(0);

    expect((await stationsOf()).map((x) => x.station_id)).toEqual(['stn-fx-a']);
    expect((await lineOf()).data).toMatchObject({
      geometry_source: 'traced',
      geometry_source_note: 'E2E: 도면 추출 선형으로 표시',
    });
    // 변경 묶음 하나(정거장 만들기 + 노선 고침)
    const last = (
      (await (await page.request.get(`${api}/v1/admin/changesets?limit=1`)).json()) as {
        items: { title: string; op_count: number }[];
      }
    ).items[0]!;
    expect(last.title).toContain('편집');
    expect(last.op_count).toBe(2);
  } finally {
    // 픽스처를 되돌린다
    const r1 = await page.request.put(`${api}/v1/admin/lines/${LINE}/stations`, { data: { items: [] } });
    expect(r1.ok(), await r1.text()).toBe(true);
    const cur = await lineOf();
    const r2 = await page.request.patch(`${api}/v1/admin/line/${LINE}`, {
      headers: { 'If-Match': String(cur.version) },
      data: { geometry_source: null, geometry_source_note: null },
    });
    expect(r2.ok(), await r2.text()).toBe(true);
  }
});

test('철도 노선 통합 편집: 정거장을 넣으면 개략 선형도 그 정거장을 지나게 함께 저장된다(끌 수 있음)', async ({
  page,
}) => {
  const api = process.env.E2E_API_URL;
  const LINE = 'line-fx-ext';
  type Geom = { kind: string; via_station_ids: string[] | null; geom: unknown } & Record<string, unknown>;
  const lineOf = async () =>
    (await (await page.request.get(`${api}/v1/admin/line/${LINE}`)).json()) as {
      version: number;
      data: { geometries: Geom[] };
    };
  const stationsOf = async () =>
    (
      (await (await page.request.get(`${api}/v1/admin/lines/${LINE}/stations`)).json()) as {
        items: ({ id: string; station_id: string } & Record<string, unknown>)[];
      }
    ).items;
  const before = await lineOf();
  const stopsBefore = await stationsOf();
  // 픽스처: 연장 구간 노선은 개략 선형(다→라) 하나
  expect(before.data.geometries).toHaveLength(1);
  expect(before.data.geometries[0]).toMatchObject({ kind: 'schematic', via_station_ids: ['stn-fx-c', 'stn-fx-d'] });
  expect(stopsBefore.map((x) => x.station_id)).not.toContain('stn-fx-e');
  try {
    await page.goto(`/map?tab=edit&target=line&line=${LINE}`);
    await expect(page.getByTestId('lm-line-summary')).toContainText('연장');
    await waitMapReady(page, 'current-stations');
    await page.evaluate(() =>
      (
        window as unknown as { __kraildexMap: { jumpTo(o: { center: Coord; zoom: number }): void } }
      ).__kraildexMap.jumpTo({ center: [127.05, 37.45], zoom: 11 }),
    );
    await waitMapReady(page, 'current-stations');
    await page.getByRole('button', { name: '지도에서 역 추가' }).click();
    await clickLngLat(page, 'line-map', [127.0, 37.4]);
    await expect(page.getByTestId('lm-add-message')).toContainText('stn-fx-e');
    await expect(page.getByTestId('line-edit-auto-shape')).toContainText('개략 선형도 정거장');
    await expect(page.getByTestId('line-edit-auto-shape').getByRole('checkbox')).toBeChecked();
    await page.getByTestId('line-edit-preview').click();
    // 정거장 하나 새로 + 노선(개략 선형) 고침
    await expect(page.getByTestId('line-edit-preview-result')).toContainText('새로 1');
    await expect(page.getByTestId('line-edit-preview-result')).toContainText('고침');
    await page.getByTestId('line-edit-save').click();
    await expect(toast(page, '저장했습니다')).toBeVisible();
    const after = await lineOf();
    expect(after.data.geometries[0]!.via_station_ids).toContain('stn-fx-e');
    // 정거장이 아닌 경유점(다 — 본선 쪽 끝)은 그대로 두고, 정거장은 노선 순서대로
    expect(after.data.geometries[0]!.via_station_ids).toEqual([
      'stn-fx-c',
      ...(await stationsOf()).map((x) => x.station_id).filter((id) => id !== 'stn-fx-c'),
    ]);
  } finally {
    const SKIP = [
      'seq',
      'line_id',
      'created_at',
      'updated_at',
      'deleted_at',
      'last_changeset_id',
      'station_name_ko',
      'station_kind',
      'station_geom',
      'borrowed_from_id',
    ];
    const keep = (await stationsOf())
      .filter((x) => x.station_id !== 'stn-fx-e')
      .map((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !SKIP.includes(k))));
    const r1 = await page.request.put(`${api}/v1/admin/lines/${LINE}/stations`, { data: { items: keep } });
    expect(r1.ok(), await r1.text()).toBe(true);
    const cur = await lineOf();
    const g = before.data.geometries[0]!;
    const r2 = await page.request.patch(`${api}/v1/admin/line/${LINE}`, {
      headers: { 'If-Match': String(cur.version) },
      data: {
        geometries: [
          {
            kind: g.kind,
            via_station_ids: g.via_station_ids,
            geom: g.geom ?? null,
            accuracy_m: g.accuracy_m ?? null,
            method_note: g.method_note ?? null,
            source_id: g.source_id,
            note: g.note ?? null,
          },
        ],
      },
    });
    expect(r2.ok(), await r2.text()).toBe(true);
  }
});

test('철도 노선 통합 편집: 정거장 서랍에서 주소·좌표 메모를 담아 다른 변경과 함께 저장한다(역 그룹 대상에서도 같은 서랍)', async ({
  page,
}) => {
  const api = process.env.E2E_API_URL;
  const STOP = 'ls-fx-two--fx-a';
  const stopOf = async () =>
    (await (await page.request.get(`${api}/v1/admin/line_station/${STOP}`)).json()) as {
      version: number;
      data: { address_road: string | null; coord_note: string | null; km: number | null };
    };
  const before = await stopOf();
  try {
    await page.goto('/map?tab=edit&target=line&line=line-fx-two');
    await expect(page.getByTestId('lm-line-summary')).toContainText('시험 2호선');
    const row = page.getByTestId('lm-row').first();
    await row.getByTestId('lm-stop-open').click();
    const drawer = page.getByTestId('stop-drawer');
    await expect(drawer).toContainText(STOP);
    await expect(drawer.getByTestId('stop-drawer-put')).toBeDisabled();
    await drawer.getByLabel('도로명주소').fill('시험특별시 서랍로 7');
    await drawer.getByLabel('좌표 메모').fill('E2E 서랍');
    await drawer.getByTestId('stop-drawer-put').click();
    await expect(drawer).toHaveCount(0);
    await expect(page.getByTestId('line-edit-count')).toHaveText('바뀐 것 1');
    expect((await stopOf()).data.address_road).toBe(before.data.address_road);
    // 같은 정거장의 km 도 고친다 → 저장하면 한 op 로 합쳐진다
    await row.getByLabel('km').fill('0.7');
    await expect(page.getByTestId('line-edit-count')).toHaveText('바뀐 것 2');
    await page.getByTestId('line-edit-preview').click();
    await expect(page.getByTestId('line-edit-preview-result')).toContainText('고침 1');
    await page.getByTestId('line-edit-save').click();
    await expect(toast(page, '저장했습니다')).toBeVisible();
    expect((await stopOf()).data).toMatchObject({
      address_road: '시험특별시 서랍로 7',
      coord_note: 'E2E 서랍',
      km: 0.7,
    });

    // 역 그룹 대상에서 같은 서랍 — 고른 노선의 정거장이 아니면 바로 저장
    await page.goto('/map?tab=edit&station=stn-fx-a');
    await expect(page.getByTestId('map-selected-station')).toBeVisible();
    await page.getByTestId('edit-stop-open').click();
    await expect(page.getByTestId('stop-drawer')).toBeVisible();
    await expect(page.getByTestId('stop-drawer').getByTestId('stop-drawer-save')).toBeDisabled();
    await page.getByTestId('stop-drawer').getByRole('button', { name: '서랍 닫기' }).click();
    await expect(page.getByTestId('stop-drawer')).toHaveCount(0);
  } finally {
    const cur = await stopOf();
    const r = await page.request.patch(`${api}/v1/admin/line_station/${STOP}`, {
      headers: { 'If-Match': String(cur.version) },
      data: { address_road: before.data.address_road, coord_note: before.data.coord_note, km: before.data.km },
    });
    expect(r.ok(), await r.text()).toBe(true);
  }
});
