/** 머리·바닥(모든 페이지 공통). 비상업·비공식 고지, 출처·라이선스 문구(NFR-WEB-004), 저작권 표시는 바닥에 늘 보인다 */
import { BrandMark } from '@k-raildex/ui/brand';
import { SITE_COPYRIGHT, SITE_NAME } from '@/lib/site';
import { paths } from '@/lib/urls';
import { NavLinks, type NavItem } from './nav-links';
import { ThemeToggle } from './theme-toggle';

const NAV: NavItem[] = [
  { href: paths.lines(), label: '철도 노선', match: '/lines/' },
  { href: paths.services(), label: '운행 노선', match: '/services/' },
  { href: paths.stations(), label: '정거장', match: '/stations/' },
  { href: paths.plans(), label: '계획', match: '/plans/' },
  { href: paths.map(), label: '지도', match: '/map/' },
  { href: paths.timeline(), label: '연표', match: '/timeline/' },
];

export function SiteHeader() {
  return (
    <header className="site-header">
      <div className="in">
        <a className="brand" href="/">
          <BrandMark size={28} />
          <span>한국철도도감</span>
        </a>
        <NavLinks items={NAV} />
        <div className="header-tools">
          <form
            className="search-btn header-search"
            action={paths.search()}
            method="get"
            role="search"
            aria-label="사이트 검색"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <label htmlFor="site-q" className="sr-only">
              역·철도 노선·계획 검색
            </label>
            <input id="site-q" name="q" type="search" placeholder="역·철도 노선·계획 검색" autoComplete="off" />
          </form>
          <a className="btn icon header-search-link" href={paths.search()} aria-label="검색">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </a>
          <a className="btn" href={paths.futureMap()} aria-label="미래 지도">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14" />
            </svg>
            <span className="label">미래 지도</span>
          </a>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

export function SiteFooter({ dataVersion }: { dataVersion: number | null }) {
  return (
    <footer className="site-footer">
      <div className="container in">
        <div className="footer-about">
          <strong className="footer-brand">{SITE_NAME}(K-Raildex)</strong>
          <span>비공식 철도 팬 사이트 · 철도 운영기관·관계 기관과 관련 없음 · 비상업 · 광고 없음</span>
          {dataVersion != null ? <span className="num">데이터 판 #{dataVersion}</span> : null}
        </div>
        <nav aria-label="둘러보기" className="footer-col">
          <span className="footer-head">둘러보기</span>
          <a href={paths.upcoming()}>개통 예정</a>
          <a href={paths.closed()}>폐선·폐역</a>
          <a href={paths.trains()}>열차번호</a>
          <a href={paths.trainClasses()}>열차 등급</a>
          <a href={paths.transferCenters()}>환승센터</a>
          <a href={paths.routeMaps()}>공식 노선도</a>
          <a href={paths.terms()}>용어</a>
        </nav>
        <nav aria-label="사이트" className="footer-col">
          <span className="footer-head">사이트</span>
          <a href={paths.about()}>사이트 소개</a>
          <a href={paths.copyright()}>저작권·라이선스</a>
          <a href={paths.sources()}>출처</a>
          <a href={paths.contact()}>문의(Contact Us)</a>
          <a href="/changes.xml">변경 기록(Atom)</a>
        </nav>
        <div className="footer-legal">
          <span className="copyright">{SITE_COPYRIGHT}</span>
          <span>
            철도 노선 이름·노선색·노선도 등의 권리는 각 권리자에게 있습니다 · 공공누리 저작물은 출처 표시 · 지도 선형
            일부 © OpenStreetMap 기여자(ODbL)
          </span>
        </div>
      </div>
    </footer>
  );
}
