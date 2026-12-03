"""실패 탭에 남은 변경 묶음 14건 정리 — 2026-12-03 (todo-qa-261203 A-11, 결정 9).

14건 모두 같은 제목으로 다시 제출해 반영된 묶음이 있다(2026-12-03 확인 — 아래 대응표). 실패 묶음은 반영된 것이 없으므로
메모를 달아 반려로 넘긴다(이력은 지우지 않는다). **API 가 실패 묶음의 반려를 받는 판(2026-12-03 이후 빌드)이어야 한다** —
그 전 판에서는 "검수 대기 변경 묶음 … 가 없음"(409)으로 거부된다.
사용: python3 close_failed_changesets_2026_12_03.py [--apply]
"""
import sys
sys.path.insert(0, __file__.rsplit('/', 2)[0])
from reconcile_lib import api

# 실패 묶음 → 다시 제출해 반영된 묶음
PAIRS = {
    'cs-2026-11-25-49de802a': 'cs-2026-11-25-0b214134',
    'cs-2026-11-27-161ee157': 'cs-2026-11-27-8039569d',
    'cs-2026-11-27-6956e60e': 'cs-2026-11-27-8039569d',
    'cs-2026-11-28-d2809731': 'cs-2026-11-28-239ae21c',
    'cs-2026-11-28-ad6ce730': 'cs-2026-11-28-61b05a1a',
    'cs-2026-11-29-298089fc': 'cs-2026-11-29-35e2bb42',
    'cs-2026-11-29-92e8dc08': 'cs-2026-11-29-35e2bb42',
    'cs-2026-11-30-5f8c08f4': 'cs-2026-11-30-45488ab9',
    'cs-2026-12-01-526cc91d': 'cs-2026-12-01-cbd5d6c2',
    'cs-2026-12-01-98aa781e': 'cs-2026-12-01-cbd5d6c2',
    'cs-2026-12-01-91f4c587': 'cs-2026-12-01-4cf271be',
    'cs-2026-12-02-827fbee6': 'cs-2026-12-02-d7d7689d',
    'cs-2026-12-02-75a2302f': 'cs-2026-12-02-d7d7689d',
    'cs-2026-12-02-224dadc6': 'cs-2026-12-02-544300a5',
}
for failed, applied in PAIRS.items():
    f = api('GET', f'changesets/{failed}')
    a = api('GET', f'changesets/{applied}')
    f, a = f.get('data') or f, a.get('data') or a
    if f['status'] != 'failed':
        print(failed, '건너뜀 —', f['status'])
        continue
    assert a['status'] == 'applied' and a['title'] == f['title'], (failed, applied, a['status'])
    print(failed, '→ 반려(다시 제출해 반영됨:', applied + ')')
    if '--apply' in sys.argv:
        api('POST', f'changesets/{failed}/reject', {'comment': f'다시 제출해 반영됨: {applied} (2026-12-03 실패 묶음 정리)'})
