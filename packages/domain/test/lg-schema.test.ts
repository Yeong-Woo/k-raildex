/** LG.2(0063): 노선 자체 선형·안 이름·선형 출처 지정·착공 전 상태·계획 대표·탈락 — 저장·읽기와 검증 규칙(V-H21·V-H22·CHECK) */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshDb, type FreshDb } from '@k-raildex/db/testing';
import { applyChangeset, DomainError, ensureServiceUser, fixtureOps, lgFixtureOps, readEntity, type Op } from '../src';

let fx: FreshDb;
let db: pg.Client;
let author: string;
const SRC = 'src-fixture-notice';
const D = '2026-11-30';

const apply = (ops: Op[]) => applyChangeset(db, { title: '시험', origin: 'admin_edit', author_id: author, ops });
const rules = async (ops: Op[]) => {
  try {
    await apply(ops);
    return [];
  } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    return ((e.details as { violations?: { rule: string }[] } | undefined)?.violations ?? []).map((v) => v.rule);
  }
};

beforeAll(async () => {
  fx = await freshDb();
  db = fx.client;
  author = await ensureServiceUser(db, 'system', 'test');
  await applyChangeset(db, { title: '픽스처', origin: 'legacy_migration', author_id: author, ops: fixtureOps() });
  await applyChangeset(db, { title: 'LG 픽스처', origin: 'legacy_migration', author_id: author, ops: lgFixtureOps() });
});
afterAll(async () => fx?.close());

describe('LG.2 스키마', () => {
  it('노선: 착공 전 상태 비움·안 이름·자체 선형(개략은 경유역 직선으로 채움)·선형 출처 지정', async () => {
    const a = (await readEntity(db, 'line', 'line-fx-alt-a')) as Record<string, unknown>;
    expect(a).toMatchObject({ status: null, alternative_name: 'A안', geometry_source: null });
    const g = (a.geometries as { kind: string; via_station_ids: string[]; geom: { coordinates: unknown[][] } }[])[0]!;
    expect(g).toMatchObject({ kind: 'schematic', via_station_ids: ['stn-fx-a', 'stn-fx-c'] });
    expect(g.geom.coordinates[0]).toHaveLength(2);
    const seg = (await readEntity(db, 'line', 'line-fx-one-seg')) as Record<string, unknown>;
    expect(seg).toMatchObject({ parent_line_id: 'line-fx-one', geometry_source: 'traced' });
  });

  it('계획 연결: 대표 기본값·근거·대표 아닌 안', async () => {
    const p = (await readEntity(db, 'plan', 'plan-fx-alt')) as { lines: Record<string, unknown>[] };
    expect(p.lines).toEqual([
      expect.objectContaining({
        line_id: 'line-fx-alt-a',
        is_representative: true,
        representative_note: '시험: 예타 보고서 대안 1',
      }),
      expect.objectContaining({ line_id: 'line-fx-alt-b', is_representative: false, dropped: null }),
    ]);
    // 기존 계획은 대표 기본값
    const ext = (await readEntity(db, 'plan', 'plan-fx-ext')) as { lines: Record<string, unknown>[] };
    expect(ext.lines[0]).toMatchObject({ is_representative: true });
  });

  it('안 탈락(날짜·출처)을 저장한다', async () => {
    const p = (await readEntity(db, 'plan', 'plan-fx-alt')) as { version: number; lines: Record<string, unknown>[] };
    await apply([
      {
        op: 'update',
        entity_type: 'plan',
        id: 'plan-fx-alt',
        data: {
          lines: p.lines.map((l) =>
            l.line_id === 'line-fx-alt-b'
              ? { ...l, dropped: { value: '2026-06', precision: 'month' }, dropped_source_id: SRC }
              : l,
          ),
        },
      },
    ]);
    const r = (await readEntity(db, 'plan', 'plan-fx-alt')) as { lines: Record<string, unknown>[] };
    expect(r.lines[1]).toMatchObject({ dropped: { value: '2026-06', precision: 'month' }, dropped_source_id: SRC });
  });

  it('V-H21: 착공 전 노선(상태 비움)은 신설·연장 계획 연결이 있어야 한다', async () => {
    expect(
      await rules([
        {
          op: 'create',
          entity_type: 'line',
          data: {
            id: 'line-fx-orphan',
            name_ko: '연결 없는 노선',
            category: 'metro',
            rail_class: 'urban',
            status: null,
            checked_at: D,
            sources: [{ source_id: SRC }],
          },
        },
      ]),
    ).toContain('V-H21');
    // 계획에서 연결을 지워도 잡는다
    const p = (await readEntity(db, 'plan', 'plan-fx-seg')) as { lines: unknown[] };
    expect(p.lines).toHaveLength(1);
    expect(await rules([{ op: 'update', entity_type: 'plan', id: 'plan-fx-seg', data: { lines: [] } }])).toContain(
      'V-H21',
    );
  });

  it('V-H22: 대표가 아닌 안이 있으면 대표 쪽 근거가 필요하다', async () => {
    const p = (await readEntity(db, 'plan', 'plan-fx-alt')) as { lines: Record<string, unknown>[] };
    expect(
      await rules([
        {
          op: 'update',
          entity_type: 'plan',
          id: 'plan-fx-alt',
          data: { lines: p.lines.map((l) => ({ ...l, representative_note: null, representative_source_id: null })) },
        },
      ]),
    ).toContain('V-H22');
  });

  it('계약: 선형 출처 지정에는 근거, 안 탈락에는 출처', async () => {
    await expect(
      apply([{ op: 'update', entity_type: 'line', id: 'line-fx-alt-a', data: { geometry_source: 'osm' } }]),
    ).rejects.toBeInstanceOf(DomainError);
    const p = (await readEntity(db, 'plan', 'plan-fx-seg')) as { lines: Record<string, unknown>[] };
    await expect(
      apply([
        {
          op: 'update',
          entity_type: 'plan',
          id: 'plan-fx-seg',
          data: { lines: p.lines.map((l) => ({ ...l, dropped: { value: '2026', precision: 'year' } })) },
        },
      ]),
    ).rejects.toBeInstanceOf(DomainError);
  });
});
