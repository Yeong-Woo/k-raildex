/**
 * 역 그룹 좌표 한꺼번에 고치기(2026-11-30 사용자 지시 — 노선 정거장 목록·선형을 보면서 여러 역 그룹 위치를 옮긴다).
 * 한 변경 묶음 = 역 그룹마다 update(geom·좌표 출처, expected_version). 근사 좌표 표시(coord_basis)는 좌표 출처가
 * derived 일 때만 쓸 수 있으므로 지운다(손으로 옮긴 좌표 = 기관 공개 좌표 또는 수기 확인). 좌표를 빌려 오던 역(coord_same_as_id)도 푼다.
 * 근거 출처를 주면 그 역 그룹 출처에 field = geom 으로 붙인다(같은 출처·필드가 있으면 그대로).
 * OSM 좌표를 옮겨 적는 경로가 아니다(C-5) — 좌표는 사람이 지도에서 찍은 값만 받는다.
 */
import type { Op } from './applier';
import type { Queryable } from './db';
import { DomainError } from './errors';
import { readEntity } from './repo';

type AnyObject = Record<string, unknown>;

export interface StationCoordInput {
  items: { id: string; geom: { lat: number; lng: number }; version?: number }[];
  coord_source: 'official' | 'manual';
  source_id?: string | null;
  /** 출처 메모(field = geom 출처 연결의 note) */
  note?: string | null;
}

export async function stationCoordOps(db: Queryable, input: StationCoordInput): Promise<Op[]> {
  if (!input.items.length) throw new DomainError('validation', '고칠 역 그룹이 없음');
  const ids = new Set<string>();
  const ops: Op[] = [];
  for (const it of input.items) {
    if (ids.has(it.id)) throw new DomainError('validation', `같은 역 그룹이 두 번: ${it.id}`);
    ids.add(it.id);
    const st = (await readEntity(db, 'station', it.id)) as AnyObject | null;
    if (!st) throw new DomainError('not_found', `역 그룹 ${it.id} 가 없음`);
    const data: AnyObject = {
      geom: { lat: it.geom.lat, lng: it.geom.lng },
      coord_source: input.coord_source,
      coord_basis: null,
      coord_same_as_id: null,
    };
    if (input.source_id) {
      const sources = (st.sources as AnyObject[] | null) ?? [];
      if (!sources.some((s) => s.source_id === input.source_id && s.field === 'geom'))
        data.sources = [
          ...sources,
          { source_id: input.source_id, field: 'geom', locator: null, note: input.note?.trim() || null },
        ];
    }
    ops.push({
      op: 'update',
      entity_type: 'station',
      id: it.id,
      data,
      ...(it.version != null ? { expected_version: it.version } : {}),
    });
  }
  return ops;
}
