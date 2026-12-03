import { expect, removeEntity, test, toast } from './fixtures';

// 정거장 표 편집은 지도 편집 → 철도 노선 → [정거장 표](통합 편집 2단계, 2026-12-03). 저장은 지도 위 [저장] 하나
const TABLE = (line: string) => `/map?tab=edit&target=line&mode=table&line=${line}`;

test('노선 정거장 순서를 바꿔 저장하면 유지된다', async ({ page }) => {
  await page.goto(TABLE('line-fx-one'));
  await expect(page.getByTestId('edit-line-mode-table')).toHaveAttribute('aria-pressed', 'true');
  const names = page.getByTestId('ls-station-name');
  // 시험 1호선: 가·나·다(연장 정거장 라는 연장 구간 노선 line-fx-ext 에, LG-3)
  await expect(names).toHaveText(['가', '나', '다']);

  const first = page.getByTestId('ls-row').first();
  await first.getByRole('button', { name: '아래로' }).click();
  await expect(names).toHaveText(['나', '가', '다']);

  // km 역행 경고(V-S04 미리 보기)
  const rows = page.getByTestId('ls-row');
  await rows.nth(0).getByLabel('km').fill('5');
  await rows.nth(1).getByLabel('km').fill('3');
  await rows.nth(2).getByLabel('km').fill('8');
  await expect(page.getByText(/km 역행 1곳/)).toBeVisible();
  await rows.nth(1).getByLabel('km').fill('6');
  await expect(page.getByText(/km 역행/)).toHaveCount(0);

  // 구간 일괄 상태: 2~3번 행 선택(shift) → 공사 중
  await rows.nth(1).getByLabel('2번 행 선택').click();
  await rows
    .nth(2)
    .getByLabel('3번 행 선택')
    .click({ modifiers: ['Shift'] });
  await page.getByLabel('일괄 상태').selectOption('under_construction');
  await page.getByRole('button', { name: '선택 범위 상태 바꾸기' }).click();
  await expect(rows.nth(2).getByLabel('노선별 상태')).toHaveValue('under_construction');

  await expect(page.getByTestId('line-edit-count')).toHaveText('바뀐 것 1');
  await page.getByTestId('line-edit-save').click();
  await expect(toast(page, '저장했습니다')).toBeVisible();

  await page.reload();
  await expect(names).toHaveText(['나', '가', '다']);
  await expect(page.getByTestId('ls-row').nth(2).getByLabel('노선별 상태')).toHaveValue('under_construction');
  await expect(page.getByTestId('ls-row').nth(0).getByLabel('km')).toHaveValue('5');
});

test('역 상세 [노선별] 탭에 정거장 카드와 계산된 상태가 나온다', async ({ page }) => {
  await page.goto('/data/station/stn-fx-a?tab=line-stations');
  await expect(page.getByTestId('line-station-card')).toHaveCount(2);
  await expect(page.getByTestId('station-derived')).toContainText('운영 중');
});

test('역 상세 [노선별] 탭: 카드에서 정거장 값을 바로 고친다(U-7·U-15)', async ({ page }) => {
  await page.goto('/data/station/stn-fx-a?tab=line-stations');
  // 카드는 정거장마다 따로 불러온다 — 둘 다 뜬 뒤에 첫 카드를 잡는다(먼저 뜬 카드가 첫째가 아닐 수 있다)
  await expect(page.getByTestId('line-station-card')).toHaveCount(2);
  const card = page.getByTestId('line-station-card').first();
  await card.getByTestId('ls-inline-edit').click();
  const editor = card.getByTestId('ls-inline-editor');
  await expect(editor).toBeVisible();
  await expect(card.getByTestId('ls-inline-save')).toBeDisabled();
  await editor.getByLabel('역번호', { exact: true }).fill('E2E9');
  await card.getByTestId('ls-inline-save').click();
  await expect(toast(page, '저장했습니다')).toBeVisible();
  await expect(page.getByTestId('ls-inline-editor')).toHaveCount(0);
  await expect(page.getByTestId('line-station-card').first()).toContainText('E2E9');
});

test('노선 정거장 순서: 새 역 그룹을 만들어 고른 행 뒤에 넣고 저장한다(폐선 노선 등)', async ({ page }) => {
  const api = process.env.E2E_API_URL;
  await page.goto(TABLE('line-fx-two'));
  const rows = page.getByTestId('ls-row');
  await expect(rows.first()).toBeVisible();
  const before = await page.getByTestId('ls-station-name').allInnerTexts();
  expect(before.length).toBeGreaterThan(1);
  await rows.nth(0).getByLabel('1번 행 선택').click();
  await expect(page.getByTestId('add-where')).toContainText('1번째 역 뒤에');
  await page.getByTestId('new-station-open').click();
  const dlg = page.getByTestId('new-station-dialog');
  await dlg.getByLabel('이름').fill('옛역');
  await dlg.getByLabel('역 그룹 id').fill('stn-e2e-old');
  await dlg.getByLabel('이 노선에서의 상태(정거장)').selectOption('closed');
  await page.getByTestId('new-station-create').click();
  await expect(toast(page, '역 그룹 옛역 를 만들었습니다')).toBeVisible();
  await expect(page.getByTestId('ls-station-name')).toHaveText([before[0]!, '옛역', ...before.slice(1)]);
  await expect(page.getByTestId('line-edit-count')).toHaveText('바뀐 것 1');
  await page.getByTestId('line-edit-save').click();
  await expect(toast(page, '저장했습니다')).toBeVisible();
  const st = await (await page.request.get(`${api}/v1/admin/station/stn-e2e-old`)).json();
  expect(st.data.sources.length).toBeGreaterThan(0);
  const list = await (await page.request.get(`${api}/v1/admin/lines/line-fx-two/stations`)).json();
  const mine = list.items.find((i: { station_id: string }) => i.station_id === 'stn-e2e-old');
  expect(mine).toMatchObject({ seq: 2, status: 'closed' });
  // 정리
  await removeEntity(page, 'line-station', mine.id);
  await removeEntity(page, 'station', 'stn-e2e-old');
});

test('노선 상세 [정거장 순서] 탭은 읽기 전용 — [지도 편집에서 고치기]로 정거장 표를 연다', async ({ page }) => {
  await page.goto('/data/line/line-fx-two?tab=stations');
  await expect(page.getByTestId('ls-readonly')).toBeVisible();
  await expect(page.getByTestId('ls-row').first().getByLabel('km')).toBeDisabled();
  await expect(page.getByRole('button', { name: '정거장 순서 저장' })).toHaveCount(0);
  await page.getByTestId('ls-edit-in-map').click();
  await expect(page).toHaveURL(/target=line/);
  await expect(page).toHaveURL(/mode=table/);
  await expect(page).toHaveURL(/line=line-fx-two/);
  await expect(page.getByTestId('line-table-panel').getByTestId('ls-row').first().getByLabel('km')).toBeEnabled();
});
