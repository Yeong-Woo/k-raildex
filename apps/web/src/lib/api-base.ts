/** 공개 API 주소·인증 머리(서버 전용 — proxy·Route Handler·lib/api.ts 가 함께 쓴다). 브라우저 번들에 넣지 않는다 */
export const API_BASE = (process.env.PUBLIC_API_URL || 'http://127.0.0.1:5101').replace(/\/+$/, '');

export function apiHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = process.env.WEB_API_TOKEN;
  return { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra };
}

/** 공개 API 응답을 브라우저로 넘긴다(지도 GeoJSON 중계) — 본문은 그대로, ETag·Cache-Control·판 번호 머리만 옮긴다 */
export function relayResponse(res: Response): Response {
  const headers = new Headers({
    'cache-control': res.headers.get('cache-control') ?? 'public, max-age=30, stale-while-revalidate=600',
    'x-content-type-options': 'nosniff',
  });
  for (const h of ['content-type', 'etag', 'x-data-version']) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(res.status === 304 ? null : res.body, { status: res.status, headers });
}
