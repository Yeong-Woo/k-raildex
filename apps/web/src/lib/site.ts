/** 사이트 공통 상수·메타데이터 도우미 */
import type { Metadata } from 'next';

export const SITE_NAME = '한국철도도감';

/** 비공식 고지(소개·첫 방문 안내·바닥 공용 문구) */
export const SITE_DISCLAIMER =
  '이 사이트는 비공식 철도 팬 사이트입니다. 한국철도공사(코레일)·SR 등 대한민국 철도 운영기관과 국토교통부·국가철도공단 등 관계 기관과 아무 관련이 없습니다.';
export const SITE_HOBBY_NOTE =
  '개발자 한 사람이 취미로 만들고 있는 사이트입니다. 아직 만드는 중이라 빠지거나 틀린 정보가 있을 수 있으니, 중요한 일정·운행 정보는 각 운영기관의 공식 안내를 확인해 주세요.';
/** 문의(Contact Us) 메일 — 건의사항·오류 제보(2026-12-04 사용자 지정). 사이트는 메일을 보내지 않고 방문자의 메일 앱을 연다 */
export const SITE_CONTACT_EMAIL = 'k.raildex.contact@gmail.com';

/** 저작권 표시(바닥). 첫 공개 연도 2026 */
export const SITE_COPYRIGHT = `© 2026 ${SITE_NAME}(K-Raildex). All rights reserved.`;

/** 링크 공유 이미지(app/opengraph-image.png — scripts/brand-images.mjs 로 만든다). 페이지별 openGraph 가 루트 것을 통째로 바꾸므로 여기서 늘 넣는다 */
export const OG_IMAGE = {
  url: '/opengraph-image.png',
  width: 1200,
  height: 630,
  alt: `${SITE_NAME}(K-Raildex) — 대한민국 철도의 지금과 앞으로`,
};

/** 정규 주소 기준(canonical·OpenGraph). SITE_URL 이 없으면 로컬 개발 주소 */
export function siteUrl(): string {
  return (process.env.SITE_URL || 'http://127.0.0.1:5303').replace(/\/+$/, '');
}

/** 페이지 메타데이터: 제목·설명·canonical(끝 '/' 유지)·OpenGraph */
export function pageMeta(title: string, description: string, path: string): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path, types: { 'application/atom+xml': '/changes.xml' } },
    openGraph: {
      title,
      description,
      url: path,
      siteName: SITE_NAME,
      locale: 'ko_KR',
      type: 'website',
      images: [OG_IMAGE],
    },
    twitter: { card: 'summary_large_image', images: [OG_IMAGE.url] },
  };
}

/** 설명문을 메타데이터 길이(약 160자)로 */
export function clip(text: string, n = 160): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}
