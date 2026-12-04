import { expect, test } from './fixtures';

test('계획 사업 목록 [표로 보기] — 엑셀식 표와 내려받기 단추', async ({ page }) => {
  await page.goto('/data/plan');
  await page.getByTestId('plan-sheet-toggle').click();
  const grid = page.getByTestId('plan-sheet-grid');
  await expect(grid).toBeVisible();
  await expect(grid.getByRole('button', { name: 'xlsx 내려받기' })).toBeVisible();
  await expect(grid.getByRole('button', { name: 'csv 내려받기' })).toBeVisible();
  await expect(page.getByTestId('filter-multi-plan_program')).toBeVisible();
});

test('상위 계획 상세 — [추진방향]·[반영 항목] 탭', async ({ page }) => {
  await page.goto('/data/plan-program');
  await page.locator('tbody a').first().click();
  await page.getByRole('tab', { name: /^추진방향/ }).click();
  await expect(page.getByTestId('plan-directions-editor')).toBeVisible();
  await page.getByRole('tab', { name: '반영 항목' }).click();
  await expect(page.getByTestId('plan-items-sheet')).toBeVisible();
  await expect(page.getByTestId('sheet-save')).toBeDisabled();
});
