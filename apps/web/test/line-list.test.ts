import { describe, expect, it } from 'vitest';
import { lineListView, type LineLike } from '../src/lib/line-list';

const line = (id: string, extra: Partial<LineLike> = {}): LineLike => ({
  id,
  name_ko: id,
  areas: ['capital'],
  rail_class: 'high_speed',
  passenger: true,
  line_role: null,
  branch_of: null,
  ...extra,
});

describe('철도 노선 목록 보기(접힌 지선)', () => {
  const base = [
    line('경부고속선'),
    line('시흥연결선', { line_role: 'connector', branch_of: { id: '경부고속선' } }),
    line('오송정비기지선', { passenger: false, line_role: 'depot', branch_of: { id: '경부고속선' } }),
    line('호남고속선', { areas: ['honam'] }),
  ];
  const hs = (l: LineLike) => l.passenger && l.rail_class === 'high_speed';

  it('연결선·기지선은 본선 아래로 접고 개수에서 뺀다 — 탭 숫자도 같은 수(2026-12-04 고속철도 9 ≠ 3 문제)', () => {
    const v = lineListView(base, hs, 'all');
    expect(v.shown.map((l) => l.id)).toEqual(['경부고속선', '호남고속선']);
    expect(v.foldedCount).toBe(2);
    expect(v.folded.get('경부고속선')?.map((l) => l.id)).toEqual(['시흥연결선', '오송정비기지선']);
  });

  it('본선이 안 보이는 권역에서는 지선을 접지 않고 행으로 보인다', () => {
    const v = lineListView(
      [line('본선', { areas: ['honam'] }), line('연결선', { line_role: 'connector', branch_of: { id: '본선' } })],
      hs,
      'capital',
    );
    expect(v.shown.map((l) => l.id)).toEqual(['연결선']);
    expect(v.foldedCount).toBe(0);
  });
});
