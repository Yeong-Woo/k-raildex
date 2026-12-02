import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

let t: TestApp;
const SRC = [{ source_id: 'src-fixture-notice' }];
const stationBody = (id: string, name: string) => ({ id, name_ko: name, checked_at: '2026-11-20', sources: SRC });

const req = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers = {}) =>
  t.app.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}), headers });

beforeAll(async () => {
  t = await startApp(); // AUTH_DEV_BYPASS=1
  // 같은 노선 안 공사 중 정거장(정거장 목록·순서 표 시험용). 픽스처의 연장 정거장은 연장 구간 노선(line-fx-ext, LG-3)에 있다
  const r = await req('POST', '/v1/admin/line_station', {
    id: 'ls-fx-one--fx-d',
    line_id: 'line-fx-one',
    station_id: 'stn-fx-d',
    seq: 4,
    status: 'under_construction',
    station_code: '104',
  });
  if (r.statusCode >= 300) throw new Error(`정거장 만들기 실패: ${r.body}`);
});
afterAll(async () => t?.close());

describe('개발 우회(AUTH_DEV_BYPASS)', () => {
  it('Cloudflare 를 거친 요청(Cf-Connecting-Ip·Cf-Ray)에는 우회하지 않는다', async () => {
    expect((await req('GET', '/v1/admin/station?limit=1')).statusCode).toBe(200);
    for (const h of [{ 'cf-connecting-ip': '203.0.113.5' }, { 'cf-ray': '8abc-ICN' }]) {
      const r = await req('GET', '/v1/admin/station?limit=1', undefined, h);
      expect(r.statusCode).toBe(401);
    }
  });
});

describe('목록·상세', () => {
  it('목록: 필터·정렬·쪽', async () => {
    const r = await req('GET', '/v1/admin/station?limit=2&offset=1&sort=-name_ko');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ total: 6, limit: 2, offset: 1 });
    expect(r.json().items.map((i: { name_ko: string }) => i.name_ko)).toEqual(['마', '라']);
    const ls = await req('GET', '/v1/admin/line-station?line_id=line-fx-two&sort=seq');
    expect(ls.json().items.map((i: { id: string }) => i.id)).toEqual(['ls-fx-two--fx-a', 'ls-fx-two--fx-e']);
    expect((await req('GET', '/v1/admin/plan?status=construction')).json().total).toBe(1);
    // 관계 필터(철도 노선·운영기관)
    expect((await req('GET', '/v1/admin/station?line=line-fx-two')).json().total).toBe(2);
    expect(
      (await req('GET', '/v1/admin/line?operator=op-fx-metro')).json().items.map((i: { id: string }) => i.id),
    ).toEqual(['line-fx-one']);
  });

  it('데이터 스키마: 표·관계·예시·추적', async () => {
    const g = (await req('GET', '/v1/admin/schema')).json();
    expect(g.tables.map((x: { name: string }) => x.name)).toEqual(
      expect.arrayContaining(['line', 'line_station', 'osm.relation']),
    );
    expect(g.relations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from_table: 'line_station',
          from_columns: ['line_id'],
          to_table: 'line',
          kind: 'fk',
        }),
        expect.objectContaining({ from_table: 'line_osm_map', to_table: 'osm.relation', kind: 'logical' }),
      ]),
    );
    const byName = new Map(g.tables.map((x: { name: string; label_ko: string | null }) => [x.name, x.label_ko]));
    expect(byName.get('station')).toBe('역 그룹');
    expect(byName.get('plan_line')).toBe('계획 노선');
    expect(byName.get('osm.relation')).toBe('OSM relation');
    const cases = (await req('GET', '/v1/admin/schema/cases')).json();
    expect(cases.items.length).toBeGreaterThan(5);
    const tr = (await req('GET', '/v1/admin/schema/trace?type=line&id=line-fx-one')).json();
    expect(tr.root).toBe('line:line-fx-one');
    expect(tr.nodes.map((n: { layer: string }) => n.layer)).toEqual(
      expect.arrayContaining(['line', 'line_station', 'station']),
    );
    expect(tr.edges).toEqual(expect.arrayContaining([expect.objectContaining({ via: 'line_station.station_id' })]));
    expect((await req('GET', '/v1/admin/schema/trace?type=line&id=line-nope')).statusCode).toBe(404);
    expect((await req('GET', '/v1/admin/schema/trace?type=source&id=x')).statusCode).toBe(400);
  });

  it('개체 지도 강조(map/focus)', async () => {
    const ln = (await req('GET', '/v1/admin/map/focus/line/line-fx-one')).json();
    expect(ln.primary.line_ids).toEqual(['line-fx-one']);
    expect(ln.context.station_ids.length).toBe(4);
    expect(ln.names['line-fx-one']).toBe(ln.name_ko);
    const st = (await req('GET', '/v1/admin/map/focus/station/stn-fx-a')).json();
    expect(st.primary.station_ids).toEqual(['stn-fx-a']);
    expect(st.context.line_ids).toEqual(expect.arrayContaining(['line-fx-one', 'line-fx-two']));
    const ls = (await req('GET', '/v1/admin/map/focus/line_station/ls-fx-two--fx-a')).json();
    expect(ls.primary.station_ids).toEqual(['stn-fx-a']);
    expect(ls.context.line_ids).toEqual(['line-fx-two']);
    expect((await req('GET', '/v1/admin/map/focus/line/line-nope')).statusCode).toBe(404);
    expect((await req('GET', '/v1/admin/map/focus/source/x')).statusCode).toBe(422);
  });

  it('정거장 순서 표·앞뒤(lines/:id/stops, stations/:id/stop-neighbors)', async () => {
    const r = (await req('GET', '/v1/admin/lines/line-fx-one/stops')).json();
    expect(r.items.map((s: { station_id: string }) => s.station_id)).toEqual([
      'stn-fx-a',
      'stn-fx-b',
      'stn-fx-c',
      'stn-fx-d',
    ]);
    expect(r.items[0]).toMatchObject({ station_code: '101', stop_class: 'station' });
    expect(r.items[0].next[0]).toMatchObject({ station_id: 'stn-fx-b', basis: 'sequence' });
    expect(r.items[0].connections).toEqual([expect.objectContaining({ line_id: 'line-fx-two' })]);
    const n = (await req('GET', '/v1/admin/stations/stn-fx-a/stop-neighbors')).json();
    expect(n.items.map((x: { line_id: string; direction: string }) => `${x.line_id}:${x.direction}`).sort()).toEqual([
      'line-fx-one:next',
      'line-fx-two:next',
    ]);
    expect((await req('GET', '/v1/admin/lines/line-nope/stops')).statusCode).toBe(404);
    expect((await req('GET', '/v1/admin/stations/stn-nope/stop-neighbors')).statusCode).toBe(404);
  });

  it('잘못된 쿼리 → 400/422, 모르는 종류 → 404', async () => {
    const bad = await req('GET', '/v1/admin/station?limit=1000');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatchObject({
      code: 'bad_request',
      details: [expect.objectContaining({ path: 'limit' })],
    });
    const sort = await req('GET', '/v1/admin/station?sort=geom');
    expect(sort.statusCode).toBe(422);
    expect(sort.json().error.code).toBe('validation');
    const unk = await req('GET', '/v1/admin/spaceship');
    expect(unk.statusCode).toBe(404);
    expect(unk.json().error.code).toBe('not_found');
    const noRoute = await req('GET', '/v1/nothing/here/at/all');
    expect(noRoute.statusCode).toBe(404);
    expect(noRoute.json().error.code).toBe('not_found');
  });

  it('상세: ETag·derived·referenced_by', async () => {
    const r = await req('GET', '/v1/admin/station/stn-fx-a');
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(r.headers.etag).toBe(`W/"${b.data.version}"`);
    expect(b.version).toBe(b.data.version);
    expect(b.data.names).toEqual([expect.objectContaining({ name: '가역' })]);
    expect(b.derived).toMatchObject({
      status: 'operating',
      areas: ['capital'],
      line_count: 2,
      review_status: 'unverified',
      opened: { value: '1990-01-01', precision: 'day' },
    });
    expect(b.referenced_by.total).toBeGreaterThan(0);
    expect(b.referenced_by.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ table: 'line_station', owner_type: 'line_station' })]),
    );
    const plan = (await req('GET', '/v1/admin/plan/plan-fx-ext')).json();
    expect(plan.derived).toMatchObject({
      stage: 'construction',
      target_open: { value: '2029-H2', precision: 'half', basis: 'press' },
      areas: ['capital'],
    });
    const line = (await req('GET', '/v1/admin/line/line-fx-one')).json();
    expect(line.derived).toEqual({ areas: ['capital'], branch_of_line_id: null, branch_line_ids: [] });
    expect((await req('GET', '/v1/admin/station/stn-fx-none')).statusCode).toBe(404);
  });

  it('lookup·reference·references', async () => {
    const l = (await req('GET', '/v1/admin/lookup?type=station&q=%EA%B0%80')).json();
    expect(l.items[0]).toMatchObject({ id: 'stn-fx-a', label: '가' });
    const ref = (await req('GET', '/v1/admin/reference')).json();
    expect(ref.codes.status).toEqual(expect.arrayContaining([{ value: 'operating', label: '운영 중' }]));
    expect(ref.regions.length).toBe(16);
    expect(ref.areas.map((a: { code: string }) => a.code)).toContain('capital');
    expect(Array.isArray(ref.external_systems)).toBe(true);
    const refs = (await req('GET', '/v1/admin/entities/line-fx-one/references')).json();
    expect(refs.type).toBe('line');
    // 계획은 연장 구간 노선(line-fx-ext)을 가리키고, 그 노선이 합칠 노선으로 시험 1호선을 가리킨다(LG-3)
    expect(refs.items.map((r: { table: string }) => r.table)).toEqual(expect.arrayContaining(['service_line', 'line']));
  });

  it('openapi.json', async () => {
    const r = await req('GET', '/v1/openapi.json');
    expect(r.statusCode).toBe(200);
    const doc = r.json();
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.components.schemas)).toEqual(
      expect.arrayContaining(['StationCreate', 'StationUpdate', 'StationRead', 'PlanRead', 'LineStationCreate']),
    );
    expect(doc.components.schemas.StationCreate.properties.name_ko).toBeDefined();
    expect(doc.paths['/v1/admin/line-station/{id}'].patch).toBeDefined();
  });
});

describe('쓰기', () => {
  it('생성 201·중복 409·형식 422·JSON 오류 400·dry_run', async () => {
    const dry = await req('POST', '/v1/admin/station?dry_run=true', stationBody('stn-fx-dry', '시험'));
    expect(dry.statusCode).toBe(200);
    expect(dry.json()).toMatchObject({ dry_run: true, data_version: null, id: 'stn-fx-dry' });
    expect((await req('GET', '/v1/admin/station/stn-fx-dry')).statusCode).toBe(404);

    const r = await req('POST', '/v1/admin/station?changeset_title=새 역', stationBody('stn-fx-new', '새역'));
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ id: 'stn-fx-new', version: 1, dry_run: false, warnings: [] });
    expect(r.json().changeset_id).toMatch(/^cs-/);
    expect(r.json().data_version).toBeGreaterThan(0);
    expect(r.headers.etag).toBe('W/"1"');

    const dup = await req('POST', '/v1/admin/station', stationBody('stn-fx-new', '새역'));
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('id_taken');

    const bad = await req('POST', '/v1/admin/station', { id: 'stn-fx-bad', name_ko: '' });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.code).toBe('validation');
    expect(bad.json().error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ rule: 'schema', path: expect.stringContaining('name_ko') })]),
    );

    const json = await t.app.inject({
      method: 'POST',
      url: '/v1/admin/station',
      headers: { 'content-type': 'application/json' },
      payload: '{nope',
    });
    expect(json.statusCode).toBe(400);
    expect(json.json().error.code).toBe('bad_request');
  });

  it('PATCH: If-Match 없음 428, 오래된 version 409, 성공 시 version+1', async () => {
    const none = await req('PATCH', '/v1/admin/station/stn-fx-new', { intro_text: 'a' });
    expect(none.statusCode).toBe(428);
    expect(none.json().error.code).toBe('precondition_required');
    const ok = await req('PATCH', '/v1/admin/station/stn-fx-new', { intro_text: 'a' }, { 'if-match': 'W/"1"' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ version: 2, data: { intro_text: 'a' } });
    expect(ok.headers.etag).toBe('W/"2"');
    const stale = await req('PATCH', '/v1/admin/station/stn-fx-new', { intro_text: 'b' }, { 'if-match': '1' });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toMatchObject({ code: 'version_conflict', current_version: 2 });
    const garbage = await req('PATCH', '/v1/admin/station/stn-fx-new', { intro_text: 'b' }, { 'if-match': 'abc' });
    expect(garbage.statusCode).toBe(400);
  });

  it('검증(dry run)', async () => {
    const good = await req('POST', '/v1/admin/station/validate', stationBody('stn-fx-val', '검증'));
    expect(good.statusCode).toBe(200);
    expect(good.json().valid).toBe(true);
    // 0072: 역 그룹에는 좌표 칸이 없다
    const bad = await req('POST', '/v1/admin/station/validate?id=stn-fx-new', { geom: { lat: 37.5, lng: 127 } });
    expect(bad.json()).toMatchObject({ valid: false, error: { code: 'validation' } });
    expect((await req('GET', '/v1/admin/station/stn-fx-val')).statusCode).toBe(404);
  });

  it('참조가 있으면 삭제 409 + 참조 목록', async () => {
    const r = await req('DELETE', '/v1/admin/station/stn-fx-a');
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('referenced');
    expect(r.json().error.references.length).toBeGreaterThan(0);
  });

  it('삭제·휴지통·복구·영구 삭제', async () => {
    const del = await req('DELETE', '/v1/admin/station/stn-fx-new', { reason: '시험 삭제' });
    expect(del.statusCode).toBe(200);
    expect(del.json().data.deleted_at).not.toBeNull();
    expect((await req('GET', '/v1/admin/station/stn-fx-new')).statusCode).toBe(404);
    expect((await req('GET', '/v1/admin/station/stn-fx-new?include_deleted=true')).statusCode).toBe(200);
    const trash = (await req('GET', '/v1/admin/trash')).json();
    expect(trash.items.map((i: { id: string }) => i.id)).toEqual(['stn-fx-new']);
    expect((await req('GET', '/v1/admin/trash?type=line')).json().total).toBe(0);

    const restore = await req('POST', '/v1/admin/station/stn-fx-new/restore');
    expect(restore.statusCode).toBe(200);
    expect(restore.json().data.deleted_at).toBeNull();
    const again = await req('POST', '/v1/admin/station/stn-fx-new/restore');
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('invalid_state');

    // 휴지통에 없으면 영구 삭제 불가
    expect((await req('DELETE', '/v1/admin/station/stn-fx-new?purge=true')).statusCode).toBe(409);
    await req('DELETE', '/v1/admin/station/stn-fx-new?reason=again');
    const purge = await req('DELETE', '/v1/admin/station/stn-fx-new?purge=true');
    expect(purge.statusCode).toBe(200);
    expect(purge.json()).toMatchObject({ id: 'stn-fx-new', data: null });
    expect((await req('GET', '/v1/admin/station/stn-fx-new?include_deleted=true')).statusCode).toBe(404);
    // id 영구 예약
    expect((await req('POST', '/v1/admin/station', stationBody('stn-fx-new', '재사용'))).statusCode).toBe(409);
  });

  it('이력', async () => {
    await req('POST', '/v1/admin/station', stationBody('stn-fx-hist', '이력'));
    await req('PATCH', '/v1/admin/station/stn-fx-hist', { intro_text: 'x' }, { 'if-match': '1' });
    const h = (await req('GET', '/v1/admin/station/stn-fx-hist/history')).json();
    expect(h.total).toBe(2);
    expect(h.items.map((i: { op: string }) => i.op)).toEqual(['update', 'create']);
    expect(h.items[0]).toMatchObject({ origin: 'admin_edit', entity_id: 'stn-fx-hist' });
  });

  it('ID 변경(옛 id 이력 포함)', async () => {
    const r = await req('POST', '/v1/admin/entities/stn-fx-hist/rename', { new_id: 'stn-fx-renamed', reason: '표기' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ id: 'stn-fx-renamed', old_id: 'stn-fx-hist' });
    expect((await req('GET', '/v1/admin/station/stn-fx-renamed')).statusCode).toBe(200);
    expect((await req('GET', '/v1/admin/station/stn-fx-hist')).statusCode).toBe(404);
    const h = (await req('GET', '/v1/admin/station/stn-fx-renamed/history')).json();
    expect(h.items.map((i: { op: string }) => i.op)).toEqual(['rename_id', 'update', 'create']);
    const bad = await req('POST', '/v1/admin/entities/stn-fx-renamed/rename', { new_id: 'line-wrong' });
    expect(bad.statusCode).toBe(422);
    expect((await req('POST', '/v1/admin/entities/stn-none/rename', { new_id: 'stn-x' })).statusCode).toBe(404);
  });
});

describe('정거장 목록', () => {
  const url = '/v1/admin/lines/line-fx-one/stations';
  type Ls = { id: string; seq: number; version: number; station_id: string; station_name_ko: string };

  it('GET: 순서대로', async () => {
    const r = (await req('GET', url)).json();
    expect(r.items.map((i: Ls) => i.id)).toEqual([
      'ls-fx-one--fx-a',
      'ls-fx-one--fx-b',
      'ls-fx-one--fx-c',
      'ls-fx-one--fx-d',
    ]);
    expect(r.items[0].station_name_ko).toBe('가');
    // 역 쪽 종류·좌표(지도 편집기가 화물역·신호장 좌표도 찾게)
    expect(r.items[0].station_kind).toBe('station');
    expect(r.items[0].station_geom).toEqual({ lng: expect.any(Number), lat: expect.any(Number) });
  });

  it('PUT: 순서 뒤집기(seq 맞바꿈은 지연 유일 제약이 받아 준다)', async () => {
    const cur = (await req('GET', url)).json().items as Ls[];
    const items = [...cur].reverse().map((i) => ({ id: i.id, version: i.version }));
    const r = await req('PUT', url, { items });
    expect(r.statusCode).toBe(200);
    expect(r.json().items.map((i: Ls) => i.id)).toEqual(cur.map((i) => i.id).reverse());
    expect(r.json().items.map((i: Ls) => i.seq)).toEqual([1, 2, 3, 4]);
    expect(r.json().ops.every((o: { op: string }) => o.op === 'update')).toBe(true);
    // 같은 목록 다시 → 바뀐 것 없음
    const same = await req('PUT', url, { items: r.json().items.map((i: Ls) => ({ id: i.id })) });
    expect(same.json()).toMatchObject({ changeset_id: null, ops: [] });
  });

  it('PUT: 오래된 version → 409, 다른 노선의 id → 422', async () => {
    const cur = (await req('GET', url)).json().items as Ls[];
    const stale = await req('PUT', url, { items: [...cur].reverse().map((i) => ({ id: i.id, version: 1 })) });
    expect(stale.statusCode).toBe(409);
    const other = await req('PUT', url, { items: [{ id: 'ls-fx-two--fx-a' }] });
    expect(other.statusCode).toBe(422);
  });

  it('PUT: 원래 순서로 + 행 하나 빼고 새 역 추가(삭제된 행의 seq 는 건너뛴다)', async () => {
    const items = [
      { id: 'ls-fx-one--fx-a' },
      { id: 'ls-fx-one--fx-b' },
      { id: 'ls-fx-one--fx-c' },
      { station_id: 'stn-fx-e', status: 'planned', station_code: '105' },
    ];
    const r = await req('PUT', url, { items });
    expect(r.statusCode).toBe(200);
    const after = r.json().items as (Ls & { status: string })[];
    expect(after.map((i) => i.id)).toEqual([
      'ls-fx-one--fx-a',
      'ls-fx-one--fx-b',
      'ls-fx-one--fx-c',
      'ls-fx-one--fx-e',
    ]);
    // 삭제된 d 는 seq 1(뒤집힌 상태) 을 차지하므로 새 seq 는 2부터
    expect(after.map((i) => i.seq)).toEqual([2, 3, 4, 5]);
    expect(after[3]!.status).toBe('planned');
    expect(r.json().ops.map((o: { op: string }) => o.op)).toContain('delete');
    // 휴지통의 d 를 복구해도 seq 충돌이 없다
    const restore = await req('POST', '/v1/admin/line-station/ls-fx-one--fx-d/restore');
    expect(restore.statusCode).toBe(200);
  });

  it('PUT: 정차 패턴이 가리키는 행을 빼면 409', async () => {
    const cur = (await req('GET', url)).json().items as Ls[];
    const r = await req('PUT', url, {
      items: cur.filter((i) => i.id !== 'ls-fx-one--fx-b').map((i) => ({ id: i.id })),
    });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('referenced');
  });
});

describe('역 병합', () => {
  it('stn-fx-e → stn-fx-b', async () => {
    const pv = await req('GET', '/v1/admin/stations/stn-fx-e/merge-preview?into_id=stn-fx-b');
    expect(pv.statusCode).toBe(200);
    expect(pv.json()).toMatchObject({
      from: { id: 'stn-fx-e' },
      into: { id: 'stn-fx-b' },
      line_stations: expect.arrayContaining([
        expect.objectContaining({ id: 'ls-fx-two--fx-e', action: 'move' }),
        expect.objectContaining({ id: 'ls-fx-one--fx-e', action: 'combine', twin_id: 'ls-fx-one--fx-b' }),
      ]),
      adds_former_name: true,
    });
    expect((await req('GET', '/v1/admin/stations/stn-fx-e/merge-preview')).statusCode).toBe(400);
    const dry = await req('POST', '/v1/admin/stations/stn-fx-e/merge?dry_run=true', { into_id: 'stn-fx-b' });
    expect(dry.statusCode).toBe(200);
    expect((await req('GET', '/v1/admin/station/stn-fx-e')).statusCode).toBe(200);
    const r = await req('POST', '/v1/admin/stations/stn-fx-e/merge', { into_id: 'stn-fx-b', reason: '같은 역' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ id: 'stn-fx-b', merged_id: 'stn-fx-e' });
    expect((await req('GET', '/v1/admin/station/stn-fx-e')).statusCode).toBe(404);
    const b = (await req('GET', '/v1/admin/station/stn-fx-b')).json();
    expect(b.data.names.map((n: { name: string }) => n.name)).toContain('마');
    const bad = await req('POST', '/v1/admin/stations/stn-fx-b/merge', { into_id: 'stn-fx-b' });
    expect(bad.statusCode).toBe(422);
  });
});

describe('계획에 노선 더하기(LG.6, plans/:id/lines)', () => {
  const ver = async (id: string) => (await req('GET', `/v1/admin/plan/${id}`)).json().version as number;

  it('새 노선: 착공 전 노선(상태 비움)과 계획 연결을 한 변경 묶음으로, 오래된 version 은 409', async () => {
    const v = await ver('plan-fx-withdrawn');
    const stale = await req('POST', '/v1/admin/plans/plan-fx-withdrawn/lines', {
      plan_version: v + 5,
      line: { id: 'line-fx-wd', name_ko: '철회 신선' },
      link: { role: 'new' },
    });
    expect(stale.statusCode).toBe(409);
    const r = await req('POST', '/v1/admin/plans/plan-fx-withdrawn/lines', {
      plan_version: v,
      line: { id: 'line-fx-wd', name_ko: '철회 신선' },
      link: { role: 'new' },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ line_id: 'line-fx-wd', ops: 2 });
    const line = (await req('GET', '/v1/admin/line/line-fx-wd')).json().data;
    expect(line).toMatchObject({
      status: null,
      category: null,
      sources: [expect.objectContaining({ source_id: 'src-fixture-notice' })],
    });
    const plan = (await req('GET', '/v1/admin/plan/plan-fx-withdrawn')).json().data;
    expect(plan.lines).toEqual([
      expect.objectContaining({ line_id: 'line-fx-wd', role: 'new', is_representative: true }),
    ]);
  });

  it('다른 안: 기준 안의 분류·합칠 노선을 물려받고 정거장(역 그룹)을 복사, 대표 근거가 없으면 거부(V-H22)', async () => {
    const body = (v: number, extra: Record<string, unknown> = {}) => ({
      plan_version: v,
      line: { id: 'line-fx-ext-b', alternative_name: 'B안' },
      link: { role: 'new' },
      alternative_of: { line_id: 'line-fx-ext', base_alternative_name: 'A안', copy_stops: true },
      ...extra,
    });
    const bad = await req('POST', '/v1/admin/plans/plan-fx-ext/lines', body(await ver('plan-fx-ext')));
    expect(bad.statusCode).toBe(422);
    expect(JSON.stringify(bad.json())).toContain('V-H22');
    const r = await req(
      'POST',
      '/v1/admin/plans/plan-fx-ext/lines',
      body(await ver('plan-fx-ext'), { representative: { note: '시험: 기본계획 노선안' } }),
    );
    expect(r.statusCode).toBe(200);
    const b = (await req('GET', '/v1/admin/line/line-fx-ext-b')).json().data;
    expect(b).toMatchObject({
      alternative_name: 'B안',
      category: 'metro',
      rail_class: 'urban',
      parent_line_id: 'line-fx-one',
      status: null,
    });
    expect((await req('GET', '/v1/admin/line/line-fx-ext')).json().data.alternative_name).toBe('A안');
    const stops = (await req('GET', '/v1/admin/lines/line-fx-ext-b/stations')).json().items;
    expect(stops.map((s: { station_id: string; status: string }) => [s.station_id, s.status])).toEqual([
      ['stn-fx-d', 'planned'],
    ]);
    const plan = (await req('GET', '/v1/admin/plan/plan-fx-ext')).json().data;
    expect(
      plan.lines.map((l: Record<string, unknown>) => [l.line_id, l.role, l.is_representative, l.representative_note]),
    ).toEqual([
      ['line-fx-ext', 'extends', true, '시험: 기본계획 노선안'],
      ['line-fx-ext-b', 'extends', false, null],
    ]);
  });
});

describe('정거장 좌표 한꺼번에 고치기(line-stations/coords, 0072)', () => {
  it('여러 정거장을 한 변경 묶음으로, 근사 표시·빌리기는 지우고 근거 출처는 geom 필드로, 오래된 version 은 409', async () => {
    const ver = async (id: string) => (await req('GET', `/v1/admin/line_station/${id}`)).json().version as number;
    const stale = await req('POST', '/v1/admin/line-stations/coords', {
      items: [
        { id: 'ls-fx-one--fx-b', geom: { lat: 37.481, lng: 127.051 }, version: (await ver('ls-fx-one--fx-b')) + 9 },
      ],
      coord_source: 'manual',
    });
    expect(stale.statusCode).toBe(409);
    const r = await req('POST', '/v1/admin/line-stations/coords', {
      items: [
        { id: 'ls-fx-one--fx-b', geom: { lat: 37.481, lng: 127.051 }, version: await ver('ls-fx-one--fx-b') },
        { id: 'ls-fx-ext--fx-d', geom: { lat: 37.421, lng: 127.151 } },
        // 빌리던 정거장(시험 2호선 가)은 자기 좌표를 갖고 빌리기가 풀린다
        { id: 'ls-fx-two--fx-a', geom: { lat: 37.5001, lng: 127.0001 } },
      ],
      coord_source: 'official',
      source_id: 'src-fixture-notice',
      note: '시험: 노선도 대조',
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ count: 3 });
    const cs = (await req('GET', `/v1/admin/changesets/${r.json().changeset_id}`)).json();
    expect(cs.ops.map((o: { entity_id: string }) => o.entity_id).sort()).toEqual([
      'ls-fx-ext--fx-d',
      'ls-fx-one--fx-b',
      'ls-fx-two--fx-a',
    ]);
    const d = (await req('GET', '/v1/admin/line_station/ls-fx-ext--fx-d')).json().data;
    expect(d).toMatchObject({ geom: { lat: 37.421, lng: 127.151 }, coord_source: 'official', coord_basis: null });
    const b = (await req('GET', '/v1/admin/line_station/ls-fx-one--fx-b')).json().data;
    expect(b.sources).toContainEqual(expect.objectContaining({ source_id: 'src-fixture-notice', field: 'geom' }));
    const a2 = (await req('GET', '/v1/admin/line_station/ls-fx-two--fx-a')).json().data;
    expect(a2).toMatchObject({ coord_same_as_id: null, coord_source: 'official' });
  });
});
