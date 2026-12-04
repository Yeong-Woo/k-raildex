/**
 * 시험·개발용 소규모 일관 데이터(WP 2.9). 도메인 적용기로 넣는다(적용기 시험 겸용).
 * 망: 노선 4(운영 2 + 공사 중 연장 구간 노선 1 + 착공 전 대체 신선 1), 역 6, 계획 3(연장·대체·철회), 운행 노선 1(급행 패턴).
 * LG(0066): 지도 선형·신설 정거장은 노선에 — 연장은 연장 구간 노선(합칠 노선 = 시험 1호선, LG-3), 계획은 노선을 가리킨다.
 */
import type { Op } from './applier';

const D = '2026-11-20';
const SRC = 'src-fixture-notice';
const src = [{ source_id: SRC }];

/**
 * 0072: 좌표·주소는 정거장에 둔다. 픽스처는 읽기 쉽게 역 그룹에 적고, 여기서 이관 규칙대로 옮긴다 —
 * 역 그룹의 첫 정거장(픽스처 순서)에 좌표·좌표 출처·근거·질의·주소, 같은 역 그룹의 나머지 정거장은 그 정거장을 빌린다.
 * 정거장이 없는 역 그룹의 좌표는 버린다(정거장이 없으면 위치도 없다).
 */
const PLACE_KEYS = [
  'geom',
  'coord_source',
  'coord_basis',
  'coord_query',
  'coord_note',
  'address_road',
  'address_jibun',
] as const;
export function placeOnStops(ops: Op[]): Op[] {
  const place = new Map<string, Record<string, unknown>>();
  for (const op of ops) {
    if (op.op !== 'create' || op.entity_type !== 'station') continue;
    const d = op.data as Record<string, unknown>;
    const picked: Record<string, unknown> = {};
    for (const k of PLACE_KEYS)
      if (k in d) {
        picked[k] = d[k];
        delete d[k];
      }
    if (Object.keys(picked).length) place.set(String(d.id), picked);
  }
  const first = new Map<string, string>();
  for (const op of ops) {
    if (op.op !== 'create' || op.entity_type !== 'line_station') continue;
    const d = op.data as Record<string, unknown>;
    const sid = String(d.station_id);
    const p = place.get(sid);
    if (!p) continue;
    const head = first.get(sid);
    if (!head) {
      first.set(sid, String(d.id));
      Object.assign(d, p);
    } else if (p.geom) d.coord_same_as_id = head;
  }
  return ops;
}

/**
 * 0009 PL: 계획 사업 생성 op 의 `refs`(옛 반영 내역 모양)를 반영 항목 생성 op 로 바꾼다 — 픽스처·시험을 읽기 쉽게 두기 위한 도구.
 * 항목 id = pi-<상위 계획 꼬리>-<사업 꼬리>[-n], 사업 생성 op 바로 뒤에 붙인다.
 */
export function expandPlanRefs(ops: Op[]): Op[] {
  const out: Op[] = [];
  const used = new Set<string>();
  for (const op of ops) {
    out.push(op);
    if (op.op !== 'create' || op.entity_type !== 'plan') continue;
    const d = op.data as Record<string, unknown>;
    const refs = d.refs as Record<string, unknown>[] | undefined;
    if (!refs) continue;
    delete d.refs;
    for (const r of refs) {
      const base = `pi-${String(r.program_id).replace(/^pp-/, '')}-${String(d.id).replace(/^plan-/, '')}`;
      let id = base;
      for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
      used.add(id);
      out.push({
        op: 'create',
        entity_type: 'plan_item',
        data: { id, ...r, checked_at: (d.checked_at as string | undefined) ?? D, plans: [{ plan_id: d.id }] },
      });
    }
  }
  return out;
}

export function fixtureOps(): Op[] {
  const station = (
    id: string,
    name: string,
    region: string,
    lng: number,
    lat: number,
    extra: Record<string, unknown> = {},
  ): Op => ({
    op: 'create',
    entity_type: 'station',
    data: {
      id,
      name_ko: name,
      region_code: region,
      geom: { lat, lng },
      coord_source: 'official',
      checked_at: D,
      sources: src,
      ...extra,
    },
  });
  const ls = (
    id: string,
    line: string,
    stn: string,
    seq: number,
    status: string,
    extra: Record<string, unknown> = {},
  ): Op => ({
    op: 'create',
    entity_type: 'line_station',
    data: { id, line_id: line, station_id: stn, seq, status, ...extra },
  });
  return expandPlanRefs(
    placeOnStops([
      {
        op: 'create',
        entity_type: 'source',
        data: {
          id: SRC,
          title: '시험용 고시',
          publisher: '국토교통부',
          type: 'notice',
          license: '공공저작물',
          license_class: 'public_work',
          retrieved_at: D,
          checked_at: D,
        },
      },
      {
        op: 'create',
        entity_type: 'operator',
        data: {
          id: 'op-fx-metro',
          name_ko: '시험교통공사',
          kind: 'local_corp',
          status: 'active',
          checked_at: D,
          sources: src,
        },
      },
      station('stn-fx-a', '가', '11', 127.0, 37.5, { names: [{ name: '가역', kind: 'alias' }] }),
      station('stn-fx-b', '나', '11', 127.05, 37.48),
      station('stn-fx-c', '다', '41', 127.1, 37.45),
      station('stn-fx-d', '라', '41', 127.15, 37.42, {
        coord_source: 'derived',
        coord_basis: 'district',
        coord_query: '경기도 시험시 시험동',
      }),
      station('stn-fx-e', '마', '41', 127.0, 37.4),
      {
        op: 'create',
        entity_type: 'station',
        data: {
          id: 'stn-fx-closed',
          name_ko: '바',
          region_code: '26',
          own_status: 'closed',
          own_closed: { value: '2001', precision: 'year' },
          checked_at: D,
          sources: src,
        },
      },
      {
        op: 'create',
        entity_type: 'line',
        data: {
          id: 'line-fx-one',
          name_ko: '시험 1호선',
          category: 'metro',
          rail_class: 'urban',
          status: 'operating',
          opened: { value: '1990-01-01', precision: 'day' },
          color: '#0052A4',
          regions: ['11', '41'],
          operators: [{ operator_id: 'op-fx-metro' }],
          checked_at: D,
          sources: src,
        },
      },
      {
        op: 'create',
        entity_type: 'line',
        data: {
          id: 'line-fx-two',
          name_ko: '시험 2호선',
          category: 'conventional',
          rail_class: 'conventional',
          status: 'operating',
          opened: { value: '2005', precision: 'year' },
          regions: ['11', '41'],
          checked_at: D,
          sources: src,
        },
      },
      ls('ls-fx-one--fx-a', 'line-fx-one', 'stn-fx-a', 1, 'operating', {
        station_code: '101',
        opened: { value: '1990-01-01', precision: 'day' },
      }),
      ls('ls-fx-one--fx-b', 'line-fx-one', 'stn-fx-b', 2, 'operating', {
        station_code: '102',
        opened: { value: '1990-01-01', precision: 'day' },
      }),
      ls('ls-fx-one--fx-c', 'line-fx-one', 'stn-fx-c', 3, 'operating', {
        station_code: '103',
        opened: { value: '1990-01-01', precision: 'day' },
      }),
      ls('ls-fx-two--fx-a', 'line-fx-two', 'stn-fx-a', 1, 'operating', {
        name_ko: '가(2호선)',
        opened: { value: '2005-06', precision: 'month' },
      }),
      ls('ls-fx-two--fx-e', 'line-fx-two', 'stn-fx-e', 2, 'operating', {
        opened: { value: '2005-06', precision: 'month' },
      }),
      {
        op: 'update',
        entity_type: 'line',
        id: 'line-fx-one',
        data: { start_station_id: 'stn-fx-a', end_station_id: 'stn-fx-c' },
      },
      {
        op: 'create',
        entity_type: 'service',
        data: {
          id: 'svc-fx-one',
          name_ko: '시험 1호선 전철',
          kind: 'metro',
          status: 'operating',
          lines: ['line-fx-one'],
          stop_patterns: [
            {
              code: 'local',
              name_ko: '완행',
              type: 'local',
              stops: ['ls-fx-one--fx-a', 'ls-fx-one--fx-b', 'ls-fx-one--fx-c'],
            },
            { code: 'express', name_ko: '급행', type: 'express', stops: ['ls-fx-one--fx-a', 'ls-fx-one--fx-c'] },
          ],
          checked_at: D,
          sources: src,
        },
      },
      {
        op: 'create',
        entity_type: 'plan_program',
        data: {
          id: 'pp-fx-national-rail-4',
          kind: 'national_rail',
          name_ko: '시험 국가철도망 4차',
          short: '4차',
          round: 4,
          status: 'current',
          ord: 1,
          checked_at: D,
          sources: src,
        },
      },
      // 연장 공사 구간: 연장 구간 노선(공사 중)이 개략 선형과 신설 정거장을 갖는다
      {
        op: 'create',
        entity_type: 'line',
        data: {
          id: 'line-fx-ext',
          name_ko: '시험 1호선 연장',
          category: 'metro',
          rail_class: 'urban',
          status: 'under_construction',
          parent_line_id: 'line-fx-one',
          regions: ['41'],
          checked_at: D,
          sources: src,
        },
      },
      ls('ls-fx-ext--fx-d', 'line-fx-ext', 'stn-fx-d', 1, 'under_construction', { station_code: '104' }),
      // 경유역 좌표는 정거장에 있으므로(0072) 정거장을 만든 뒤 개략 선형을 붙인다
      {
        op: 'update',
        entity_type: 'line',
        id: 'line-fx-ext',
        data: { geometries: [{ kind: 'schematic', via_station_ids: ['stn-fx-c', 'stn-fx-d'], source_id: SRC }] },
      },
      // 대체 신선: 착공 전 노선(상태 비움 = 계획에서 계산)이 도면 추출 선형을 갖는다
      {
        op: 'create',
        entity_type: 'line',
        data: {
          id: 'line-fx-replace',
          name_ko: '시험 2호선 대체 신선',
          category: 'conventional',
          rail_class: 'conventional',
          status: null,
          regions: ['11'],
          geometries: [
            {
              kind: 'traced',
              geom: {
                type: 'MultiLineString',
                coordinates: [
                  [
                    [127.0, 37.5],
                    [127.2, 37.3],
                  ],
                ],
              },
              source_id: SRC,
            },
          ],
          checked_at: D,
          sources: src,
        },
      },
      {
        op: 'create',
        entity_type: 'plan',
        data: {
          id: 'plan-fx-ext',
          name_ko: '시험 1호선 연장',
          refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', section: '다~라', source_id: SRC }],
          stage_events: [
            { stage: 'plan_listed', date: { value: '2021-07-05', precision: 'day' }, source_id: SRC },
            { stage: 'construction', date: { value: '2024', precision: 'year' }, source_id: SRC },
          ],
          milestones: [
            {
              stage: 'opened',
              expected: { value: '2029-H2', precision: 'half' },
              basis: 'press',
              as_of: { value: '2025-10', precision: 'month' },
              source_id: SRC,
            },
          ],
          lines: [{ line_id: 'line-fx-ext', role: 'extends' }],
          regions: ['41'],
          checked_at: D,
          sources: src,
        },
      },
      {
        op: 'create',
        entity_type: 'plan',
        data: {
          id: 'plan-fx-replace',
          name_ko: '시험 2호선 대체 신선',
          color: '#123456',
          refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', source_id: SRC }],
          stage_events: [{ stage: 'detail_design', date: { value: '2025', precision: 'year' }, source_id: SRC }],
          milestones: [
            { stage: 'opened', expected: { value: '2032', precision: 'year' }, basis: 'official', source_id: SRC },
          ],
          lines: [
            { line_id: 'line-fx-two', role: 'replaces' },
            { line_id: 'line-fx-replace', role: 'new' },
          ],
          checked_at: D,
          sources: src,
        },
      },
      {
        op: 'create',
        entity_type: 'plan',
        data: {
          id: 'plan-fx-withdrawn',
          name_ko: '시험 철회 사업',
          refs: [{ program_id: 'pp-fx-national-rail-4', class: 'review', source_id: SRC }],
          stage_events: [
            { stage: 'feasibility', date: { value: '2019', precision: 'year' }, source_id: SRC },
            { stage: 'feasibility', kind: 'withdrawn', date: { value: '2021', precision: 'year' }, source_id: SRC },
          ],
          checked_at: D,
          sources: src,
        },
      },
    ]),
  );
}

/**
 * LG 재설계(0063, docs/spec/03-data-model.md 4-7-1절) 픽스처 — fixtureOps() 뒤에 적용한다. 기존 시험의 건수를 바꾸지 않게 따로 둔다.
 * - plan-fx-alt: 노선 두 안(line-fx-alt-a 대표 A안 · line-fx-alt-b B안), 둘 다 착공 전(상태 비움)이고 역 그룹 stn-fx-a 를 함께 쓴다
 *   (정거장은 노선마다). 신설 역 그룹 stn-fx-new 는 A안에만
 * - plan-fx-seg: 시험 1호선 연장 구간 노선(line-fx-one-seg, 합칠 노선 = line-fx-one), 착공 전
 */
export function lgFixtureOps(): Op[] {
  const planLine = (id: string, name: string, extra: Record<string, unknown>): Op => ({
    op: 'create',
    entity_type: 'line',
    data: {
      id,
      name_ko: name,
      category: 'metro',
      rail_class: 'urban',
      status: null,
      regions: ['11'],
      checked_at: D,
      sources: src,
      ...extra,
    },
  });
  const plan = (id: string, name: string, lines: unknown[]): Op => ({
    op: 'create',
    entity_type: 'plan',
    data: {
      id,
      name_ko: name,
      refs: [{ program_id: 'pp-fx-national-rail-4', class: 'new', source_id: SRC }],
      stage_events: [{ stage: 'prefeasibility', date: { value: '2025', precision: 'year' }, source_id: SRC }],
      lines,
      regions: ['11'],
      checked_at: D,
      sources: src,
    },
  });
  const traced = (coords: [number, number][]) => ({
    kind: 'traced',
    geom: { type: 'MultiLineString', coordinates: [coords] },
    source_id: SRC,
  });
  const ls = (id: string, line: string, stn: string, seq: number): Op => ({
    op: 'create',
    entity_type: 'line_station',
    data: { id, line_id: line, station_id: stn, seq, status: 'planned' },
  });
  return expandPlanRefs(
    placeOnStops([
      {
        op: 'create',
        entity_type: 'station',
        data: {
          id: 'stn-fx-new',
          name_ko: '시험신설',
          region_code: '11',
          geom: { lat: 37.52, lng: 127.02 },
          coord_source: 'official',
          checked_at: D,
          sources: src,
        },
      },
      planLine('line-fx-alt-a', '시험 신선', {
        alternative_name: 'A안',
        geometries: [{ kind: 'schematic', via_station_ids: ['stn-fx-a', 'stn-fx-c'], source_id: SRC }],
      }),
      planLine('line-fx-alt-b', '시험 신선', {
        alternative_name: 'B안',
        geometries: [
          traced([
            [127.0, 37.5],
            [127.02, 37.52],
            [127.06, 37.47],
          ]),
        ],
      }),
      planLine('line-fx-one-seg', '시험 1호선 연장 구간', {
        parent_line_id: 'line-fx-one',
        geometry_source: 'traced',
        geometry_source_note: '시험: 도면 추출이 더 정확',
        geometries: [
          traced([
            [127.1, 37.46],
            [127.15, 37.44],
          ]),
        ],
      }),
      // 두 안이 역 그룹 stn-fx-a 를 함께 쓴다(정거장은 노선마다), 신설 역 그룹 stn-fx-new 는 A안에만
      ls('ls-fx-alt-a--fx-a', 'line-fx-alt-a', 'stn-fx-a', 1),
      ls('ls-fx-alt-a--fx-new', 'line-fx-alt-a', 'stn-fx-new', 2),
      ls('ls-fx-alt-b--fx-a', 'line-fx-alt-b', 'stn-fx-a', 1),
      plan('plan-fx-alt', '시험 신선 사업', [
        { line_id: 'line-fx-alt-a', role: 'new', representative_note: '시험: 예타 보고서 대안 1' },
        { line_id: 'line-fx-alt-b', role: 'new', is_representative: false },
      ]),
      plan('plan-fx-seg', '시험 1호선 추가 연장', [{ line_id: 'line-fx-one-seg', role: 'extends' }]),
    ]),
  );
}
