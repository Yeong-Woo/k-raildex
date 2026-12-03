/**
 * 참조 시드: 권역·시·도·외부 시스템 (docs/03-data-model.md 4-1·3-2절). 몇 번 실행해도 같은 결과(upsert).
 * 시·도 이름·슬러그·순서는 기존 시스템 packages/core/src/region.ts 를 승계한다. 코드 = 행정표준코드 앞 2자리.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codes } from '@k-raildex/contracts';
import type { Client, Pool, PoolClient } from 'pg';

type Queryable = Pick<Client | PoolClient | Pool, 'query'>;

export const REGIONS = [
  { code: '11', name: '서울특별시', short: '서울', slug: 'seoul', area: 'capital' },
  { code: '26', name: '부산광역시', short: '부산', slug: 'busan', area: 'southeast' },
  { code: '27', name: '대구광역시', short: '대구', slug: 'daegu', area: 'daegyeong' },
  { code: '28', name: '인천광역시', short: '인천', slug: 'incheon', area: 'capital' },
  { code: '30', name: '대전광역시', short: '대전', slug: 'daejeon', area: 'chungcheong' },
  { code: '31', name: '울산광역시', short: '울산', slug: 'ulsan', area: 'southeast' },
  { code: '36', name: '세종특별자치시', short: '세종', slug: 'sejong', area: 'chungcheong' },
  { code: '41', name: '경기도', short: '경기', slug: 'gyeonggi', area: 'capital' },
  { code: '51', name: '강원특별자치도', short: '강원', slug: 'gangwon', area: 'gangwon' },
  { code: '43', name: '충청북도', short: '충북', slug: 'chungbuk', area: 'chungcheong' },
  { code: '44', name: '충청남도', short: '충남', slug: 'chungnam', area: 'chungcheong' },
  { code: '52', name: '전북특별자치도', short: '전북', slug: 'jeonbuk', area: 'honam' },
  // 2026-07-01 전라남도(46)·광주광역시(29) 통합 — 법정동코드 12(0050)
  { code: '12', name: '전남광주통합특별시', short: '전남광주', slug: 'jeonnam-gwangju', area: 'honam' },
  { code: '47', name: '경상북도', short: '경북', slug: 'gyeongbuk', area: 'daegyeong' },
  { code: '48', name: '경상남도', short: '경남', slug: 'gyeongnam', area: 'southeast' },
  { code: '50', name: '제주특별자치도', short: '제주', slug: 'jeju', area: 'jeju' },
] as const;

/** 옛 시·도 이름(이관 때 기존 데이터의 region 문자열 해석용) */
export const REGION_ALIASES: Readonly<Record<string, string>> = {
  강원도: '51',
  전라북도: '52',
  전라남도: '12',
  광주광역시: '12',
};

const AREA_EN: Record<string, string> = {
  capital: 'Capital Region',
  southeast: 'Southeast Region',
  daegyeong: 'Daegu–Gyeongbuk Region',
  chungcheong: 'Chungcheong Region',
  honam: 'Honam Region',
  gangwon: 'Gangwon Region',
  jeju: 'Jeju Region',
  national: 'Nationwide',
};

/**
 * 외부 데이터셋 코드 체계. entity_type = 코드를 붙이는 개체(노선 문맥 코드는 정거장, Q72 A).
 * role = 코드 역할(contracts externalCodeRole, 0073): 노선번호(line_no)·노선코드(line_code)·역코드(stn_code).
 * 원천 열 이름과 역할이 다를 수 있어(표준데이터 "역번호" 열 = 4자리 역사 코드) 이름에 실제 뜻을 적는다.
 * 역번호(노선별, 1호선 신도림 140)는 외부 코드가 아니라 정거장 칸 line_station.station_code.
 */
export const EXTERNAL_SYSTEMS: readonly {
  code: string;
  name: string;
  /** null = 여러 종류의 개체에 붙는다(0090 — 위키 문서) */
  entity: string | null;
  multiEntity?: boolean;
  role?: 'line_no' | 'line_code' | 'stn_code';
}[] = [
  { code: 'tago_subway', name: 'TAGO 지하철역 ID', entity: 'line_station' },
  {
    code: 'kric_station_std',
    name: '표준데이터 정거장 키(4자리 역사 코드@노선코드 — 원문 열 이름 "역번호")',
    entity: 'line_station',
  },
  {
    code: 'korail_metro_station',
    name: '한국철도공사 도시광역철도 정거장 키(4자리 역사 코드@노선코드)',
    entity: 'line_station',
  },
  { code: 'molit_metro_lines', name: '국토교통부 도시철도 전체노선 역 키', entity: 'line_station' },
  { code: 'rafis', name: '국가철도공단 RAFIS 역', entity: 'station' },
  { code: 'korail_station_kilo', name: '코레일 역키로정내역 역명', entity: 'station' },
  { code: 'korail_ktx_stations', name: '코레일 KTX 정거장정보', entity: 'station' },
  { code: 'kric_station_info', name: '국가철도공단 철도역 정보', entity: 'station' },
  { code: 'korail_station_loc', name: '코레일 역 위치', entity: 'station' },
  { code: 'korail_stn_cd', name: '역코드 — 한국철도공사 전산', entity: 'station', role: 'stn_code' },
  // 2026-12-03: 열차운행정보 API(B551457/run/v2)의 stn_cd — "39" + 다섯 자리. 전산 역코드(korail_stn_cd)와 같은 체계라는 근거가 없어 따로 둔다
  { code: 'korail_run_stn_cd', name: '한국철도공사 열차운행정보 역 코드(7자리)', entity: 'station' },
  { code: 'tago_train', name: 'TAGO 열차정보 역 ID', entity: 'station' },
  { code: 'kric_route', name: '레일포털 노선정보 노선번호', entity: 'line' },
  {
    code: 'kric_metro_line_info',
    name: '노선코드 — 국가철도공단 도시광역철도 노선정보',
    entity: 'line',
    role: 'line_code',
  },
  {
    code: 'korail_metro_line_info',
    name: '노선코드 — 한국철도공사 도시광역철도 노선정보',
    entity: 'line',
    role: 'line_code',
  },
  {
    code: 'kric_station_std_line',
    name: '노선코드 — 전국도시철도역사정보 표준데이터',
    entity: 'line',
    role: 'line_code',
  },
  {
    code: 'molit_line_no',
    name: '노선번호 — 사업용철도노선 고시(국토교통부)',
    entity: 'line',
    multiEntity: true,
    role: 'line_no',
  },
  { code: 'kr_line_no', name: '노선번호 — 국가철도공단 자료', entity: 'line', role: 'line_no' },
  { code: 'korail_kilo_line', name: '코레일 역키로정 노선코드', entity: 'line' },
  { code: 'molit_metro_lines_line', name: '국토교통부 도시철도 전체노선 노선', entity: 'line' },
  // 2026-12-03 품질 검토 결정 15: 위키 문서(보조 출처 — 값의 근거가 아니라 대조·참고용 링크). 코드 = 문서 제목
  { code: 'kowiki', name: '위키백과(한국어) 문서 제목', entity: null, multiEntity: true },
  { code: 'librewiki', name: '리브레 위키 문서 제목', entity: null, multiEntity: true },
  { code: 'namuwiki', name: '나무위키 문서 제목', entity: null, multiEntity: true },
  // 2026-12-03 품질 검토 결정 12: 역번호(정거장 station_code)는 도감 표기를 유지하고, 다른 표기는 여기에 둔다
  {
    code: 'stn_no_operator',
    name: '역번호 — 운영기관 표기(도감 표기와 다를 때: X101·I201·M01·095·D11·211-1 등)',
    entity: 'line_station',
    multiEntity: true,
  },
  {
    code: 'stn_no_service',
    name: '역번호 — 운행 노선 기준(선로를 같이 쓰는 다른 운행 노선의 번호: 안산선 초지의 수인·분당선 K254 등)',
    entity: 'line_station',
    multiEntity: true,
  },
];

export async function seedReference(db: Queryable): Promise<void> {
  const areas = codes.area.values;
  for (const [i, code] of areas.entries()) {
    await db.query(
      `INSERT INTO ref_area (code, name_ko, name_en, ord) VALUES ($1, $2, $3, $4)
       ON CONFLICT (code) DO UPDATE SET name_ko = EXCLUDED.name_ko, name_en = EXCLUDED.name_en, ord = EXCLUDED.ord`,
      [code, codes.area.labels[code].ko, AREA_EN[code] ?? null, i + 1],
    );
  }
  for (const [i, r] of REGIONS.entries()) {
    await db.query(
      `INSERT INTO ref_region (code, name_ko, short_ko, slug, area_code, ord) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (code) DO UPDATE SET name_ko = EXCLUDED.name_ko, short_ko = EXCLUDED.short_ko,
         slug = EXCLUDED.slug, area_code = EXCLUDED.area_code, ord = EXCLUDED.ord`,
      [r.code, r.name, r.short, r.slug, r.area, i + 1],
    );
  }
  for (const s of EXTERNAL_SYSTEMS) {
    await db.query(
      `INSERT INTO ref_external_system (code, name_ko, entity_type, multi_entity_per_code, code_role) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO UPDATE SET name_ko = EXCLUDED.name_ko, entity_type = EXCLUDED.entity_type,
         multi_entity_per_code = EXCLUDED.multi_entity_per_code, code_role = EXCLUDED.code_role`,
      [s.code, s.name, s.entity, s.multiEntity ?? false, s.role ?? null],
    );
  }
}

/** `packages/db/seed/<name>.json` 시드 자료를 읽는다(외부 API 카탈로그 등 — 코드가 아닌 자료) */
export function readSeedJson<T>(name: string): T {
  return JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'seed', `${name}.json`), 'utf8'),
  ) as T;
}
