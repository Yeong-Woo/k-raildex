/** 표 내려받기: 관리 API 가 xlsx·csv 를 만들어 준다(POST /v1/admin/plan-sheet/export — 브라우저에 큰 라이브러리를 싣지 않는다) */
import type { AdminSheetExport } from '@k-raildex/contracts';
import { ApiError, type ApiErrorBody } from '../lib/api';

/** Content-Disposition 의 filename*(UTF-8) 또는 filename */
export function dispositionName(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star?.[1]) return decodeURIComponent(star[1]);
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1] ? decodeURIComponent(plain[1]) : null;
}

export async function downloadSheet(payload: AdminSheetExport): Promise<void> {
  const res = await fetch('/v1/admin/plan-sheet/export', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let body: ApiErrorBody = { code: `http_${res.status}`, message: res.statusText };
    try {
      const j = (await res.json()) as { error?: ApiErrorBody };
      if (j.error) body = j.error;
    } catch {
      /* 본문 없음 */
    }
    throw new ApiError(res.status, body);
  }
  const blob = await res.blob();
  const name = dispositionName(res.headers.get('content-disposition')) ?? `${payload.filename}.${payload.format}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
