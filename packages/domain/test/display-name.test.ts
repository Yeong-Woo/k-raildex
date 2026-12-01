/** 표시 이름(0069): 저장 이름 + 정거장 접미사 — SQL 뷰·함수와 contracts TS 구현 교차, 공개 API·검색·품질 X-stop-name-suffix */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { codes, displayName, displayNameFull, stationNameSuffix, stopNameSuffix } from '@k-raildex/contracts';
import {
  applyChangeset,
  ensureServiceUser,
  fixtureOps,
  placeOnStops,
  publicLine,
  publicMapStations,
  publicStation,
  publicStations,
  qualityItems,
} from '../src';

let fx: FreshDb;
let db: pg.Client;
let author: string;
const src = [{ source_id: 'src-fixture-notice' }];
const D = '2026-12-01';

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
  const station = (id: string, name_ko: string, kind: string, name_full?: string) => ({
    op: 'create' as const,
    entity_type: 'station' as const,
    data: {
      id,
      name_ko,
      kind,
      ...(name_full ? { name_full } : {}),
      geom: { lat: 37.6, lng: 127.1 },
      coord_source: 'official',
      checked_at: D,
      sources: src,
    },
  });
  const stop = (
    id: string,
    line_id: string,
    station_id: string,
    seq: number,
    korail_class: string | null,
    status = 'operating',
  ) => ({
    op: 'create' as const,
    entity_type: 'line_station' as const,
    data: { id, line_id, station_id, seq, status, ...(korail_class ? { korail_class } : {}) },
  });
  await applyChangeset(db, {
    title: '표시 이름 시험',
    origin: 'admin_edit',
    author_id: author,
    ops: placeOnStops([
      // 신호장 + 신호소 정거장이 함께인 역 그룹(모량처럼) → 역 그룹 접미사 = 신호장(더 높음)
      station('stn-fx-moryang', '모량', 'operational'),
      stop('ls-fx-one--fx-moryang', 'line-fx-one', 'stn-fx-moryang', 10, 'signal_post'),
      stop('ls-fx-two--fx-moryang', 'line-fx-two', 'stn-fx-moryang', 10, 'signal_station'),
      // 옛 신호장(폐지)이었다가 지금 신호소만 남은 역 그룹 → 현재 정거장이 먼저 = 신호소
      station('stn-fx-oldsig', '옛길', 'operational'),
      stop('ls-fx-one--fx-oldsig', 'line-fx-one', 'stn-fx-oldsig', 11, 'signal_post'),
      stop('ls-fx-two--fx-oldsig', 'line-fx-two', 'stn-fx-oldsig', 11, 'signal_station', 'closed'),
      // 등급 없는 정거장은 역 그룹 접미사(조차장)
      station('stn-fx-yard', '시험', 'operational'),
      stop('ls-fx-one--fx-yard', 'line-fx-one', 'stn-fx-yard', 12, 'yard'),
      stop('ls-fx-two--fx-yard', 'line-fx-two', 'stn-fx-yard', 12, null),
      // 부역명 병기·화물(이름의 일부)·이미 "역"으로 끝나는 노면전차 정거장 이름
      station('stn-fx-sub', '대사', 'station', '대사(충남대병원)'),
      stop('ls-fx-one--fx-sub', 'line-fx-one', 'stn-fx-sub', 14, null), // 좌표는 정거장에(0072)
      station('stn-fx-freight', '군산화물', 'freight'),
      station('stn-fx-tram', '서대전역', 'station'),
      // 접미사를 저장 이름에 넣은 옛 표기(품질 X-stop-name-suffix)
      station('stn-fx-legacy', '전동신호장', 'operational'),
      stop('ls-fx-one--fx-legacy', 'line-fx-one', 'stn-fx-legacy', 13, 'signal_station'),
    ]),
  });
});
afterAll(async () => {
  await fx?.close();
});

describe('접미사·표시 이름 SQL 함수 = TS 구현', () => {
  it('정거장 등급 → 접미사(모든 등급 + 등급 없음)', async () => {
    const classes: (string | null)[] = [...codes.korailStationClass.values, null];
    const { rows } = await db.query<{ c: string | null; s: string }>(
      `SELECT c, stop_name_suffix(c) AS s FROM unnest($1::text[]) AS c`,
      [classes],
    );
    for (const r of rows) expect(r.s, String(r.c)).toBe(stopNameSuffix(r.c));
    expect(stopNameSuffix('management')).toBe('역');
    expect(stopNameSuffix('unstaffed_halt')).toBe('역');
    expect(stopNameSuffix('temporary_platform')).toBe('역');
    expect(stopNameSuffix('yard')).toBe('조차장');
    expect(stopNameSuffix('signal_station')).toBe('신호장');
    expect(stopNameSuffix('signal_post')).toBe('신호소');
  });

  it('표시 이름·부역명 병기 이름', async () => {
    const cases: [string, string | null, string][] = [
      ['서울', null, '역'],
      ['모량', null, '신호장'],
      ['대전', null, '조차장'],
      ['서대전역', null, '역'],
      ['군산화물', null, '역'],
      ['대사', '대사(충남대병원)', '역'],
      ['신촌', '신촌(경의선)', '역'],
      ['가', '다른 이름', '역'],
      ['해운대(구)', null, '역'],
      ['방림(양림역사문화마을)', null, '역'],
      ['114정거장 (장지1교)', null, '역'],
      ['정거장2 (신당)', null, '역'],
      ['SB08 (화서동)', null, '역'],
      ['옛길(구)', null, '신호장'],
    ];
    for (const [base, full, suffix] of cases) {
      const { rows } = await db.query<{ d: string; f: string | null }>(
        `SELECT display_name($1, $3) AS d, display_name_full($1, $2, $3) AS f`,
        [base, full, suffix],
      );
      expect(rows[0]!.d).toBe(displayName(base, suffix as '역'));
      expect(rows[0]!.f).toBe(displayNameFull(base, full, suffix as '역'));
    }
    expect(displayName('서대전역', '역')).toBe('서대전역');
    expect(displayName('해운대(구)', '역')).toBe('(구)해운대역');
    expect(displayName('옛길(구)', '신호장')).toBe('(구)옛길신호장');
    expect(displayName('방림(양림역사문화마을)', '역')).toBe('방림역(양림역사문화마을)');
    expect(displayName('114정거장 (장지1교)', '역')).toBe('114정거장 (장지1교)');
    expect(displayName('SB08 (화서동)', '역')).toBe('SB08 (화서동)');
    expect(displayNameFull('대사', '대사(충남대병원)', '역')).toBe('대사역(충남대병원)');
  });

  it('역 그룹·정거장 뷰 = TS(stationNameSuffix·stopNameSuffix)', async () => {
    const st = await db.query<{ station_id: string; suffix: string; display_name: string }>(
      `SELECT station_id, suffix, display_name FROM v_station_display`,
    );
    const stops = await db.query<{ station_id: string; korail_class: string | null; status: string }>(
      `SELECT station_id, korail_class, status FROM line_station WHERE deleted_at IS NULL`,
    );
    const names = await db.query<{ id: string; name_ko: string }>(
      `SELECT id, name_ko FROM station WHERE deleted_at IS NULL`,
    );
    const base = new Map(names.rows.map((r) => [r.id, r.name_ko]));
    for (const r of st.rows) {
      const suffix = stationNameSuffix(stops.rows.filter((x) => x.station_id === r.station_id));
      expect(r.suffix, r.station_id).toBe(suffix);
      expect(r.display_name, r.station_id).toBe(displayName(base.get(r.station_id)!, suffix));
    }
    const by = new Map(st.rows.map((r) => [r.station_id, r]));
    expect(by.get('stn-fx-moryang')).toMatchObject({ suffix: '신호장', display_name: '모량신호장' });
    expect(by.get('stn-fx-oldsig')).toMatchObject({ suffix: '신호소', display_name: '옛길신호소' });
    expect(by.get('stn-fx-yard')!.display_name).toBe('시험조차장');
    expect(by.get('stn-fx-freight')!.display_name).toBe('군산화물역');
    expect(by.get('stn-fx-tram')!.display_name).toBe('서대전역');

    const ls = await db.query<{ line_station_id: string; display_name: string }>(
      `SELECT line_station_id, display_name FROM v_line_station_display WHERE station_id IN ('stn-fx-moryang', 'stn-fx-yard')`,
    );
    expect(Object.fromEntries(ls.rows.map((r) => [r.line_station_id, r.display_name]))).toEqual({
      'ls-fx-one--fx-moryang': '모량신호소',
      'ls-fx-two--fx-moryang': '모량신호장',
      'ls-fx-one--fx-yard': '시험조차장',
      'ls-fx-two--fx-yard': '시험조차장', // 등급 없음 → 역 그룹 접미사
    });
  });
});

describe('공개 API·검색·품질', () => {
  it('역 그룹·정거장 응답에 표시 이름', async () => {
    const s = await publicStation(db, 'stn-fx-sub');
    expect(s).toMatchObject({ name_ko: '대사', display_name: '대사역', display_name_full: '대사역(충남대병원)' });
    const m = await publicStation(db, 'stn-fx-moryang');
    expect(m?.display_name).toBe('모량신호장');
    expect(m?.lines.map((l) => [l.line_id, l.display_name]).sort()).toEqual([
      ['line-fx-one', '모량신호소'],
      ['line-fx-two', '모량신호장'],
    ]);
    const line = await publicLine(db, 'line-fx-one');
    expect(line?.stations.find((x) => x.station_id === 'stn-fx-yard')?.display_name).toBe('시험조차장');
  });

  it('지도 역 이름표도 표시 이름(2026-12-01 사용자 선택)', async () => {
    await db.query('SELECT refresh_derived()');
    const fc = await publicMapStations(db, { mode: 'current' } as Parameters<typeof publicMapStations>[1]);
    const f = fc.features.find((x) => x.properties.station_id === 'stn-fx-sub');
    expect(f?.properties).toMatchObject({ name_ko: '대사', display_name: '대사역' });
  });

  it('목록 검색은 표시 이름으로도 찾는다', async () => {
    const r = await publicStations(db, { q: '모량신호장', include_facilities: true, limit: 50, offset: 0 });
    expect(r.items.map((x) => x.id)).toContain('stn-fx-moryang');
    expect(r.items.find((x) => x.id === 'stn-fx-moryang')?.display_name).toBe('모량신호장');
  });

  it('X-stop-name-suffix: 저장 이름이 접미사로 끝나면', async () => {
    const r = await qualityItems(db, 'X-stop-name-suffix', { limit: 100, offset: 0 });
    const ids = r.items.map((x) => x.entity_id);
    expect(ids).toContain('stn-fx-legacy');
    expect(ids).not.toContain('stn-fx-moryang');
    expect(ids).not.toContain('stn-fx-freight');
    expect(r.items.find((x) => x.entity_id === 'stn-fx-legacy')?.detail).toBe('전동신호장 → 표시 전동신호장신호장');
  });
});
