/**
 * 외부 기준 자료 데이터셋 정의(docs/design/external-reference-data.md 1·5·6·7절) — 데이터셋마다 레코드 키·변환 규칙·대응 규칙.
 * 변환 규칙을 바꾸면 그 데이터셋의 version 을 올린다(ext.load.transform_version 에 남는다).
 * 입력 = tools/api-snapshot 이 받은 `<제공처>/<API id>.json` 의 rows(행마다 `_params`·`_stin_nm` 같은 부가 칸은 payload 에서 뺀다).
 * 시간표는 넣지 않는다(지금 범위 밖 — 9절).
 */
import { jibunAddress, num, point, precisePoint, roadAddress, splitName, str } from './normalize';

export type Row = Record<string, unknown>;
/** 레코드 키를 붙인 행(같은 키에는 적재 도구가 #2 를 붙인 뒤) */
export interface Keyed {
  key: string;
  row: Row;
}

export interface StationOut {
  opr_code?: string | null;
  opr_name?: string | null;
  line_code?: string | null;
  line_name?: string | null;
  station_code?: string | null;
  kric_key?: string | null;
  stn_no?: string | null;
  route_code?: string | null;
  seq?: number | null;
  name_ko: string;
  name_sub?: string | null;
  name_en?: string | null;
  name_rom?: string | null;
  name_ja?: string | null;
  name_zh_hans?: string | null;
  name_zh_hant?: string | null;
  address_road?: string | null;
  address_jibun?: string | null;
  geom?: { lat: number; lng: number } | null;
  region?: string | null;
}
/** 역연혁 사건(0007 ext.station_event) — 날짜는 일 단위로 적힌 것만 */
export interface EventOut {
  seq: number;
  event_date: string | null;
  event_raw: string;
  kind: 'open' | 'line_open' | 'close' | 'revive' | 'rename' | 'grade' | 'other';
}
export interface DistanceOut {
  opr_name?: string | null;
  line_name: string;
  from_name: string | null;
  to_name: string;
  km: number;
  basis: 'prev' | 'origin';
  ord: number | null;
}
export interface TransferOut {
  kric_key: string;
  to_line_code: string | null;
  to_line_text: string | null;
  board_position: string | null;
  distance_m: number | null;
}
export interface CodeOut {
  code_type: string;
  code: string;
  value: string | null;
}

/** 대응 규칙(7절): code = 레일포털 코드(TAGO id 로 정거장), kric_alias = 선명 대응표로 레일포털 선을 찾아 그 선의 같은 이름 역,
 * (선명 대응표가 레일포털 선 여럿이면 역번호로 좁힘 — 서울 열린데이터), name = 이름이 같은 역 그룹 하나(운영기관·지역으로 좁힘). kric_alias 는 선명이 없는 기록을 name 으로 */
export type MatchRule = 'code' | 'kric_alias' | 'name' | 'none';

interface Base {
  provider: 'data_go_kr' | 'tago' | 'kric' | 'seoul_open';
  /** 자료끼리 다를 때 먼저 믿는 순서(작을수록 먼저, EXT-6: 레일포털 10 > 서울·공단·코레일 파일 20 > TAGO 30) */
  priority: number;
  version: number;
  /** 레코드 키 — 같은 키가 둘이면 적재 도구가 `#2` 를 붙이고 보고한다 */
  key: (r: Row) => string;
  /** 원본 층에 남길 요청 인자(`_params` 가운데) — 원본 층에서 다시 변환할 때 필요한 것만 */
  keepParams?: string[];
}
export type DatasetDef =
  | (Base & {
      kind: 'station';
      match: MatchRule;
      station: (r: Row) => StationOut | null;
      events?: (r: Row) => EventOut[];
    })
  | (Base & { kind: 'distance'; distance: (rows: Keyed[]) => { key: string; out: DistanceOut }[] })
  | (Base & { kind: 'transfer'; transfer: (r: Row) => TransferOut | null })
  | (Base & { kind: 'code'; code: (r: Row) => CodeOut | null })
  | (Base & { kind: 'raw' });

const s = (r: Row, k: string) => str(r[k]);
const kricKey = (r: Row) => `${s(r, 'railOprIsttCd')}|${s(r, 'lnCd')}|${s(r, 'stinCd')}`;

/** 운영기관·선명·역명 키(국가철도공단·코레일 파일) */
const oplKey = (r: Row) => `${s(r, '철도운영기관명') ?? ''}|${s(r, '선명') ?? ''}|${s(r, '역명') ?? ''}`;

const addressFile = (r: Row): StationOut | null => {
  const n = splitName(r['역명']);
  if (!n.name) return null;
  return {
    opr_name: s(r, '철도운영기관명'),
    line_name: s(r, '선명'),
    name_ko: n.name,
    name_sub: n.sub,
    address_road: roadAddress(r['도로명주소']),
    address_jibun: jibunAddress(r['지번주소']),
  };
};
const locationFile = (r: Row): StationOut | null => {
  const n = splitName(r['역명']);
  if (!n.name) return null;
  return {
    opr_name: s(r, '철도운영기관명'),
    line_name: s(r, '선명'),
    name_ko: n.name,
    name_sub: n.sub,
    geom: point(r['위도'], r['경도']),
  };
};

/**
 * 역연혁 칸("날짜와 연혁내용을 보여주는 역 연혁표입니다. 날짜 내용 1909.11.01 보통역으로 영업개시 1938.09.22 …") → 사건.
 * 날짜는 YYYY.MM.DD(일 단위만 event_date, 1999.12 같은 월 단위는 원문만). 종류는 낱말로 가른다 — 판정은 개통일 채우기·자료 대조에서.
 */
export function stationEvents(text: unknown): EventOut[] {
  const t = (str(text) ?? '').replace(/\s+/g, ' ');
  const re = /(\d{4})\.(\d{1,2})(?:\.(\d{1,2}))?\.? (.+?)(?= \d{4}\.\d{1,2}(?:\.\d{1,2})?\.? |$)/g;
  const out: EventOut[] = [];
  for (const m of t.matchAll(re)) {
    const [, y, mo, d, body] = m;
    const what = body!.trim();
    const kind: EventOut['kind'] = /부활/.test(what)
      ? 'revive'
      : /폐지|폐역/.test(what)
        ? 'close'
        : /영업\s?개시|개업|정류장\s?설정|역 신설|역으로 신설/.test(what)
          ? 'open'
          : /선\S* ?개통|개통/.test(what)
            ? 'line_open'
            : /역명|명칭 변경|개칭/.test(what)
              ? 'rename'
              : /승격|격하|무배치|배치간이역|보통역|간이역/.test(what)
                ? 'grade'
                : 'other';
    // 없는 날짜(원문 "1934.09.31")는 날짜 칸에 넣지 않는다 — 원문만
    const dt = d ? new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d))) : null;
    const real =
      !!dt && dt.getUTCFullYear() === Number(y) && dt.getUTCMonth() === Number(mo) - 1 && dt.getUTCDate() === Number(d);
    out.push({
      seq: out.length + 1,
      event_date: real ? `${y}-${mo!.padStart(2, '0')}-${d!.padStart(2, '0')}` : null,
      event_raw: m[0].trim(),
      kind,
    });
  }
  return out;
}

/** 역간거리 파일(선 안에서 자료 순서대로, 앞 역부터) */
const prevDistance =
  (kmField: string) =>
  (rows: Keyed[]): { key: string; out: DistanceOut }[] => {
    const prev = new Map<string, string>();
    const ord = new Map<string, number>();
    const out: { key: string; out: DistanceOut }[] = [];
    for (const { key, row: r } of rows) {
      const line = s(r, '선명');
      const name = s(r, '역명');
      const km = num(r[kmField]);
      if (!line || !name || km === null) continue;
      const n = (ord.get(line) ?? 0) + 1;
      ord.set(line, n);
      out.push({
        key,
        out: {
          opr_name: s(r, '철도운영기관명'),
          line_name: line,
          from_name: prev.get(line) ?? null,
          to_name: name,
          km,
          basis: 'prev',
          ord: n,
        },
      });
      prev.set(line, name);
    }
    return out;
  };

/** 운행거리 표(역×역) — 기준역 행마다 다른 역 칸을 (기준역, 역, km) 로 편다 */
const matrixDistance =
  (lineName: string) =>
  (rows: Keyed[]): { key: string; out: DistanceOut }[] => {
    const out: { key: string; out: DistanceOut }[] = [];
    for (const { key, row: r } of rows) {
      const origin = s(r, '기준역명');
      if (!origin) continue;
      for (const [k, v] of Object.entries(r)) {
        if (k === '기준역명' || k.startsWith('_') || k === origin) continue;
        const km = num(v);
        if (km === null || km === 0) continue;
        out.push({ key, out: { line_name: lineName, from_name: origin, to_name: k, km, basis: 'origin', ord: null } });
      }
    }
    return out;
  };

export const DATASETS: Record<string, DatasetDef> = {
  // --- 레일포털(코드로 정거장에 이어진다) ---
  'kric-station-info': {
    provider: 'kric',
    kind: 'station',
    priority: 10,
    version: 3,
    match: 'code',
    key: kricKey,
    station: (r) => {
      const name = s(r, 'stinNm');
      if (!name) return null;
      return {
        opr_code: s(r, 'railOprIsttCd'),
        line_code: s(r, 'lnCd'),
        station_code: s(r, 'stinCd'),
        kric_key: kricKey(r),
        // 레일포털 역 코드는 승객용 역번호가 아닌 곳이 많다(부산·대구 0209, 서울 5~8호선 2548 같은 내부 코드) — 역번호로 견주지 않는다(판 2)
        stn_no: null,
        name_ko: name,
        name_en: s(r, 'stinNmEng'),
        name_rom: s(r, 'stinNmRom'),
        name_ja: s(r, 'stinNmJpn'),
        name_zh_hans: s(r, 'stinNmSimpcina'),
        name_zh_hant: s(r, 'stinNmTradcina'),
        address_road: roadAddress(r['roadNmAdr']),
        address_jibun: jibunAddress(r['lonmAdr']),
        geom: point(r['stinLocLat'], r['stinLocLon']),
      };
    },
  },
  'kric-subway-route-info': {
    provider: 'kric',
    kind: 'station',
    priority: 10,
    version: 1,
    match: 'code',
    key: (r) => `${s(r, 'mreaWideCd')}|${s(r, 'routCd')}|${s(r, 'stinConsOrdr')}`,
    station: (r) => {
      const name = s(r, 'stinNm');
      if (!name) return null;
      return {
        opr_code: s(r, 'railOprIsttCd'),
        line_code: s(r, 'lnCd'),
        line_name: s(r, 'routNm'),
        station_code: s(r, 'stinCd'),
        kric_key: kricKey(r),
        route_code: s(r, 'routCd'),
        seq: num(r['stinConsOrdr']),
        name_ko: name,
        region: s(r, 'mreaWideCd'),
      };
    },
  },
  'kric-station-transfer-info': {
    provider: 'kric',
    kind: 'transfer',
    priority: 10,
    version: 1,
    key: (r) => `${kricKey(r)}|${s(r, 'chtnLn') ?? ''}|${s(r, 'clsLocCont') ?? ''}|${s(r, 'stLocCont') ?? ''}`,
    transfer: (r) => ({
      kric_key: kricKey(r),
      to_line_code: s(r, 'chtnLn'),
      to_line_text: s(r, 'clsLocCont'),
      board_position: s(r, 'stLocCont'),
      distance_m: num(r['chtnDst']),
    }),
  },
  // --- TAGO ---
  'tago-subway-station-list': {
    provider: 'tago',
    kind: 'station',
    priority: 30,
    version: 1,
    match: 'code', // kric_key 는 적재 뒤 레일포털 역 정보에서 채운다(TAGO id = MTR + 운영기관 + 선 + 역)
    key: (r) => s(r, 'subwayStationId') ?? '',
    station: (r) => {
      const name = s(r, 'subwayStationName');
      if (!name) return null;
      return { station_code: s(r, 'subwayStationId'), line_name: s(r, 'subwayRouteName'), name_ko: name };
    },
  },
  'tago-train-city-stations': {
    provider: 'tago',
    kind: 'station',
    priority: 30,
    version: 1,
    match: 'name',
    key: (r) => s(r, 'nodeid') ?? '',
    keepParams: ['cityCode'],
    station: (r) => {
      const name = s(r, 'nodename');
      if (!name) return null;
      const p = r['_params'] as Row | undefined;
      return { station_code: s(r, 'nodeid'), name_ko: name, region: p ? str(p['cityCode']) : null };
    },
  },
  'tago-train-city-codes': {
    provider: 'tago',
    kind: 'code',
    priority: 30,
    version: 1,
    key: (r) => s(r, 'citycode') ?? '',
    code: (r) => (s(r, 'citycode') ? { code_type: 'city', code: s(r, 'citycode')!, value: s(r, 'cityname') } : null),
  },
  'tago-train-vehicle-kinds': {
    provider: 'tago',
    kind: 'code',
    priority: 30,
    version: 1,
    key: (r) => s(r, 'vehiclekndid') ?? '',
    code: (r) =>
      s(r, 'vehiclekndid')
        ? { code_type: 'vehicle_kind', code: s(r, 'vehiclekndid')!, value: s(r, 'vehiclekndnm') }
        : null,
  },
  // --- 서울 열린데이터 ---
  'seoul-open-subway-station': {
    provider: 'seoul_open',
    kind: 'station',
    priority: 20,
    version: 2,
    match: 'kric_alias',
    key: (r) => s(r, 'STATION_CD') ?? '',
    station: (r) => {
      const n = splitName(r['STATION_NM']);
      if (!n.name) return null;
      return {
        station_code: s(r, 'STATION_CD'),
        stn_no: s(r, 'FR_CODE'),
        line_name: s(r, 'LINE_NUM'),
        name_ko: n.name,
        name_sub: n.sub,
        name_en: s(r, 'STATION_NM_ENG'),
        name_zh_hans: s(r, 'STATION_NM_CHN'),
        name_ja: s(r, 'STATION_NM_JPN'),
      };
    },
  },
  // --- 국가철도공단·코레일 파일 데이터(공공데이터포털) ---
  // 국가철도공단 철도역 정보(공공데이터 15067652) — 받은 CSV 를 스냅샷으로(tools/api-snapshot/file_to_snapshot.py). 역연혁 → ext.station_event(0007)
  'odcloud-kr-railway-station-info': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 1,
    match: 'name',
    key: (r) => s(r, '역이름') ?? '',
    station: (r) => {
      const name = (s(r, '역이름') ?? '').replace(/역$/, '');
      if (!name) return null;
      return {
        opr_name: '한국철도공사',
        line_name: s(r, '관련노선'),
        name_ko: name,
        name_en: s(r, '역이름_영어'),
        address_road: roadAddress(r['주소']),
        geom: point(r['위도좌표'], r['경도좌표']),
      };
    },
    events: (r) => stationEvents(r['역연혁']),
  },
  'odcloud-kr-korail-metro-address': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 2,
    match: 'kric_alias',
    key: oplKey,
    station: addressFile,
  },
  'odcloud-kr-busan-address': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 2,
    match: 'kric_alias',
    key: oplKey,
    station: addressFile,
  },
  'odcloud-kr-daegu-address': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 2,
    match: 'kric_alias',
    key: oplKey,
    station: addressFile,
  },
  'odcloud-kr-seoul1-location': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 1,
    match: 'kric_alias',
    key: oplKey,
    station: locationFile,
  },
  'odcloud-kr-seoul5-location': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 1,
    match: 'kric_alias',
    key: oplKey,
    station: locationFile,
  },
  'odcloud-kr-seoul9-location': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 1,
    match: 'kric_alias',
    key: oplKey,
    station: locationFile,
  },
  'odcloud-kr-busan1-location': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 1,
    match: 'kric_alias',
    key: oplKey,
    station: locationFile,
  },
  'odcloud-kr-sinbundang-location': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 1,
    match: 'kric_alias',
    key: oplKey,
    station: locationFile,
  },
  // 좌표 정밀도가 역마다 다르다(202곳 중 46곳은 소수 2자리 — 1km 단위). 소수 5자리 이상만 좌표로 쓴다(2026-12-03 사용자 결정, 판 2)
  'odcloud-korail-station-location': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 2,
    match: 'name',
    key: (r) => s(r, '역명') ?? '',
    station: (r) => {
      const n = splitName(r['역명']);
      return n.name
        ? { name_ko: n.name, name_sub: n.sub, geom: precisePoint(r['위도'], r['경도'], 5), region: s(r, '지역본부') }
        : null;
    },
  },
  'odcloud-korail-ktx-stations': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 2,
    match: 'name',
    key: (r) => `${s(r, '노선명') ?? ''}|${s(r, '순번') ?? ''}`,
    station: (r) => {
      const n = splitName(r['역명']);
      if (!n.name) return null;
      return {
        opr_name: s(r, '철도운영기관'),
        line_name: s(r, '노선명'),
        seq: num(r['순번']),
        name_ko: n.name,
        name_sub: n.sub,
        address_road: roadAddress(r['주소']),
      };
    },
  },
  'odcloud-korail-freight-stations': {
    provider: 'data_go_kr',
    kind: 'station',
    priority: 20,
    version: 1,
    match: 'name',
    key: (r) => `${s(r, '역명') ?? ''}|${s(r, '지역') ?? ''}`,
    station: (r) => {
      const n = splitName(r['역명']);
      return n.name ? { name_ko: n.name, name_sub: n.sub, region: s(r, '지역') } : null;
    },
  },
  'odcloud-kr-korail-station-distance': {
    provider: 'data_go_kr',
    kind: 'distance',
    priority: 20,
    version: 1,
    key: oplKey,
    distance: prevDistance('역간거리(km)'),
  },
  'odcloud-kr-seoul-metro-station-distance': {
    provider: 'data_go_kr',
    kind: 'distance',
    priority: 20,
    version: 1,
    key: oplKey,
    distance: prevDistance('역간거리'),
  },
  'odcloud-kr-sinbundang-distance': {
    provider: 'data_go_kr',
    kind: 'distance',
    priority: 20,
    version: 1,
    key: oplKey,
    distance: prevDistance('역간거리'),
  },
  'odcloud-korail-distance-gyeongbu-hsr': {
    provider: 'data_go_kr',
    kind: 'distance',
    priority: 20,
    version: 1,
    key: (r) => s(r, '기준역명') ?? '',
    distance: matrixDistance('경부고속선'),
  },
  'odcloud-korail-distance-honam-hsr': {
    provider: 'data_go_kr',
    kind: 'distance',
    priority: 20,
    version: 1,
    key: (r) => s(r, '기준역명') ?? '',
    distance: matrixDistance('호남고속선'),
  },
  'odcloud-korail-distance-jeolla': {
    provider: 'data_go_kr',
    kind: 'distance',
    priority: 20,
    version: 1,
    key: (r) => s(r, '기준역명') ?? '',
    distance: matrixDistance('전라선'),
  },
  'odcloud-korail-distance-gangneung': {
    provider: 'data_go_kr',
    kind: 'distance',
    priority: 20,
    version: 1,
    key: (r) => s(r, '기준역명') ?? '',
    distance: matrixDistance('강릉선'),
  },
  'korail-run-codes': {
    provider: 'data_go_kr',
    kind: 'code',
    priority: 20,
    version: 1,
    key: (r) => `${s(r, 'type') ?? ''}|${s(r, 'code') ?? ''}`,
    code: (r) =>
      s(r, 'type') && s(r, 'code') ? { code_type: s(r, 'type')!, code: s(r, 'code')!, value: s(r, 'value') } : null,
  },
  // --- 원본 층만(EXT-5) ---
  'odcloud-korail-rail-terms': {
    provider: 'data_go_kr',
    kind: 'raw',
    priority: 20,
    version: 1,
    key: (r) => s(r, '번호') ?? '',
  },
  'odcloud-kr-rail-dictionary': {
    provider: 'data_go_kr',
    kind: 'raw',
    priority: 20,
    version: 1,
    key: (r) => s(r, '용어사전순번') ?? '',
  },
  'odcloud-kr-idle-land': {
    provider: 'data_go_kr',
    kind: 'raw',
    priority: 20,
    version: 1,
    key: (r) => s(r, '일련번호') ?? '',
  },
  'odcloud-korail-logistics-bases': {
    provider: 'data_go_kr',
    kind: 'raw',
    priority: 20,
    version: 1,
    key: (r) => s(r, '구분') ?? '',
  },
  'odcloud-korail-station-status': {
    provider: 'data_go_kr',
    kind: 'raw',
    priority: 20,
    version: 1,
    key: (r) => `${s(r, '구분') ?? ''}|${s(r, '종별') ?? ''}`,
  },
  'molit-urban-railway-line': {
    provider: 'data_go_kr',
    kind: 'raw',
    priority: 20,
    version: 1,
    key: (r) => `${s(r, 'sarea_nm') ?? ''}|${s(r, 'rte_id') ?? ''}|${s(r, 'rte_nm') ?? ''}`,
  },
};
