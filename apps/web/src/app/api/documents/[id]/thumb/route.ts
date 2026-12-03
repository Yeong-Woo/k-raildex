/**
 * 공개 그림 축소판 중계(품질 검토 P-11). 공개 API `/v1/public/documents/:id/thumb` 를 그대로 넘긴다(WebP, ETag, 하루 캐시).
 * 그림이 아니거나 공개 대상이 아니면 API 가 404.
 */
import { API_BASE, apiHeaders } from '@/lib/api';

const PASS = ['content-type', 'content-length', 'etag', 'cache-control', 'x-license-class', 'x-content-type-options'];

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('잘못된 원문 id', { status: 400 });
  const w = Number(new URL(req.url).searchParams.get('w') ?? 960);
  const width = Number.isInteger(w) && w >= 160 && w <= 1600 ? w : 960;
  const inm = req.headers.get('if-none-match');
  const res = await fetch(`${API_BASE}/v1/public/documents/${id}/thumb?w=${width}`, {
    headers: apiHeaders(inm ? { 'if-none-match': inm, accept: '*/*' } : { accept: '*/*' }),
    cache: 'no-store',
  });
  if (res.status === 404) return new Response('공개 그림이 없습니다', { status: 404 });
  const headers = new Headers();
  for (const h of PASS) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(res.status === 304 ? null : res.body, { status: res.status, headers });
}
