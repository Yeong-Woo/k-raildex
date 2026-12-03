/**
 * 외부 API 초기 카탈로그(FR-ADM-106). 기존 시스템 수집 스크립트(future-rail-db packages/pipeline/src/ingest/*)와
 * 조사 문서(docs/legacy/research/data-sources.md)에서 호출 주소·매개변수를 확인한 것만 싣는다(주소를 지어내지 않는다).
 * 키 변수 이름은 .env.example 과 같다. seedApiCatalog 는 id 기준 upsert(삭제한 항목은 되살리지 않음).
 * 자료는 `packages/db/seed/api-catalog.json`(2026-12-03 품질 검토 S-8 — 코드에 있던 약 900줄을 시드 자료로 옮김. 고칠 때는 그 파일을,
 * 평소에는 관리 앱 → 외부 API 에서 DB 를 고친다).
 *
 * 2026-12-02 추가분(legacy 가 docs/raw-open-api 로 시작하는 항목): 사용자가 정리한 API 메모의 주소를 실제로 호출해 확인한 것만 실었다
 * (호출 결과는 docs/review/raw-files-2026-12-02.md 5·6절). 각 항목의 presets 는 그때 응답을 확인한 예시 매개변수다.
 *
 * 넣지 않은 것: 공공데이터포털 철도역 정보·도시철도역사 표준데이터(기존 시스템은 파일 데이터로만 받았고 API 주소 기록 없음).
 */
import type { Queryable } from './db';
import { createApiPreset, updateApiPreset, upsertApiEndpoint, type ApiEndpointCreate } from './external-api';
// 묶음(tsup)에 함께 들어가도록 파일을 읽지 않고 가져온다 — 실행 때 경로를 찾으면 묶인 api·worker 에서 못 찾는다
import seedJson from '../../db/seed/api-catalog.json' with { type: 'json' };

export interface CatalogSeedEntry {
  endpoint: ApiEndpointCreate;
  /** 근거(기존 시스템 파일·문서) */
  legacy: string;
  /** 예시 즐겨찾기(이름 기준 upsert) — 응답을 확인한 매개변수 묶음 */
  presets?: readonly { name: string; params: Record<string, string> }[];
}

export const API_CATALOG_SEED: readonly CatalogSeedEntry[] = seedJson as unknown as CatalogSeedEntry[];

/** 카탈로그 시드(id 기준 upsert). 출처·외부 시스템이 아직 DB 에 없으면 그 연결만 비운다 */
export async function seedApiCatalog(
  db: Queryable,
  authorId: string | null = null,
): Promise<{ created: string[]; updated: string[]; skipped: string[]; presets: number }> {
  const out = { created: [] as string[], updated: [] as string[], skipped: [] as string[], presets: 0 };
  for (const { endpoint, presets } of API_CATALOG_SEED) {
    const e = { ...endpoint };
    if (e.source_id) {
      const s = await db.query(`SELECT 1 FROM source WHERE id = $1 AND deleted_at IS NULL`, [e.source_id]);
      if (!s.rows.length) e.source_id = null;
    }
    if (e.external_system) {
      const s = await db.query(`SELECT 1 FROM ref_external_system WHERE code = $1`, [e.external_system]);
      if (!s.rows.length) e.external_system = null;
    }
    const r = await upsertApiEndpoint(db, e, authorId);
    out[r].push(e.id);
    if (r === 'skipped') continue;
    // 예시 즐겨찾기: 같은 이름이 있으면 매개변수만 맞춘다(사용자가 만든 다른 이름의 즐겨찾기는 건드리지 않음)
    for (const ps of presets ?? []) {
      const cur = await db.query(`SELECT id FROM ingest.api_preset WHERE endpoint_id = $1 AND name = $2`, [
        e.id,
        ps.name,
      ]);
      if (cur.rows[0]) await updateApiPreset(db, Number(cur.rows[0].id), { params: ps.params });
      else await createApiPreset(db, e.id, ps);
      out.presets++;
    }
  }
  return out;
}
