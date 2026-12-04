/** 저작권·라이선스(`/copyright/`, NFR-WEB-005) — 2026-12-04 사이트 소개에서 나눔 */
import type { Metadata } from 'next';
import { SITE_CONTACT_EMAIL, SITE_COPYRIGHT, pageMeta } from '@/lib/site';
import { paths } from '@/lib/urls';

export const metadata: Metadata = pageMeta(
  '저작권·라이선스',
  '한국철도도감의 저작권 표시와 원자료 권리, 공공누리·OpenStreetMap·배경 지도·글꼴 라이선스.',
  '/copyright/',
);

export default function CopyrightPage() {
  return (
    <div className="container" style={{ paddingBottom: 'var(--kr-space-12)', maxWidth: '52rem' }}>
      <div className="page-head">
        <h1>저작권·라이선스</h1>
        <p className="lead">{SITE_COPYRIGHT}</p>
      </div>
      <div className="doc-text">
        <h2 id="copyright">저작권</h2>
        <ul>
          <li>
            <b>이 사이트의 글·구성·정리한 자료</b>: {SITE_COPYRIGHT} 각 사실 값의 근거가 된 원자료의 권리는 그 출처
            기관에 있습니다.
          </li>
          <li>
            <b>철도 운영기관·관계 기관의 명칭, 노선 이름·노선색, 공식 노선도</b>: 각 권리자에게 있습니다. 공식 노선도는
            게시 조건이 허락하는 것만 원본 그대로 싣고, 나머지는 원본 링크만 둡니다.
          </li>
          <li>
            권리자의 요청이 있으면 해당 자료를 고치거나 내립니다. <a href={paths.contact()}>문의(Contact Us)</a>의 메일
            주소({SITE_CONTACT_EMAIL})로 알려 주세요.
          </li>
        </ul>
        <h2 id="licenses">라이선스</h2>
        <ul>
          <li>
            <b>공공누리</b>: 공공기관 저작물은 각 출처의 공공누리 유형에 따라 출처를 표시합니다. 제4유형 원문은 변경
            없이 비상업 조건으로만 제공합니다.
          </li>
          <li>
            <b>OpenStreetMap</b>: 지도 선형 일부는 © OpenStreetMap 기여자, ODbL 을 따릅니다. OSM 자료는 자체 데이터와
            분리해 지도에만 씁니다.
          </li>
          <li>
            <b>배경 지도</b>: VWorld(국토교통부). 쓸 수 없을 때는 OpenStreetMap 표준 타일.
          </li>
          <li>
            <b>글꼴</b>: Pretendard(SIL Open Font License 1.1), 사이트에서 직접 제공합니다(외부 글꼴 서버 없음).
          </li>
        </ul>
        <p>
          출처별 조건과 원문 내려받기는 <a href={paths.sources()}>출처·라이선스</a>에 모았습니다.
        </p>
        <p>
          권리자의 게시 중단·수정 요청은 <a href={paths.contact()}>문의(Contact Us)</a>({SITE_CONTACT_EMAIL})로
          받습니다.
        </p>
      </div>
    </div>
  );
}
