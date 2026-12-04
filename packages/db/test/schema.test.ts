import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { codes, fuzzyFrom, fuzzyTo, isValidFuzzy, type FuzzyDate } from '@k-raildex/contracts';
import { freshDb } from './db';

let client: pg.Client;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ client, close } = await freshDb());
});
afterAll(async () => close());

/** 코드값 도메인이 아닌 고정 목록 CHECK(시험 대상에서 제외) */
const NON_CODE_CHECKS = new Set([
  'event_target_role_check',
  'run_trigger_check',
  'run_status_check',
  'match_rule_kind_check',
  'api_endpoint_method_check',
  'document_publishable_chk', // licenseClass 의 부분 집합(공개 가능 라이선스)
  'feature_osm_type_check', // osm.feature OSM 요소 종류 n·w·r(코드값 아님, 0058)
  'feature_member_parent_type_check', // osm.feature_member n·w·r(0072)
  'feature_member_member_type_check',
  'route_stop_osm_type_check', // osm.route_stop n·w·r(0072)
  'entity_name_translation_lang_chk', // nameLang 의 부분 집합(외국어 표기 언어, 0073)
  'plan_stage_event_result_chk', // planStage 의 부분 집합(B/C·AHP 를 둘 수 있는 조사 단계, 0013)
  'plan_stage_event_not_passed_chk', // 〃(미확보를 둘 수 있는 조사 단계, 0013)
]);

describe('codes ↔ DB CHECK 동기화', () => {
  it('모든 IN 목록 CHECK 가 contracts 코드값 도메인 하나와 정확히 같다', async () => {
    const { rows } = await client.query<{ conname: string; def: string }>(
      `SELECT c.conname, pg_get_constraintdef(c.oid) AS def
         FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
        WHERE c.contype = 'c' AND n.nspname IN ('public', 'ingest', 'osm')`,
    );
    const domainSets = Object.entries(codes).map(([k, v]) => [k, [...v.values].sort().join('|')] as const);
    const mismatches: string[] = [];
    let checked = 0;
    for (const r of rows) {
      if (NON_CODE_CHECKS.has(r.conname)) continue;
      const m = /= ANY \(\(?ARRAY\[(.+?)\]\)?/.exec(r.def) ?? /<@ ARRAY\[(.+?)\]/.exec(r.def);
      if (!m || !m[1]) continue;
      const values = [...m[1].matchAll(/'([^']+)'::text/g)]
        .map((x) => x[1]!)
        .sort()
        .join('|');
      checked++;
      if (!domainSets.some(([, s]) => s === values)) mismatches.push(`${r.conname}: ${values}`);
    }
    expect(checked).toBeGreaterThan(60);
    expect(mismatches).toEqual([]);
  });
});

describe('퍼지 날짜 SQL = TS', () => {
  const cases: [string | null, FuzzyDate['precision'] | null][] = [
    ['2024-02-29', 'day'],
    ['2023-02-29', 'day'],
    ['2027-03', 'month'],
    ['2024-02', 'month'],
    ['2027-13', 'month'],
    ['2028-H1', 'half'],
    ['2028-H2', 'half'],
    ['2030', 'year'],
    [null, 'unknown'],
    ['2030', 'unknown'],
    [null, null],
  ];
  it.each(cases)('%s / %s', async (value, precision) => {
    const { rows } = await client.query(
      `SELECT fuzzy_valid($1, $2) AS valid, fuzzy_from($1, $2)::text AS f, fuzzy_to($1, $2)::text AS t`,
      [value, precision],
    );
    const valid = isValidFuzzy(value, precision);
    expect(rows[0].valid).toBe(valid);
    if (valid && precision) {
      expect(rows[0].f).toBe(fuzzyFrom({ value, precision }));
      expect(rows[0].t).toBe(fuzzyTo({ value, precision }));
    }
  });

  it('초성', async () => {
    const { rows } = await client.query(`SELECT hangul_chosung('서울역 KTX-1') AS c`);
    expect(rows[0].c).toBe('ㅅㅇㅇ KTX-1');
  });
});

describe('핵심 제약', () => {
  /** 큐레이션 개체는 출처가 있어야 커밋된다(V-H01): entity + 행 + record_source 를 한 트랜잭션에 */
  async function curated(id: string, type: string, insertSql: string) {
    await client.query('BEGIN');
    try {
      await client.query('INSERT INTO entity (id, type) VALUES ($1, $2)', [id, type]);
      await client.query(insertSql);
      await client.query(`INSERT INTO record_source (entity_id, source_id) VALUES ($1, 'src-test')`, [id]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    }
  }

  beforeAll(async () => {
    await client.query(`INSERT INTO entity (id, type) VALUES ('src-test', 'source')`);
    await client.query(
      `INSERT INTO source (id, title, publisher, type, license, license_class, retrieved_at, checked_at)
       VALUES ('src-test', '시험', '시험', 'news', '-', 'restricted', '2026-11-20', '2026-11-20')`,
    );
  });

  it('역 id 형식·자기 병합 금지(좌표는 정거장 — 아래 시험)', async () => {
    await curated(
      'stn-test-a',
      'station',
      `INSERT INTO station (id, name_ko, checked_at) VALUES ('stn-test-a', '테스트', '2026-11-20')`,
    );
    await expect(
      curated(
        'stn-Bad',
        'station',
        `INSERT INTO station (id, name_ko, checked_at) VALUES ('stn-Bad', 'x', '2026-11-20')`,
      ),
    ).rejects.toThrow(/station_id_chk/);
    await expect(client.query(`UPDATE station SET merge_into_id = id WHERE id = 'stn-test-a'`)).rejects.toThrow(
      /station_merge_self_chk/,
    );
  });

  it('기대 일정은 추정 금지·출처 필수(Q94 A)', async () => {
    await curated(
      'plan-test',
      'plan',
      `INSERT INTO plan (id, name_ko, checked_at) VALUES ('plan-test', '시험 사업', '2026-11-20')`,
    );
    const ins = (basis: string, src: string | null) =>
      client.query(
        `INSERT INTO plan_milestone (plan_id, stage, expected_value, expected_precision, basis, source_id)
         VALUES ('plan-test', 'opened', '2030', 'year', $1, $2)`,
        [basis, src],
      );
    await expect(ins('estimate', 'src-test')).rejects.toThrow(/plan_milestone_basis_source_chk/);
    await expect(ins('press', null)).rejects.toThrow(/plan_milestone_basis_source_chk/);
    await ins('press', 'src-test');
    const { rows } = await client.query(`SELECT expected_from::text f FROM plan_milestone WHERE plan_id = 'plan-test'`);
    expect(rows[0].f).toBe('2030-01-01');
  });

  it('id 변경은 참조로 전파된다(ON UPDATE CASCADE)', async () => {
    await curated(
      'line-test',
      'line',
      `INSERT INTO line (id, name_ko, category, rail_class, status, checked_at)
       VALUES ('line-test', '시험선', 'conventional', 'conventional', 'operating', '2026-11-20')`,
    );
    await client.query(`INSERT INTO entity (id, type) VALUES ('ls-test--test-a', 'line_station')`);
    await client.query(
      `INSERT INTO line_station (id, line_id, station_id, seq, status, geom, coord_source)
       VALUES ('ls-test--test-a', 'line-test', 'stn-test-a', 1, 'operating', ST_GeogFromText('POINT(127.0 37.5)'), 'manual')`,
    );
    // 0072: 정거장 좌표 범위·좌표 출처 짝·빌리면 자기 좌표 없음
    await expect(
      client.query(`UPDATE line_station SET geom = ST_GeogFromText('POINT(140 37)') WHERE id = 'ls-test--test-a'`),
    ).rejects.toThrow(/line_station_geom_bbox_chk/);
    await expect(
      client.query(`UPDATE line_station SET coord_source = NULL WHERE id = 'ls-test--test-a'`),
    ).rejects.toThrow(/line_station_geom_source_chk/);
    await expect(
      client.query(`UPDATE line_station SET coord_same_as_id = id WHERE id = 'ls-test--test-a'`),
    ).rejects.toThrow(/line_station_same_as/);
    await client.query(`UPDATE entity SET id = 'stn-test-b' WHERE id = 'stn-test-a'`);
    const { rows } = await client.query(`SELECT station_id FROM line_station WHERE id = 'ls-test--test-a'`);
    expect(rows[0].station_id).toBe('stn-test-b');
    const src = await client.query(`SELECT count(*)::int n FROM record_source WHERE entity_id = 'stn-test-b'`);
    expect(src.rows[0].n).toBe(1);
  });
});

describe('코드 역할·외국어 표기(0073·0074)', () => {
  it('v_entity_code 는 역할 있는 체계만 — 노선번호와 노선코드를 나눈다', async () => {
    await client.query(`INSERT INTO entity (id, type) VALUES ('line-test-arex', 'line')`);
    await client.query(
      `INSERT INTO external_ref (entity_id, system, code) VALUES
         ('line-test-arex', 'molit_line_no', '322'), ('line-test-arex', 'kric_station_std_line', 'I28A1'),
         ('line-test-arex', 'korail_kilo_line', '99')`,
    );
    const { rows } = await client.query(
      `SELECT code_role, code FROM v_entity_code WHERE entity_id = 'line-test-arex' ORDER BY code_role`,
    );
    expect(rows).toEqual([
      { code_role: 'line_code', code: 'I28A1' },
      { code_role: 'line_no', code: '322' },
    ]);
  });

  it('외국어 표기는 ja·zh 로만, 간체·번체가 같은 글자여도 된다', async () => {
    await client.query(`INSERT INTO entity (id, type) VALUES ('stn-test-ansan', 'station')`);
    await client.query(
      `INSERT INTO entity_name (entity_id, name, kind, lang) VALUES
         ('stn-test-ansan', '安山', 'translation', 'zh-Hans'), ('stn-test-ansan', '安山', 'translation', 'zh-Hant')`,
    );
    await expect(
      client.query(
        `INSERT INTO entity_name (entity_id, name, kind, lang) VALUES ('stn-test-ansan', 'Ansan', 'translation', 'en')`,
      ),
    ).rejects.toThrow(/entity_name_translation_lang_chk/);
    await expect(
      client.query(
        `INSERT INTO entity_name (entity_id, name, kind, lang) VALUES ('stn-test-ansan', 'アンサン', 'alias', 'ja')`,
      ),
    ).rejects.toThrow(/entity_name_translation_lang_chk/);
  });
});
