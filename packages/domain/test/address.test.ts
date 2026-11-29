import { describe, expect, it } from 'vitest';
import {
  convertAddress,
  geocodeAddress,
  jibunWithPrefix,
  normalizeAddress,
  regionCodeOfAddress,
  reverseGeocode,
  splitAddress,
} from '../src/address';

type Handler = (u: URL) => unknown;
function http(handler: Handler, env: Record<string, string> = { VWORLD_API_KEY: '"vk"' }) {
  const calls: URL[] = [];
  return {
    calls,
    env,
    fetchImpl: async (url: string) => {
      const u = new URL(url);
      calls.push(u);
      return new Response(JSON.stringify(handler(u)), { status: 200 });
    },
  };
}

const vworld: Handler = (u) => {
  if (u.searchParams.get('request') === 'getcoord')
    return u.searchParams.get('address')!.includes('없는')
      ? { response: { status: 'NOT_FOUND' } }
      : {
          response: {
            status: 'OK',
            refined: { text: '전남광주통합특별시 광산구 상무대로 314-99 (송정동)' },
            result: { point: { x: '126.79963124477581', y: '35.1435488006246' } },
          },
        };
  return {
    response: {
      status: 'OK',
      result: [
        { type: 'parcel', text: '전남광주통합특별시 광산구 송정동 713' },
        { type: 'road', text: '전남광주통합특별시 광산구 상무대로 314-99 (송정동)', zipcode: '62423' },
      ],
    },
  };
};

describe('주소 나누기·정규화', () => {
  it('모양으로 도로명·지번을 나눈다(0050 규칙)', () => {
    expect(splitAddress('서울특별시 강서구 공항대로 지하631')).toEqual({
      road: '서울특별시 강서구 공항대로 지하631',
      jibun: null,
    });
    expect(splitAddress('경기도 양평군 용문면 다문리 748-2')).toEqual({
      road: null,
      jibun: '경기도 양평군 용문면 다문리 748-2',
    });
    expect(splitAddress('  ')).toEqual({ road: null, jibun: null });
  });
  it('옛 시·도 이름(전라남도·광주광역시)은 전남광주통합특별시(12)', () => {
    expect(normalizeAddress('광주광역시 광산구 상무대로 314-99 (송정동)')).toBe(
      '전남광주통합특별시광산구상무대로314-99',
    );
    expect(regionCodeOfAddress('전라남도 순천시 조례동 1641')).toBe('12');
    expect(regionCodeOfAddress('전남광주통합특별시 목포시 용당동 1')).toBe('12');
    expect(regionCodeOfAddress('경기도 파주시')).toBe('41');
    expect(regionCodeOfAddress('어딘가')).toBeNull();
  });
});

describe('주소 변환', () => {
  it('도로명주소 API 키가 있으면 그 결과(입력과 같은 후보 먼저, 시·도 = 행정구역코드 앞 2자리)', async () => {
    const h = http(
      () => ({
        results: {
          common: { errorCode: '0' },
          juso: [
            {
              roadAddrPart1: '전남광주통합특별시 광산구 상무대로 100',
              jibunAddr: '전남광주통합특별시 광산구 도산동 1',
              zipNo: '62450',
              admCd: '1233010200',
            },
            {
              roadAddrPart1: '전남광주통합특별시 광산구 상무대로 314-99',
              jibunAddr: '전남광주통합특별시 광산구 송정동 713',
              zipNo: '62423',
              admCd: '1233010100',
              bdNm: '송정공원역',
            },
          ],
        },
      }),
      { JUSO_API_KEY: 'jk', VWORLD_API_KEY: 'vk' },
    );
    const r = await convertAddress(h, 'road', '광주광역시 광산구 상무대로 314-99 (송정동)');
    expect(r.provider).toBe('juso');
    expect(r.candidates[0]).toMatchObject({
      jibun: '전남광주통합특별시 광산구 송정동 713',
      exact: true,
      region_code: '12',
      approximate: false,
    });
    expect(h.calls[0]!.host).toBe('business.juso.go.kr');
    expect(h.calls[0]!.searchParams.get('keyword')).toBe('광주광역시 광산구 상무대로 314-99');
  });
  it('도로명주소 API 오류는 그대로 알린다', async () => {
    const h = http(() => ({ results: { common: { errorCode: 'E0001', errorMessage: '승인되지 않은 KEY' } } }), {
      JUSO_API_KEY: 'x',
    });
    await expect(convertAddress(h, 'road', '서울특별시 용산구 한강대로 405')).rejects.toThrow('E0001');
  });
  it('키가 없으면 VWorld 좌표 → 역지오코딩 근사 후보 하나(따옴표 붙은 키도 벗긴다)', async () => {
    const h = http(vworld);
    const r = await convertAddress(h, 'road', '광주광역시 광산구 상무대로 314-99');
    expect(r.provider).toBe('vworld');
    expect(r.note).toContain('JUSO_API_KEY 없음');
    expect(r.candidates).toEqual([
      {
        road: '전남광주통합특별시 광산구 상무대로 314-99',
        jibun: '전남광주통합특별시 광산구 송정동 713',
        zip: '62423',
        region_code: '12',
        building: null,
        exact: true,
        approximate: true,
        point: { lat: 35.143549, lng: 126.799631 },
      },
    ]);
    expect(h.calls.map((c) => c.searchParams.get('request'))).toEqual(['search', 'getcoord', 'getAddress']);
    expect(h.calls[0]!.searchParams.get('key')).toBe('vk');
  });
  it('키가 없으면 VWorld 주소 검색의 같은 건물 레코드(지번에 시·도·시·군·구를 붙임)를 먼저 쓴다', async () => {
    const h = http((u) =>
      u.searchParams.get('request') === 'search'
        ? {
            response: {
              status: 'OK',
              result: {
                items: [
                  { address: { road: '경상남도 김해시 해반천로 131 (삼계동)', parcel: '삼계동 1520-3' } },
                  {
                    address: {
                      road: '경상남도 김해시 해반천로 129 (삼계동)',
                      parcel: '삼계동 1520-2',
                      zipcode: '50903',
                      bldnm: '장신대 정거장',
                    },
                    point: { x: '128.8671150547201', y: '35.25955344241723' },
                  },
                ],
              },
            },
          }
        : vworld(u),
    );
    const r = await convertAddress(h, 'road', '경상남도 김해시 해반천로 129');
    expect(r.candidates).toEqual([
      {
        road: '경상남도 김해시 해반천로 129',
        jibun: '경상남도 김해시 삼계동 1520-2',
        zip: '50903',
        region_code: '48',
        building: '장신대 정거장',
        exact: true,
        approximate: false,
        point: { lat: 35.259553, lng: 128.867115 },
      },
    ]);
    expect(h.calls).toHaveLength(1);
  });
  it('지번 앞부분: 읍·면이 지번에 있으면 겹치지 않게', () => {
    expect(jibunWithPrefix('강원특별자치도 영월군 한반도면 용정원길 9', '한반도면 쌍용리 501')).toBe(
      '강원특별자치도 영월군 한반도면 쌍용리 501',
    );
    expect(jibunWithPrefix('경기도 부천시 원미구 길주로 지하 202', '중동 1')).toBe('경기도 부천시 원미구 중동 1');
  });
  it('5xx·연결 오류는 다시 시도하고, 계속 실패하면 횟수와 함께 알린다', async () => {
    let n = 0;
    const flaky = {
      env: { VWORLD_API_KEY: 'vk' },
      fetchImpl: async (url: string) => {
        n++;
        if (n === 1) return new Response('bad gateway', { status: 502 });
        if (n === 2) throw new TypeError('fetch failed');
        return new Response(JSON.stringify(vworld(new URL(url))), { status: 200 });
      },
    };
    await expect(geocodeAddress(flaky, { road: '서울특별시 용산구 한강대로 405' })).resolves.toMatchObject({
      kind: 'road',
    });
    expect(n).toBe(3);
    const down = { env: { VWORLD_API_KEY: 'vk' }, fetchImpl: async () => new Response('', { status: 503 }) };
    await expect(geocodeAddress(down, { road: '서울특별시 용산구 한강대로 405' })).rejects.toThrow(
      'HTTP 503 (3회 시도)',
    );
  });
  it('좌표 → 주소: 역지오코딩 결과(시·도 코드 포함), 범위 밖 좌표는 거부', async () => {
    const h = http(vworld);
    await expect(reverseGeocode(h, { lat: 35.1435488, lng: 126.7996312 })).resolves.toEqual({
      provider: 'vworld',
      road: '전남광주통합특별시 광산구 상무대로 314-99',
      jibun: '전남광주통합특별시 광산구 송정동 713',
      zip: '62423',
      region_code: '12',
      point: { lat: 35.143549, lng: 126.799631 },
    });
    expect(h.calls[0]!.searchParams.get('point')).toBe('126.7996312,35.1435488');
    await expect(reverseGeocode(h, { lat: 51.5, lng: -0.1 })).rejects.toThrow('범위 밖');
    const none = http(() => ({ response: { status: 'NOT_FOUND' } }));
    await expect(reverseGeocode(none, { lat: 37.55, lng: 126.97 })).resolves.toBeNull();
  });
  it('좌표: 도로명 먼저, 못 찾으면 지번', async () => {
    const h = http(vworld);
    const r = await geocodeAddress(h, { road: '없는 도로 1', jibun: '전라남도 순천시 조례동 1641' });
    expect(r).toMatchObject({ kind: 'jibun', point: { lat: 35.143549, lng: 126.799631 } });
    expect(h.calls.map((c) => c.searchParams.get('type'))).toEqual(['road', 'parcel']);
    await expect(geocodeAddress(h, { road: '없는 도로 1' })).resolves.toBeNull();
    await expect(geocodeAddress(http(vworld, {}), { road: '서울특별시 용산구 한강대로 405' })).rejects.toThrow(
      'VWORLD_API_KEY',
    );
  });
});
