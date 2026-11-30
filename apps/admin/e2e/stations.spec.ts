import { expect, pickRef, test, toast } from './fixtures';

const ID = `stn-e2e-${Date.now().toString(36)}`;
const NAME = `이투이역${Date.now().toString(36).slice(-3)}`;

test.describe.serial('역 만들기 → 목록 → 삭제 → 휴지통 복구', () => {
  test('역을 만들면 목록에 나온다', async ({ page }) => {
    await page.goto('/data/station/new');
    await page.locator('#f-id').fill(ID);
    await page.locator('#f-name_ko').fill(NAME);
    const sources = page.locator('div:has(> label[for="f-sources"])');
    await sources.getByRole('button', { name: '항목 추가' }).click();
    await pickRef(page, sources, '시험', /시험용 고시/);
    await page.getByRole('button', { name: '만들기', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: '저장', exact: true }).click();
    await expect(toast(page, '저장했습니다')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/data/station/${ID}`));

    await page.goto(`/data/station?q=${encodeURIComponent(NAME)}`);
    await expect(page.getByRole('link', { name: NAME })).toBeVisible();
  });

  test('참조 없는 역 삭제 → 휴지통 → 복구', async ({ page }) => {
    await page.goto(`/data/station/${ID}`);
    page.once('dialog', (d) => void d.accept('E2E 삭제'));
    await page
      .locator('button')
      .filter({ hasText: /^삭제$/ })
      .click();
    await expect(toast(page, '휴지통으로 옮겼습니다')).toBeVisible();
    await expect(page.getByText('휴지통', { exact: true }).first()).toBeVisible();

    await page.goto('/trash');
    const row = page.locator('tr').filter({ hasText: NAME });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: '복구' }).click();
    await expect(toast(page, '복구했습니다')).toBeVisible();
    await expect(row).toHaveCount(0);

    await page.goto(`/data/station/${ID}`);
    await expect(page.locator('button').filter({ hasText: /^삭제$/ })).toBeVisible();
  });
});

test('참조가 있는 노선은 삭제가 거부되고 오류 토스트가 뜬다', async ({ page }) => {
  await page.goto('/data/line/line-fx-one');
  page.once('dialog', (d) => void d.accept('E2E 삭제 시도'));
  await page
    .locator('button')
    .filter({ hasText: /^삭제$/ })
    .click();
  await expect(toast(page, /참조/)).toBeVisible();
  await page.reload();
  await expect(page.locator('button').filter({ hasText: /^삭제$/ })).toBeVisible();
});

test('노선 흡수(LG.7): 연장 구간 노선 상세 [본 노선에 합치기] → 미리 보기 → 사유 → 합치면 정거장이 본 노선 규칙의 id 로 옮겨진다', async ({
  page,
}) => {
  const api = process.env.E2E_API_URL;
  const SRC = [{ source_id: 'src-fixture-notice' }];
  const ok = async (r: { ok(): boolean; text(): Promise<string> }) => expect(r.ok(), await r.text()).toBe(true);
  await ok(
    await page.request.post(`${api}/v1/admin/plan`, {
      data: {
        id: 'plan-e2e-merge',
        name_ko: '시험 2호선 연장',
        refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', source_id: 'src-fixture-notice' }],
        stage_events: [
          { stage: 'construction', date: { value: '2024', precision: 'year' }, source_id: 'src-fixture-notice' },
        ],
        checked_at: '2026-11-30',
        sources: SRC,
      },
    }),
  );
  const plan = await (await page.request.get(`${api}/v1/admin/plan/plan-e2e-merge`)).json();
  await ok(
    await page.request.post(`${api}/v1/admin/plans/plan-e2e-merge/lines`, {
      data: {
        plan_version: plan.version,
        line: {
          id: 'line-e2e-seg',
          name_ko: '시험 2호선 연장',
          category: 'conventional',
          rail_class: 'conventional',
          status: 'under_construction',
          parent_line_id: 'line-fx-two',
        },
        link: { role: 'extends' },
      },
    }),
  );
  await ok(
    await page.request.put(`${api}/v1/admin/lines/line-e2e-seg/stations`, {
      data: { items: [{ station_id: 'stn-fx-c', status: 'under_construction' }] },
    }),
  );

  await page.goto('/data/line/line-e2e-seg');
  await page.getByTestId('merge-line-open').click();
  const pv = page.getByTestId('merge-line-preview');
  await expect(pv).toContainText('ls-fx-two--fx-c');
  await expect(page.getByTestId('merge-line-apply')).toBeDisabled();
  await page.getByLabel(/^사유/).fill('시험: 개통으로 본선에 합침');
  await page.getByTestId('merge-line-apply').click();
  await expect(page).toHaveURL(/\/data\/line\/line-fx-two/);
  const ls = await (await page.request.get(`${api}/v1/admin/line_station/ls-fx-two--fx-c`)).json();
  expect(ls.data).toMatchObject({ line_id: 'line-fx-two', station_id: 'stn-fx-c' });
  const p2 = await (await page.request.get(`${api}/v1/admin/plan/plan-e2e-merge`)).json();
  expect(p2.data.lines).toEqual([expect.objectContaining({ line_id: 'line-fx-two', role: 'extends' })]);
});
