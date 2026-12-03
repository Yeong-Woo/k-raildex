import type { NextConfig } from 'next';

/**
 * 공개 사이트(docs/spec/06-public-web.md). 데이터는 요청 때 서버가 공개 API(/v1/public/*)에서 받는다 — 데이터가 바뀌어도 다시 빌드하지 않는다(FR-WEB-001).
 * - 끝 '/' 를 유지한다(FR-WEB-004, 기존 URL).
 * - HTML 캐시 헤더(FR-WEB-003): 엣지(Cloudflare) 30초 + stale-while-revalidate. 데이터 fetch 캐시는 src/lib/api.ts(30초·태그).
 * - 모노레포: 워크스페이스 패키지(TS 원본)를 그대로 변환한다. standalone 출력은 docker/web.Dockerfile 이 쓴다.
 */
const allowedDevOrigins = [
  ...new Set(
    ['127.0.0.1', 'localhost', ...(process.env.DEV_ALLOWED_ORIGINS ?? '').split(',')]
      .map((s) => s.trim())
      .filter(Boolean),
  ),
];

/**
 * 보안 응답 머리말(품질 검토 P-13, 2026-12-03 — 코드에서 넣기로 결정).
 * - HSTS: https 전용(Cloudflare 가 http → https 로 넘긴다). includeSubDomains 는 admin.k-raildex.com 도 https 라 문제없다.
 * - X-Frame-Options + frame-ancestors: 다른 사이트의 틀 안에 넣지 못하게.
 * - CSP 는 지도 타일·바탕 지도(VWorld·OSM)·원문 내려받기 등 바깥 주소가 많아 **Report-Only** 로 먼저 낸다.
 *   2026-12-03 브라우저 점검: 남는 위반은 지도(MapLibre)가 쓰는 문자열 평가(eval) 하나다. 강제로 바꾸려면 `'unsafe-eval'` 을
 *   허용해야 해 얻는 것이 작다 — 지도 쪽을 CSP 빌드로 바꾸기 전까지 Report-Only 로 둔다(todo-qa-261203 P-13).
 */
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  // Cloudflare Web Analytics 스크립트(Cloudflare 가 자동 삽입) — 쿠키·지문 없는 집계형이라 "추적 없음" 원칙의 예외로 둔다
  // (2026-12-03 사용자 결정, docs/spec/01-overview.md C-7). 측정값은 connect-src 의 https: 로 나간다
  "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https:",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');
const SECURITY_HEADERS = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy-Report-Only', value: CSP_REPORT_ONLY },
];

/** HTML 응답 캐시(FR-WEB-003, Q52 A: 쓰기 반영 30초 이내). 정적 파일(/_next)·Route Handler(/api)는 제외 */
export const HTML_CACHE_CONTROL = 'public, s-maxage=30, stale-while-revalidate=300';

const config: NextConfig = {
  output: 'standalone',
  trailingSlash: true,
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@k-raildex/contracts', '@k-raildex/ui', '@k-raildex/map'],
  outputFileTracingRoot: new URL('../..', import.meta.url).pathname,
  // 미래 지도 MapLibre 워커(Route Handler /api/map/worker/ 가 파일을 그대로 읽는다)
  outputFileTracingIncludes: { '/api/map/worker': ['./node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'] },
  images: { unoptimized: true },
  allowedDevOrigins,
  // next dev 가 저장소에 AGENTS.md 를 만들지 않게(규칙은 루트 CLAUDE.md)
  agentRules: false,
  // 기존 사이트의 /favicon.svg 와 브라우저 기본 /favicon.ico → 앱 아이콘(src/app/icon.svg). WP 7.6 크롤·Lighthouse 콘솔 404
  async redirects() {
    return [
      { source: '/favicon.svg', destination: '/icon.svg', statusCode: 301 },
      { source: '/favicon.ico', destination: '/icon.svg', statusCode: 301 },
      // 2026-07-01 전라남도·광주광역시 → 전남광주통합특별시(0050)
      {
        source: '/stations/region/:slug(gwangju|jeonnam)/',
        destination: '/stations/region/jeonnam-gwangju/',
        statusCode: 301,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path((?!_next/|api/).*)',
        headers: [
          { key: 'Cache-Control', value: HTML_CACHE_CONTROL },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          ...SECURITY_HEADERS,
        ],
      },
    ];
  },
};

export default config;
