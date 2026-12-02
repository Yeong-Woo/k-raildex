import { describe, expect, it } from 'vitest';
import {
  bboxParam,
  bestInsertIndex,
  curveThrough,
  haversineKm,
  lengthKm,
  mergeViaWithStops,
  parseLineGeoJson,
  type Coord,
} from './geo';

describe('geo', () => {
  it('하버사인 길이', () => {
    // 위도 1도 ≈ 111.2km
    expect(haversineKm([127, 37], [127, 38])).toBeCloseTo(111.2, 0);
    expect(
      lengthKm([
        [
          [127, 37],
          [127, 37.5],
          [127, 38],
        ],
      ]),
    ).toBeCloseTo(111.2, 0);
    expect(lengthKm([])).toBe(0);
  });

  it('곡선은 경유역을 지나고 끝점이 같다', () => {
    const pts: Coord[] = [
      [127.0, 37.5],
      [127.05, 37.48],
      [127.1, 37.45],
    ];
    const c = curveThrough(pts, 8);
    expect(c[0]).toEqual(pts[0]);
    expect(c[c.length - 1]).toEqual(pts[2]);
    expect(c).toContainEqual(pts[1]);
    expect(c.length).toBe(17);
    // 두 점이면 직선
    expect(curveThrough(pts.slice(0, 2))).toEqual(pts.slice(0, 2));
    // 곡선 길이 ≥ 직선 길이
    expect(lengthKm([c])).toBeGreaterThanOrEqual(lengthKm([pts]) - 1e-9);
  });

  it('GeoJSON 붙여넣기', () => {
    const fc = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [127, 37],
              [127.1, 37.1],
            ],
          },
        },
        { type: 'Feature', geometry: { type: 'Point', coordinates: [127, 37] } },
      ],
    });
    expect(parseLineGeoJson(fc).coordinates).toEqual([
      [
        [127, 37],
        [127.1, 37.1],
      ],
    ]);
    expect(() => parseLineGeoJson('{')).toThrow(/JSON/);
    expect(() => parseLineGeoJson('{"type":"Point","coordinates":[1,2]}')).toThrow(/선/);
  });

  it('bbox 문자열', () => {
    const b = { getWest: () => 126.91234, getSouth: () => 37.4, getEast: () => 200, getNorth: () => 37.6 };
    expect(bboxParam(b)).toBe('126.9123,37.4,180,37.6');
  });

  it('역 넣을 자리: 경로 길이가 가장 적게 늘어나는 곳', () => {
    const a: Coord = [127.0, 37.5];
    const e: Coord = [127.0, 37.4];
    // 가·마 사이(가운데)가 가장 짧다
    expect(bestInsertIndex([a, e], [127.1, 37.45])).toBe(1);
    // 끝 바깥쪽이면 끝
    expect(bestInsertIndex([a, e], [127.0, 37.3])).toBe(2);
    // 앞 바깥쪽이면 처음
    expect(bestInsertIndex([a, e], [127.0, 37.6])).toBe(0);
    // 좌표 없는 행은 건너뛴다
    expect(bestInsertIndex([a, null, e], [127.0, 37.3])).toBe(3);
    // 좌표가 없으면 끝
    expect(bestInsertIndex([a, e], null)).toBe(2);
    expect(bestInsertIndex([null, null], [127, 37])).toBe(2);
    expect(bestInsertIndex([], [127, 37])).toBe(0);
  });

  it('개략 선형 경유 목록에 노선의 정거장 반영: 정거장 순서가 뼈대, 다른 경유점은 앞 정거장 뒤에 그대로', () => {
    // 빠진 정거장(다) 끼움, 정거장이 아닌 경유점(x)은 나 뒤에 남음
    expect(mergeViaWithStops(['가', '나', 'x', '라'], ['가', '나', '다', '라'])).toEqual(['가', '나', 'x', '다', '라']);
    // 경유 목록의 정거장 순서가 노선과 다르면 노선 순서로
    expect(mergeViaWithStops(['나', '가'], ['가', '나'])).toEqual(['가', '나']);
    // 앞에 정거장이 없는 경유점은 맨 앞, 빈 목록이면 정거장 그대로
    expect(mergeViaWithStops(['x', '가'], ['가', '나'])).toEqual(['x', '가', '나']);
    expect(mergeViaWithStops([], ['가', '나'])).toEqual(['가', '나']);
    // 이미 모두 있으면 그대로
    expect(mergeViaWithStops(['가', 'x', '나'], ['가', '나'])).toEqual(['가', 'x', '나']);
  });
});
