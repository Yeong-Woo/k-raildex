import { describe, expect, it } from 'vitest';
import { areaMatches } from '../src/lib/filters';
import {
  comparePlans,
  directionSummary,
  fromItemLabel,
  lineageText,
  parseProgramParam,
  planClassMatches,
  planInProgram,
  planMatches,
  programItemGroup,
  programItemName,
  programParam,
  STAGE_STRIP,
  stageStrip,
} from '../src/lib/plans';

describe('12칸 단계 진행 띠(06 4-1절)', () => {
  it('구상 → 개통 12칸', () => {
    expect(STAGE_STRIP).toHaveLength(12);
    expect(STAGE_STRIP[0]).toBe('concept');
    expect(STAGE_STRIP[11]).toBe('opened');
  });
  it('지난 칸·현재 칸·예정 칸, 도달 연도는 가장 이른 도달 이력', () => {
    const cells = stageStrip(
      'construction',
      [
        { stage: 'plan_listed', kind: 'reached', date: { value: '2011-04', precision: 'month' } },
        { stage: 'plan_listed', kind: 'reached', date: { value: '2006-03', precision: 'month' } },
        { stage: 'construction', kind: 'reached', date: { value: '2014-06-29', precision: 'day' } },
        { stage: 'basic_plan', kind: 'withdrawn', date: { value: '2001', precision: 'year' } },
      ],
      [{ stage: 'opened', expected: { value: '2027-04-01', precision: 'day' } }],
    );
    expect(cells.find((c) => c.stage === 'plan_listed')).toMatchObject({ state: 'done', year: '2006' });
    expect(cells.find((c) => c.stage === 'basic_plan')).toMatchObject({ state: 'done', year: null });
    expect(cells.filter((c) => c.state === 'current').map((c) => c.stage)).toEqual(['construction']);
    expect(cells.find((c) => c.stage === 'construction')?.year).toBe('2014');
    expect(cells.find((c) => c.stage === 'trial_run')?.state).toBe('todo');
    expect(cells.find((c) => c.stage === 'opened')).toMatchObject({ state: 'expected', year: '2027 예정' });
  });
  it('폐기·휴면은 현재 칸 없이 도달한 단계까지 done', () => {
    const cells = stageStrip('abandoned', [{ stage: 'feasibility', kind: 'reached', date: null }], []);
    expect(cells.some((c) => c.state === 'current')).toBe(false);
    expect(cells.filter((c) => c.state === 'done').map((c) => c.stage)).toEqual([
      'concept',
      'plan_listed',
      'prefeasibility',
      'feasibility',
    ]);
  });
});

describe('계획 목록 필터', () => {
  const p = {
    refs: [
      { program_id: 'pp-national-rail-4', program_short: '4차', class: 'new', category: null, section: null },
      { program_id: 'pp-national-rail-3', program_short: '3차', class: 'review', category: null, section: null },
    ],
    stage: 'basic_plan',
    areas: ['capital'],
    scope: 'line',
  } as const;
  const f = { program: 'pp-national-rail-4', cls: 'all', stage: 'all', area: 'all', scope: 'all' } as const;
  it('구분은 고른 차수의 반영 행 기준', () => {
    expect(planClassMatches(p as never, 'pp-national-rail-4', 'review')).toBe(false);
    expect(planClassMatches(p as never, 'pp-national-rail-3', 'review')).toBe(true);
    expect(planClassMatches(p as never, 'all', 'review')).toBe(true);
  });
  it('차수·단계 묶음·범위·권역', () => {
    expect(planMatches(p as never, f, areaMatches)).toBe(true);
    expect(planMatches(p as never, { ...f, program: 'pp-metro-seoul-2' }, areaMatches)).toBe(false);
    expect(planMatches(p as never, { ...f, stage: 'design' }, areaMatches)).toBe(true);
    expect(planMatches(p as never, { ...f, stage: 'build' }, areaMatches)).toBe(false);
    expect(planMatches(p as never, { ...f, scope: 'station' }, areaMatches)).toBe(false);
    expect(planMatches(p as never, { ...f, area: 'honam' }, areaMatches)).toBe(false);
  });
  it('상위 계획 여러 개(합집합): 하나 이상에 실린 사업, 구분은 고른 상위 계획의 반영 행만', () => {
    expect(planInProgram(p as never, ['pp-metro-seoul-2', 'pp-national-rail-3'])).toBe(true);
    expect(planInProgram(p as never, ['pp-metro-seoul-2'])).toBe(false);
    expect(planInProgram(p as never, 'all')).toBe(true);
    expect(planClassMatches(p as never, ['pp-national-rail-4', 'pp-metro-seoul-2'], 'review')).toBe(false);
    expect(planClassMatches(p as never, ['pp-national-rail-4', 'pp-national-rail-3'], 'review')).toBe(true);
    expect(planMatches(p as never, { ...f, program: ['pp-metro-seoul-2', 'pp-national-rail-4'] }, areaMatches)).toBe(
      true,
    );
  });
  it('?program= 읽기: 쉼표·되풀이 값, 허용 순서로 정렬, all, 옛 한 개 주소, 모르는 값은 기본값', () => {
    const allowed = ['pp-national-rail-4', 'pp-national-rail-3', 'pp-metro-seoul-2'];
    const def = ['pp-national-rail-4'] as const;
    expect(parseProgramParam('pp-national-rail-3', allowed, def)).toEqual(['pp-national-rail-3']);
    expect(parseProgramParam('pp-metro-seoul-2,pp-national-rail-4', allowed, def)).toEqual([
      'pp-national-rail-4',
      'pp-metro-seoul-2',
    ]);
    expect(parseProgramParam(['pp-national-rail-3', 'pp-national-rail-3,pp-x'], allowed, def)).toEqual([
      'pp-national-rail-3',
    ]);
    expect(parseProgramParam('all', allowed, def)).toBe('all');
    expect(parseProgramParam('pp-x', allowed, def)).toEqual(def);
    expect(parseProgramParam(undefined, allowed, 'all')).toBe('all');
    expect(programParam(['a', 'b'])).toBe('a,b');
    expect(programParam('all')).toBe('all');
  });
  it('정렬: 진행 중 단계 높은 것 먼저, 개통·폐기는 뒤', () => {
    const mk = (name_ko: string, stage_progress: number) => ({ name_ko, stage_progress }) as never;
    const sorted = [mk('가', 11), mk('나', 3), mk('다', 9), mk('라', -1)].sort(comparePlans);
    expect(sorted.map((x: { name_ko: string }) => x.name_ko)).toEqual(['다', '나', '가', '라']);
  });
});

describe('반영 항목 묶음·계보(0009 PL)', () => {
  it('상위 계획 페이지 묶음 = 문서 표기(0011 — 계보는 묶음을 바꾸지 않음)', () => {
    expect(programItemGroup('review')).toBe('review');
    expect(programItemGroup('continued')).toBe('continued');
    expect(programItemGroup('new')).toBe('new');
    expect(programItemGroup('carried')).toBe('carried');
  });
  it('사업명 = 노선명 + 사업구간 + 사업내용(원문 "-" 는 뺌), 문서 사업명이 있으면 그것', () => {
    expect(
      programItemName({ title: null, line_name: '경부고속선', section: '광명~평택', content: '2복선전철화' }),
    ).toBe('경부고속선 광명~평택 2복선전철화');
    expect(programItemName({ title: null, line_name: null, section: '구로차량기지 이전', content: '-' })).toBe(
      '구로차량기지 이전',
    );
    expect(programItemName({ title: '별도 사업명', line_name: 'x', section: 'y', content: 'z' })).toBe('별도 사업명');
    expect(programItemName({ title: null, line_name: null, section: null, content: null })).toBe('—');
  });
  it('추진방향 요약 표: 추진방향 × 신규·이월·기 시행, 추가검토·미지정 따로', () => {
    const dirs = [
      { no: 2, name: '주요 거점간 고속연결' },
      { no: 1, name: '철도운영 효율성 제고' },
      { no: 6, name: '안전하고 편리한 이용환경 조성' },
    ];
    const items = [
      { class: 'new', direction_no: 1 },
      { class: 'carried', direction_no: 1 },
      { class: 'continued', direction_no: 1 },
      { class: 'continued', direction_no: 2 },
      { class: 'review', direction_no: null },
      { class: 'review', direction_no: 2 }, // 추가검토는 추진방향이 있어도 추가검토 줄로
      { class: 'new', direction_no: null },
      { class: 'new', direction_no: 9 }, // 없는 추진방향 번호 → 미지정
    ] as const;
    const s = directionSummary(items, dirs);
    expect(s.rows.map((r) => r.no)).toEqual([1, 2, 6]);
    expect(s.rows[0]).toMatchObject({ new: 1, carried: 1, continued: 1, total: 3 });
    expect(s.rows[1]).toMatchObject({ new: 0, carried: 0, continued: 1, total: 1 });
    expect(s.rows[2]!.total).toBe(0);
    expect(s.unassigned).toMatchObject({ new: 2, total: 2 });
    expect(s.review).toBe(2);
    expect(s.total).toEqual({ new: 3, carried: 1, continued: 2, review: 2, all: 8 });
    expect(directionSummary([{ class: 'new', direction_no: 1 }], dirs).unassigned).toBeNull();
  });
  it('계보 문구와 앞 회차 항목 글자', () => {
    const from = [
      { item_id: 'pi-a', program_id: 'pp-national-rail-1', program_short: '1차', section: '평택-원주', title: null },
    ];
    expect(lineageText('first', [])).toBeNull();
    expect(lineageText('carried', from)).toBe('이월');
    expect(lineageText('split_from', from)).toBe('분리');
    expect(lineageText('merged_from', [])).toBeNull();
    expect(fromItemLabel(from[0]!)).toBe('1차 「평택-원주」');
  });
});
