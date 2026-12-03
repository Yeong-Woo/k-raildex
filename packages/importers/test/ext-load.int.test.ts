/**
 * ext-load 통합 시험(Testcontainers PostGIS): 작은 받은 자료 폴더 → 원본 층·정규화 층·대응(코드·레일포털 경유·이름)·대조 뷰,
 * 다시 적재하면 바뀜·빠짐을 세고 수동 대응은 남는다.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { applyChangeset, ensureServiceUser, fixtureOps } from '@k-raildex/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runImporter } from '../src';

let fx: FreshDb;
const dirs: string[] = [];

const KRIC = (stin: string, name: string, extra: Record<string, unknown> = {}) => ({
  _params: { railOprIsttCd: 'S1', lnCd: '1' },
  railOprIsttCd: 'S1',
  lnCd: '1',
  stinCd: stin,
  stinNm: name,
  stinNmEng: null,
  ...extra,
});

function writeResults(files: Record<string, Record<string, unknown>[]>): string {
  const dir = mkdtempSync(join(tmpdir(), 'ext-'));
  dirs.push(dir);
  for (const [path, rows] of Object.entries(files)) {
    const [provider, id] = path.split('/') as [string, string];
    mkdirSync(join(dir, provider), { recursive: true });
    writeFileSync(
      join(dir, provider, `${id}.json`),
      JSON.stringify({ endpoint_id: id, name_ko: id, provider, fetched_at: '2026-12-03T10:00:00+09:00', rows }),
    );
  }
  return dir;
}

const FIRST = {
  'kric/kric-station-info': [
    KRIC('101', '가역', {
      stinNmEng: 'Ga',
      roadNmAdr: '서울시 중구 세종대로 지하2(남대문로 5가) 덧말',
      lonmAdr: '서울특별시 중구 남대문로5가 73-6 가역(1호선)',
      stinLocLat: 37.5001,
      stinLocLon: 127.0001,
    }),
    KRIC('102', '나'),
    KRIC('999', '없는역'),
  ],
  'tago/tago-subway-station-list': [
    { subwayStationId: 'MTRS11101', subwayStationName: '가', subwayRouteName: '1호선' },
  ],
  'data_go_kr/odcloud-kr-seoul1-location': [
    { 철도운영기관명: '서울교통공사', 선명: '1호선', 역명: '나', 위도: '37.48', 경도: '127.05' },
    { 철도운영기관명: '서울교통공사', 선명: '99호선', 역명: '가', 위도: '37.5', 경도: '127.0' },
  ],
  'data_go_kr/odcloud-korail-station-location': [{ 역명: '다', 위도: '37.45', 경도: '127.1', 지역본부: '시험본부' }],
  // 정의 없는 파일(시간표 등)은 건너뛴다
  'data_go_kr/odcloud-seoul-metro-timetable': [{ a: 1 }],
};

const q = async <T>(sql: string, p: unknown[] = []) => (await fx.client.query(sql, p)).rows as T[];

describe('ext-load', () => {
  beforeAll(async () => {
    fx = await freshDb();
    const author = await ensureServiceUser(fx.client, 'system', 'test');
    await applyChangeset(fx.client, {
      title: '픽스처',
      origin: 'legacy_migration',
      author_id: author,
      ops: [
        ...fixtureOps(),
        {
          op: 'update',
          entity_type: 'line_station',
          id: 'ls-fx-one--fx-a',
          data: { external_refs: [{ system: 'tago_subway', code: 'MTRS11101' }] },
        },
        {
          op: 'update',
          entity_type: 'line_station',
          id: 'ls-fx-one--fx-b',
          data: { external_refs: [{ system: 'tago_subway', code: 'MTRS11102' }] },
        },
      ],
    });
  });
  afterAll(async () => {
    await fx?.close();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  it('첫 적재: 원본·정규화·대응·대조', async () => {
    const r = await runImporter(fx.client, 'ext-load', { fromRaw: writeResults(FIRST) });
    expect(r.runId).toBeGreaterThan(0);
    expect(r.stats['kric-station-info']).toMatchObject({ rows: 3, normalized: 3, added: 3, changed: 0, removed: 0 });
    expect(r.stats.skipped).toEqual(['odcloud-seoul-metro-timetable']);

    const st = await q<{ address_road: string; address_jibun: string; name_key: string }>(
      `SELECT address_road, address_jibun, name_key FROM ext.station_record WHERE dataset_id = 'kric-station-info' AND record_key = 'S1|1|101'`,
    );
    expect(st[0]).toEqual({
      address_road: '서울특별시 중구 세종대로 지하2(남대문로 5가)',
      address_jibun: '서울특별시 중구 남대문로5가 73-6',
      name_key: '가',
    });
    // payload 에 _params 는 넣지 않는다
    expect(
      (await q<{ p: unknown }>(`SELECT payload ? '_params' AS p FROM ext.raw_record WHERE record_key = 'S1|1|101'`))[0]!
        .p,
    ).toBe(false);

    const m = await q<{ dataset_id: string; record_key: string; entity_id: string; method: string }>(
      `SELECT dataset_id, record_key, entity_id, method FROM ext.match ORDER BY 1, 2`,
    );
    expect(m).toEqual([
      { dataset_id: 'kric-station-info', record_key: 'S1|1|101', entity_id: 'ls-fx-one--fx-a', method: 'code' },
      { dataset_id: 'kric-station-info', record_key: 'S1|1|102', entity_id: 'ls-fx-one--fx-b', method: 'code' },
      { dataset_id: 'odcloud-korail-station-location', record_key: '다', entity_id: 'stn-fx-c', method: 'name' },
      {
        dataset_id: 'odcloud-kr-seoul1-location',
        record_key: '서울교통공사|1호선|나',
        entity_id: 'ls-fx-one--fx-b',
        method: 'kric',
      },
      { dataset_id: 'tago-subway-station-list', record_key: 'MTRS11101', entity_id: 'ls-fx-one--fx-a', method: 'code' },
    ]);
    expect(await q(`SELECT dataset_id, record_key, reason FROM ext.match_issue ORDER BY 1, 2`)).toEqual([
      { dataset_id: 'kric-station-info', record_key: 'S1|1|999', reason: 'no_candidate' },
      { dataset_id: 'odcloud-kr-seoul1-location', record_key: '서울교통공사|99호선|가', reason: 'no_alias' },
    ]);

    const cmp = await q<{ field: string; status: string; distance_m: number | null }>(
      `SELECT field, status, round(distance_m)::int AS distance_m FROM ext.v_station_compare
        WHERE dataset_id = 'kric-station-info' AND record_key = 'S1|1|101' ORDER BY field`,
    );
    const by = Object.fromEntries(cmp.map((c) => [c.field, c]));
    expect(by.name!.status).toBe('same'); // 가역 = 가
    expect(by.stn_no!.status).toBe('same'); // 101
    expect(by.address_road!.status).toBe('ours_blank');
    expect(by.geom!.status).toBe('same');
    expect(by.geom!.distance_m).toBeLessThan(100);
  });

  it('다시 적재: 바뀜·빠짐을 세고, 수동 대응은 남는다', async () => {
    await fx.client.query(
      `INSERT INTO ext.match (dataset_id, record_key, entity_type, entity_id, method) VALUES ('kric-station-info', 'S1|1|999', 'line_station', 'ls-fx-one--fx-c', 'manual')`,
    );
    const second = {
      ...FIRST,
      'kric/kric-station-info': [
        FIRST['kric/kric-station-info'][0]!,
        KRIC('102', '나', { roadNmAdr: '서울특별시 시험로 2' }),
        KRIC('999', '없는역'),
      ],
      'tago/tago-subway-station-list': [],
    };
    const r = await runImporter(fx.client, 'ext-load', { fromRaw: writeResults(second) });
    expect(r.stats['kric-station-info']).toMatchObject({ rows: 3, added: 0, changed: 1, removed: 0 });
    expect(r.stats['tago-subway-station-list']).toMatchObject({ rows: 0, removed: 1 });
    // 빠진 기록은 원본 층에 남되(마지막으로 본 적재가 옛것), 정규화 층에서는 빠진다
    expect((await q(`SELECT 1 FROM ext.raw_record WHERE dataset_id = 'tago-subway-station-list'`)).length).toBe(1);
    expect((await q(`SELECT 1 FROM ext.station_record WHERE dataset_id = 'tago-subway-station-list'`)).length).toBe(0);
    const ch = await q<{ changed: boolean }>(
      `SELECT r.changed_load_id = r.last_load_id AS changed FROM ext.raw_record r WHERE r.dataset_id = 'kric-station-info' ORDER BY r.record_key`,
    );
    expect(ch.map((c) => c.changed)).toEqual([false, true, false]);
    expect((await q<{ method: string }>(`SELECT method FROM ext.match WHERE record_key = 'S1|1|999'`))[0]!.method).toBe(
      'manual',
    );
    expect((await q(`SELECT 1 FROM ext.match_issue WHERE record_key = 'S1|1|999'`)).length).toBe(0);
  });

  it('dry-run 은 아무것도 남기지 않는다', async () => {
    const before = (await q<{ n: number }>(`SELECT count(*)::int AS n FROM ext.load`))[0]!.n;
    const r = await runImporter(fx.client, 'ext-load', { fromRaw: writeResults(FIRST), dryRun: true });
    expect(r.runId).toBeNull();
    expect((await q<{ n: number }>(`SELECT count(*)::int AS n FROM ext.load`))[0]!.n).toBe(before);
  });
});
