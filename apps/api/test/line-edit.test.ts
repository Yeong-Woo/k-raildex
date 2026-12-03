/** 철도 노선 통합 편집(POST /v1/admin/lines/:id/edit) — 정거장 목록·좌표·노선 값을 변경 묶음 하나로 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

let t: TestApp;
const req = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  t.app.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}) });

beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => t?.close());

type Ls = { id: string; version: number; station_id: string; km: number | null } & Record<string, unknown>;
const url = '/v1/admin/lines/line-fx-two/edit';
// 관리 앱(lib/line-stations toPutItems)처럼 서버가 붙인 칸은 빼고 보낸다
const SERVER = [
  'seq',
  'line_id',
  'created_at',
  'updated_at',
  'deleted_at',
  'last_changeset_id',
  'station_name_ko',
  'station_kind',
  'station_geom',
  'borrowed_from_id',
];
const stations = async () =>
  ((await req('GET', '/v1/admin/lines/line-fx-two/stations')).json().items as Ls[]).map(
    (x) => Object.fromEntries(Object.entries(x).filter(([k]) => !SERVER.includes(k))) as Ls,
  );
const changesetCount = async () => Number((await t.fx.client.query(`SELECT count(*) AS n FROM changeset`)).rows[0].n);

describe('철도 노선 통합 편집', () => {
  it('빈 본문은 아무것도 하지 않는다 · 허용하지 않는 노선 값은 422', async () => {
    const r = await req('POST', url, {});
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ changeset_id: null, ops: [] });
    const bad = await req('POST', url, { line: { data: { name_ko: '다른 이름' } } });
    expect(bad.statusCode).toBe(400);
  });

  it('dry_run 은 바뀌는 개체만 알려 주고 저장하지 않는다', async () => {
    const before = await changesetCount();
    const cur = await stations();
    const r = await req('POST', `${url}?dry_run=true`, {
      stations: { items: cur.map((x, i) => (i === 0 ? { ...x, km: 1.5 } : x)) },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().dry_run).toBe(true);
    expect(r.json().ops).toEqual([{ op: 'update', entity_type: 'line_station', entity_id: cur[0]!.id, changed: true }]);
    expect(await changesetCount()).toBe(before);
    expect((await stations())[0]!.km).toBe(cur[0]!.km);
  });

  it('정거장 값 + 같은 정거장의 좌표 + 노선 OSM 대응이 변경 묶음 하나가 된다', async () => {
    const before = await changesetCount();
    const cur = await stations();
    const line = (await req('GET', '/v1/admin/line/line-fx-two')).json();
    const r = await req('POST', url, {
      stations: { items: cur.map((x, i) => (i === 0 ? { ...x, km: 2.5 } : x)) },
      coords: {
        items: [
          { id: cur[0]!.id, geom: { lat: 37.51, lng: 127.01 } },
          { id: cur[1]!.id, geom: { lat: 37.52, lng: 127.02 } },
        ],
        coord_source: 'manual',
      },
      line: {
        version: line.version,
        data: {
          osm_map: {
            relation_ids: [],
            way_names: ['시험 2호선'],
            connect_terminals: false,
            note: null,
            exclude_way_ids: [],
            auto: true,
          },
        },
      },
    });
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.changeset_id).toMatch(/^cs-/);
    // 첫 정거장은 목록 변경과 좌표가 한 op 로 합쳐진다
    expect(body.ops.map((o: { entity_id: string }) => o.entity_id)).toEqual([cur[0]!.id, cur[1]!.id, 'line-fx-two']);
    expect(await changesetCount()).toBe(before + 1);
    const first = (await req('GET', `/v1/admin/line_station/${cur[0]!.id}`)).json().data;
    expect(first).toMatchObject({ km: 2.5, geom: { lat: 37.51, lng: 127.01 }, coord_source: 'manual' });
    expect((await req('GET', '/v1/admin/line/line-fx-two')).json().data.osm_map.way_names).toEqual(['시험 2호선']);
  });

  it('정거장 서랍 값(주소·좌표 출처)은 같은 정거장의 목록 변경과 한 op 로 — 다른 노선 정거장·허용하지 않는 칸은 막는다', async () => {
    const cur = await stations();
    const r = await req('POST', url, {
      stations: { items: cur.map((x, i) => (i === 0 ? { ...x, station_code: 'T01' } : x)) },
      stop_values: [{ id: cur[0]!.id, data: { address_road: '시험특별시 시험로 1', coord_note: '통합 편집 시험' } }],
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().ops).toHaveLength(1);
    const first = (await req('GET', `/v1/admin/line_station/${cur[0]!.id}`)).json().data;
    expect(first).toMatchObject({
      station_code: 'T01',
      address_road: '시험특별시 시험로 1',
      coord_note: '통합 편집 시험',
    });
    const other = await req('POST', url, { stop_values: [{ id: 'ls-fx-one--fx-a', data: { coord_note: 'x' } }] });
    expect(other.statusCode).toBe(422);
    const badKey = await req('POST', url, { stop_values: [{ id: cur[0]!.id, data: { km: 3 } }] });
    expect(badKey.statusCode).toBe(400);
  });

  it('노선 version 이 다르면 409 — 아무것도 저장하지 않는다', async () => {
    const before = await changesetCount();
    const cur = await stations();
    const r = await req('POST', url, {
      stations: { items: cur.map((x, i) => (i === 0 ? { ...x, km: 9 } : x)) },
      line: { version: 1, data: { geometry_source: null, geometry_source_note: null } },
    });
    expect(r.statusCode).toBe(409);
    expect(await changesetCount()).toBe(before);
    expect((await stations())[0]!.km).toBe(2.5);
  });
});
