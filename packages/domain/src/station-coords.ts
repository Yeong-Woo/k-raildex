/**
 * 정거장 좌표 한꺼번에 고치기(2026-11-30 사용자 지시 → 0072 에서 역 그룹 → 정거장): 노선 지도 편집 [정거장]의 좌표 고치기 —
 * 옮긴 정거장들을 한 변경 묶음으로. 정거장마다 update(geom·좌표 출처, expected_version). 근사 좌표 표시(coord_basis)는 좌표 출처가
 * derived 일 때만 쓸 수 있으므로 지운다(손으로 옮긴 좌표 = 기관 공개 좌표 또는 수기 확인). 좌표를 빌리던 정거장(coord_same_as_id)은
 * 자기 좌표를 갖게 되므로 빌리기를 푼다 — 이 정거장을 빌리던 다른 정거장은 새 좌표를 따라간다(같은 시설).
 * 근거 출처를 주면 그 정거장 출처에 field = geom 으로 붙인다(같은 출처·필드가 있으면 그대로).
 * OSM 좌표를 옮겨 적는 경로가 아니다(C-5) — 좌표는 사람이 지도에서 찍은 값만 받는다.
 */
import type { Op } from './applier';
import type { Queryable } from './db';
import { DomainError } from './errors';
import { readEntity } from './repo';

type AnyObject = Record<string, unknown>;

export interface StopCoordInput {
  /** 정거장(line_station) id */
  items: { id: string; geom: { lat: number; lng: number }; version?: number }[];
  coord_source: 'official' | 'manual';
  source_id?: string | null;
  /** 출처 메모(field = geom 출처 연결의 note) */
  note?: string | null;
}

export async function stopCoordOps(db: Queryable, input: StopCoordInput): Promise<Op[]> {
  if (!input.items.length) throw new DomainError('validation', '고칠 정거장이 없음');
  const ids = new Set<string>();
  const ops: Op[] = [];
  for (const it of input.items) {
    if (ids.has(it.id)) throw new DomainError('validation', `같은 정거장이 두 번: ${it.id}`);
    ids.add(it.id);
    const ls = (await readEntity(db, 'line_station', it.id)) as AnyObject | null;
    if (!ls) throw new DomainError('not_found', `정거장 ${it.id} 가 없음`);
    const data: AnyObject = {
      geom: { lat: it.geom.lat, lng: it.geom.lng },
      coord_source: input.coord_source,
      coord_basis: null,
      coord_same_as_id: null,
    };
    if (input.source_id) {
      const sources = (ls.sources as AnyObject[] | null) ?? [];
      if (!sources.some((s) => s.source_id === input.source_id && s.field === 'geom'))
        data.sources = [
          ...sources,
          { source_id: input.source_id, field: 'geom', locator: null, note: input.note?.trim() || null },
        ];
    }
    ops.push({
      op: 'update',
      entity_type: 'line_station',
      id: it.id,
      data,
      ...(it.version != null ? { expected_version: it.version } : {}),
    });
  }
  return ops;
}
