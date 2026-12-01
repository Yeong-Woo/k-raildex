import { describe, expect, it } from 'vitest';
import {
  dayTypesOf,
  daysLabel,
  operatorIdFromSlug,
  operatorSlug,
  runDaysOf,
  secToHm,
  secToHms,
  secToMinute,
  serviceRouteName,
} from '../src';

const base = { dest_name: '광운대', origin_name: '인천', run_type: 'local', origin_qualify: false, via_name: null };

describe('serviceRouteName(ST-16·ST-32)', () => {
  it('종점행 + 유형(일반은 생략)', () => {
    expect(serviceRouteName(base)).toBe('광운대행');
    expect(serviceRouteName({ ...base, dest_name: '동인천', run_type: 'express' })).toBe('동인천행 급행');
    expect(serviceRouteName({ ...base, run_type: 'limited' })).toBe('광운대행 특급');
  });
  it('기점 구분·경유', () => {
    expect(serviceRouteName({ ...base, dest_name: '인천', origin_name: '용산', origin_qualify: true })).toBe(
      '인천행(용산발)',
    );
    expect(serviceRouteName({ ...base, dest_name: '부산', via_name: '수원' })).toBe('부산행 수원 경유');
    expect(
      serviceRouteName({
        ...base,
        dest_name: '부산',
        run_type: 'express',
        origin_qualify: true,
        origin_name: '서울',
        via_name: '구포',
      }),
    ).toBe('부산행 급행(서울발) 구포 경유');
  });
  it('수기 이름이 있으면 그것', () => {
    expect(serviceRouteName({ ...base, label_ko: '광운대행 급행', run_type: 'express' })).toBe('광운대행 급행');
    expect(serviceRouteName({ ...base, label_ko: '' })).toBe('광운대행');
  });
});

describe('운행일 비트(0077: 월 1 … 일 64 · 공휴일 128)', () => {
  it('목록·표시', () => {
    expect(runDaysOf(31)).toEqual(['mon', 'tue', 'wed', 'thu', 'fri']);
    expect(runDaysOf(192)).toEqual(['sun', 'holiday']);
    expect(daysLabel(255)).toBe('매일');
    expect(daysLabel(31)).toBe('평일');
    expect(daysLabel(160)).toBe('토·공휴일');
    expect(daysLabel(17)).toBe('월·금');
    expect(daysLabel(63)).toBe('평일·토');
    expect(daysLabel(0)).toBe('운행일 없음');
  });
  it('시간표 요일 구분: 평일 31 · 토요일 32 · 휴일 192', () => {
    expect(dayTypesOf(1)).toEqual(['weekday']);
    expect(dayTypesOf(160)).toEqual(['saturday', 'holiday']);
    expect(dayTypesOf(128)).toEqual(['holiday']);
    expect(dayTypesOf(255)).toEqual(['weekday', 'saturday', 'holiday']);
  });
});

describe('시각·주소 조각', () => {
  it('초 → 분·HH:MM·HH:MM:SS(자정 넘으면 24시 이상)', () => {
    expect(secToHm(21630)).toBe('06:00');
    expect(secToHms(21630)).toBe('06:00:30');
    expect(secToHm(90000)).toBe('25:00');
    expect(secToMinute(21659)).toBe(360);
    expect(secToHm(null)).toBeNull();
  });
  it('운영기관 id ↔ 열차 페이지 주소(ST-36)', () => {
    expect(operatorSlug('op-korail')).toBe('korail');
    expect(operatorIdFromSlug('korail')).toBe('op-korail');
  });
});
