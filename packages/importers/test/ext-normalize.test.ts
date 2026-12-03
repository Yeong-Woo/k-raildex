import { describe, expect, it } from 'vitest';
import {
  DATASETS,
  decimals,
  jibunAddress,
  num,
  point,
  precisePoint,
  roadAddress,
  splitName,
  stableJson,
  str,
} from '../src';

describe('외부 기준 자료 정규화(설계 6절)', () => {
  it('문자열·숫자', () => {
    expect(str('  서울   역 ')).toBe('서울 역');
    expect(str('')).toBeNull();
    expect(str('-')).toBeNull();
    expect(num('974,148')).toBe(974148);
    expect(num('8.0')).toBe(8);
    expect(num('없음')).toBeNull();
  });
  it('이름: 끝의 괄호는 부역명', () => {
    expect(splitName('청량리(서울시립대입구)')).toEqual({ name: '청량리', sub: '서울시립대입구' });
    expect(splitName('수색(보)')).toEqual({ name: '수색', sub: '보' });
    expect(splitName('서울역')).toEqual({ name: '서울역', sub: null });
  });
  it('주소: 시·도 이름, 덧붙임 떼기', () => {
    expect(roadAddress('서울특별시 용산구 청파로 378 (동자동) 공항철도 서울역')).toBe(
      '서울특별시 용산구 청파로 378 (동자동)',
    );
    expect(roadAddress('서울시 중구 통일로 1')).toBe('서울특별시 중구 통일로 1');
    expect(roadAddress('강원도 강릉시 용지로 176')).toBe('강원특별자치도 강릉시 용지로 176');
    expect(roadAddress('부산광역시 사하구 다대로 지하 230 장림역')).toBe('부산광역시 사하구 다대로 지하 230');
    expect(roadAddress('서울 서초구 남부순환로 2585 신분당선 양재역')).toBe('서울 서초구 남부순환로 2585');
    expect(roadAddress('서울특별시 강남구 광평로 지하270 지하1층(수서동)')).toBe('서울특별시 강남구 광평로 지하270');
    expect(roadAddress('경기도 화성시 매송면 어천역길 8(어천리)')).toBe('경기도 화성시 매송면 어천역길 8(어천리)');
    expect(roadAddress('서울특별시 마포구 마포대로 지하 92(도화동) 공항철도 공덕역')).toBe(
      '서울특별시 마포구 마포대로 지하 92(도화동)',
    );
    expect(roadAddress('서울특별시 중구 세종대로 지하2(남대문로 5가)')).toBe(
      '서울특별시 중구 세종대로 지하2(남대문로 5가)',
    );
    expect(jibunAddress('서울특별시 중구 남대문로5가 73-6 서울역(1호선)')).toBe('서울특별시 중구 남대문로5가 73-6');
    expect(jibunAddress('부산광역시 동구 초량동 1187-21 철')).toBe('부산광역시 동구 초량동 1187-21');
    expect(jibunAddress('서울특별시 중구 봉래동 2가 122-28')).toBe('서울특별시 중구 봉래동 2가 122-28');
  });
  it('좌표: 한국 범위 밖은 버린다', () => {
    expect(point('37.5', '127.0')).toEqual({ lat: 37.5, lng: 127 });
    expect(point(0, 0)).toBeNull();
    expect(point(40.48, 127.6)).toBeNull();
  });
  it('좌표 정밀도: 소수 5자리 이상만(끝의 0 은 채움)', () => {
    expect(decimals('35.28000000')).toBe(2);
    expect(decimals('37.55473000')).toBe(5);
    expect(precisePoint('35.28000000', '127.3000000', 5)).toBeNull();
    expect(precisePoint('37.55473000', '126.9708120', 5)).toEqual({ lat: 37.55473, lng: 126.970812 });
    // 한쪽만 정밀해도 버린다
    expect(precisePoint('37.55473000', '126.9700000', 5)).toBeNull();
  });
  it('해시용 JSON 은 키 순서와 무관', () => {
    expect(stableJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(stableJson({ a: [{ c: 3, d: 2 }], b: 1 }));
  });
  it('운행거리 표는 기준역 행마다 (기준역, 역, km) 로 편다', () => {
    const def = DATASETS['odcloud-korail-distance-gangneung']!;
    if (def.kind !== 'distance') throw new Error('kind');
    const out = def.distance([{ key: '강릉', row: { 기준역명: '강릉', 강릉: 0, 남강릉: '8.0', 대관령: '27.6' } }]);
    expect(out.map((x) => [x.key, x.out.from_name, x.out.to_name, x.out.km, x.out.basis])).toEqual([
      ['강릉', '강릉', '남강릉', 8, 'origin'],
      ['강릉', '강릉', '대관령', 27.6, 'origin'],
    ]);
  });
  it('역간거리 파일은 선 안에서 앞 역부터', () => {
    const def = DATASETS['odcloud-kr-sinbundang-distance']!;
    if (def.kind !== 'distance') throw new Error('kind');
    const out = def.distance([
      { key: 'a', row: { 철도운영기관명: 'X', 선명: '신분당', 역명: '신사', 역간거리: '0.0' } },
      { key: 'b', row: { 철도운영기관명: 'X', 선명: '신분당', 역명: '논현', 역간거리: '0.7' } },
    ]);
    expect(out.map((x) => [x.out.from_name, x.out.to_name, x.out.km, x.out.ord])).toEqual([
      [null, '신사', 0, 1],
      ['신사', '논현', 0.7, 2],
    ]);
  });
});

describe('역연혁 사건(stationEvents, 0007)', () => {
  it('날짜·내용을 풀고 종류를 낱말로 가른다 — 월 단위 날짜는 원문만', async () => {
    const { stationEvents } = await import('../src/ext/datasets');
    const ev = stationEvents(
      '    날짜와 연혁내용을 보여주는 역 연혁표입니다.   날짜   내용  1921.11.01 (주)중앙철도 2종 정류장 설정 1974.12.05 오송역 폐지 (철도청고시1974-52호) 1977.09.05 보통역으로 부활 영업개시 1999.12 역사 신축 착공 2006.12.15 수도권 전철 1호선 개통 2000.08.28 역명 변경(남서울역- 광명역) 1934.09.31 갑종 정류장으로 승격',
    );
    expect(ev.map((e) => [e.event_date, e.kind])).toEqual([
      ['1921-11-01', 'open'],
      ['1974-12-05', 'close'],
      ['1977-09-05', 'revive'],
      [null, 'other'],
      ['2006-12-15', 'line_open'],
      ['2000-08-28', 'rename'],
      [null, 'grade'],
    ]);
    expect(ev[1]!.event_raw).toBe('1974.12.05 오송역 폐지 (철도청고시1974-52호)');
  });
});
