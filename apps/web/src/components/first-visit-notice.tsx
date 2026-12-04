'use client';
/**
 * 첫 방문 안내 팝업 — 비공식 팬 사이트·취미 개발 고지. 한 번 닫으면 이 브라우저에서는 다시 띄우지 않는다
 * (localStorage `kr-notice`, 쿠키 없음). 서버 그림에는 닫힌 <dialog> 만 있고, 첫 그림 뒤에 열어 본문 읽기를 막지 않는다.
 */
import { useEffect, useRef } from 'react';
import { NOTICE_KEY, NOTICE_VERSION } from '@/lib/notice';
import { SITE_DISCLAIMER, SITE_HOBBY_NOTE } from '@/lib/site';
import { paths } from '@/lib/urls';

function dismissed(): boolean {
  try {
    return localStorage.getItem(NOTICE_KEY) === NOTICE_VERSION;
  } catch {
    return false;
  }
}

function remember() {
  try {
    localStorage.setItem(NOTICE_KEY, NOTICE_VERSION);
  } catch {
    /* 저장 못 하면 다음 방문에 다시 보인다 */
  }
}

export function FirstVisitNotice() {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d || dismissed() || d.open) return;
    d.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className="notice-dialog"
      aria-labelledby="notice-title"
      aria-describedby="notice-body"
      onClose={remember}
    >
      <h2 id="notice-title">안내</h2>
      <div id="notice-body">
        <p>
          <b>{SITE_DISCLAIMER}</b>
        </p>
        <p>{SITE_HOBBY_NOTE}</p>
        <p>
          모든 정보에는 출처를 붙이고 있습니다. 사이트에 대한 자세한 내용은{' '}
          <a href={paths.about()} onClick={remember}>
            사이트 소개
          </a>
          에서 볼 수 있습니다.
        </p>
      </div>
      <form method="dialog" className="notice-actions">
        <button type="submit" className="btn primary" autoFocus>
          확인
        </button>
      </form>
    </dialog>
  );
}
