import { describe, expect, it } from 'vitest';
import {
  availableBasemaps,
  basemapStyle,
  boundsOfFeatures,
  futureLineLayers,
  existingSectionOffsetExpression,
  resolveBasemap,
  LINE_STYLES,
  STAGE_COLORS,
  STAGE_ORDER,
  svgDash,
} from '../src/index';

describe('map styles', () => {
  it('defaults to the OSM transport map with a Thunderforest key, else OSM standard', () => {
    expect(JSON.stringify(basemapStyle().sources)).toContain('tile.openstreetmap.org');
    // VWorld 키만 있어도 기본은 OSM 표준(사용자 요청 2026-11-24)
    expect(JSON.stringify(basemapStyle({ vworldKey: 'KEY' }).sources)).toContain('tile.openstreetmap.org');
    expect(JSON.stringify(basemapStyle({ thunderforestKey: 'TF' }).sources)).toContain('thunderforest.com/transport');
    expect(JSON.stringify(basemapStyle({ vworldKey: 'KEY', basemap: 'vworld-base' }).sources)).toContain(
      'api.vworld.kr/req/wmts/1.0.0/KEY/Base',
    );
    expect(JSON.stringify(basemapStyle({ vworldKey: 'KEY', satellite: true }).sources)).toContain('/Satellite/');
  });

  it('offers only basemaps whose key is present and falls back for unknown ids', () => {
    expect(availableBasemaps({}).map((b) => b.id)).toEqual(['osm-standard']);
    expect(availableBasemaps({ vworldKey: 'K', thunderforestKey: 'T' }, { satellite: false }).map((b) => b.id)).toEqual(
      ['osm-transport', 'osm-standard', 'vworld-base'],
    );
    expect(resolveBasemap('vworld-base', {})).toBe('osm-standard');
    expect(resolveBasemap('nope', { thunderforestKey: 'T' })).toBe('osm-transport');
  });

  it('has one future line layer per line style, dashed only for non-solid', () => {
    const layers = futureLineLayers('src');
    expect(layers.map((l) => l.id)).toEqual([
      'future-line-solid',
      'future-line-dashed_bold',
      'future-line-dashed_thin',
    ]);
    expect(layers[0]!.paint!['line-dasharray']).toBeUndefined();
    expect(layers[2]!.paint!['line-dasharray']).toEqual(LINE_STYLES.dashed_thin.dasharray);
    expect(svgDash('solid')).toBeUndefined();
    // 기존 노선 구간(osm_existing)만 옆으로 비켜 그린다(줌 보간이 맨 바깥)
    expect(layers[0]!.paint!['line-offset']).toEqual(existingSectionOffsetExpression());
    expect((existingSectionOffsetExpression() as unknown[])[0]).toBe('interpolate');
  });

  it('defines a palette color for each progress stage (0013: 13 칸 재정 철도 띠 + 민자 단계)', () => {
    expect(STAGE_ORDER).toHaveLength(13);
    for (const s of [
      ...STAGE_ORDER,
      'private_proposal',
      'pfi_test',
      'third_party_notice',
      'negotiator',
      'concession',
      'review_listed',
    ])
      expect(STAGE_COLORS[s], s).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe('boundsOfFeatures', () => {
  it('점·선·여러 선의 좌표를 모두 훑어 [[서, 남], [동, 북]] 을 낸다 — 좌표가 없으면 null', () => {
    expect(boundsOfFeatures([])).toBeNull();
    expect(boundsOfFeatures([{ geometry: null }, {}])).toBeNull();
    expect(
      boundsOfFeatures([
        { geometry: { type: 'Point', coordinates: [127.0, 37.5] } },
        {
          geometry: {
            type: 'MultiLineString',
            coordinates: [
              [
                [126.5, 37.0],
                [127.5, 36.5],
              ],
              [[128.1, 38.2]],
            ],
          },
        },
      ]),
    ).toEqual([
      [126.5, 36.5],
      [128.1, 38.2],
    ]);
  });
});
