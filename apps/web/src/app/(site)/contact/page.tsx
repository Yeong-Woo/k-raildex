/** 문의(Contact Us, `/contact/`) — 건의사항·오류 제보 메일 양식(2026-12-04). 사이트는 메일을 보내지 않고 방문자의 메일 앱을 연다 */
import type { Metadata } from 'next';
import { SITE_CONTACT_EMAIL, pageMeta } from '@/lib/site';
import { contactMailto, contactTemplate, paths, type ContactKind } from '@/lib/urls';

export const metadata: Metadata = pageMeta(
  '문의(Contact Us)',
  '한국철도도감에 건의사항·오류 제보를 메일로 보내는 방법과 메일 양식.',
  '/contact/',
);

const KINDS: readonly { kind: ContactKind; title: string; lead: string; button: string }[] = [
  {
    kind: 'error',
    title: '오류 제보',
    lead: '틀린 값·빠진 정보를 알려 주세요. 근거(공식 출처 링크·문서 이름·쪽)를 함께 보내 주시면 빨리 고칠 수 있습니다. 각 페이지 출처 절의 "오류 제보"를 누르면 그 페이지 이름·주소가 채워진 양식이 열립니다.',
    button: '오류 제보 메일 쓰기',
  },
  {
    kind: 'suggestion',
    title: '건의사항',
    lead: '더 있었으면 하는 자료·기능, 고쳤으면 하는 점을 알려 주세요.',
    button: '건의사항 메일 쓰기',
  },
];

export default function ContactPage() {
  return (
    <div className="container" style={{ paddingBottom: 'var(--kr-space-12)', maxWidth: '52rem' }}>
      <div className="page-head">
        <h1>문의(Contact Us)</h1>
        <p className="lead">
          건의사항과 오류 제보는 메일로 받습니다:{' '}
          <a href={`mailto:${SITE_CONTACT_EMAIL}`}>
            <b>{SITE_CONTACT_EMAIL}</b>
          </a>
        </p>
      </div>
      <div className="doc-text">
        <p>
          아래 단추를 누르면 쓰시는 메일 앱이 양식이 채워진 채로 열립니다. 메일 앱이 열리지 않으면(웹메일을 쓰는 경우
          등) 양식을 복사해 위 주소로 보내 주세요. 개인이 취미로 운영하는 사이트라 답장이 늦을 수 있습니다.
        </p>
        {KINDS.map((k) => {
          const t = contactTemplate(k.kind);
          return (
            <section key={k.kind} id={k.kind} className="contact-kind">
              <h2>{k.title}</h2>
              <p>{k.lead}</p>
              <p>
                <a className="btn" href={contactMailto(SITE_CONTACT_EMAIL, k.kind)}>
                  {k.button}
                </a>
              </p>
              <details>
                <summary>메일 양식 보기</summary>
                <p>
                  제목: <code>{t.subject}</code>
                </p>
                <pre className="contact-template">{t.body}</pre>
              </details>
            </section>
          );
        })}
        <h2 id="privacy">보내 주신 메일</h2>
        <ul>
          <li>메일 주소와 내용은 답장과 자료 수정에만 씁니다. 다른 곳에 공개하거나 넘기지 않습니다.</li>
          <li>
            제보로 고친 값에는 제보 메일이 아니라 확인한 공식 출처를 붙입니다(<a href={paths.about()}>사이트 소개</a>의
            원칙).
          </li>
          <li>권리자의 게시 중단 요청도 이 주소로 받습니다.</li>
        </ul>
      </div>
    </div>
  );
}
