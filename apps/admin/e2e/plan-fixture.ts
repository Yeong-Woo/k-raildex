/** e2e 준비: 노선 단위 계획 사업 + 그 상위 계획 반영 항목(plan_item, 0009 PL)을 한 변경 묶음으로 만들고 승인한다(V-H04) */
import type { APIResponse, Page } from '@playwright/test';

export async function createPlanWithItem(
  page: Page,
  api: string,
  plan: Record<string, unknown> & { id: string },
  program = 'pp-fx-national-rail-4',
): Promise<APIResponse> {
  const item = {
    id: `pi-e2e-${plan.id.replace(/^plan-/, '')}`,
    program_id: program,
    class: 'new',
    source_id: 'src-fixture-notice',
    checked_at: '2026-01-01',
    plans: [{ plan_id: plan.id }],
  };
  const cs = await page.request.post(`${api}/v1/admin/changesets`, {
    data: {
      title: `e2e 준비: ${plan.id}`,
      ops: [
        { op: 'create', entity_type: 'plan', data: plan },
        { op: 'create', entity_type: 'plan_item', data: item },
      ],
    },
  });
  if (!cs.ok()) return cs;
  const body = (await cs.json()) as { data?: { id: string }; id?: string };
  const id = body.data?.id ?? body.id;
  return page.request.post(`${api}/v1/admin/changesets/${id}/approve`, { data: {} });
}
