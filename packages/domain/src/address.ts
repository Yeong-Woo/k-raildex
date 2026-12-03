/**
 * 주소(도로명주소·지번주소) 나누기·변환·좌표 찾기(2026-11-29 사용자 지시, docs/spec/04-api.md 4-3절 주소 변환).
 *
 * - 도로명 ↔ 지번 변환: 행정안전부 도로명주소 검색 API(business.juso.go.kr, 키 JUSO_API_KEY)가 1순위 — 같은 건물의
 *   도로명주소·지번주소를 한 레코드로 준다. 키가 없거나 결과가 없으면 (도로명 → 지번) VWorld 주소 검색의 같은 건물 레코드,
 *   그것도 없으면 VWorld 지오코더(좌표) → 역지오코딩(type=both)으로 후보를 만든다. 역지오코딩은 좌표가 떨어진 필지를 돌려주므로 다른 필지일 수 있다(approximate: true).
 * - 주소 → 좌표: VWorld 지오코더(getcoord, EPSG:4326, 키 VWORLD_API_KEY). 도로명 먼저, 없으면 지번.
 * - 좌표 → 주소: VWorld 역지오코딩(getAddress type=both) — 그 점이 놓인 필지·가까운 건물의 도로명·지번(근사).
 * - 결과는 개체를 바꾸지 않는다(C-8). 관리 앱이 폼에 채우고 사람이 저장한다.
 * - 호출 주소는 고정 호스트 두 곳뿐이고, 키는 응답·오류 문구에 싣지 않는다.
 */
import { DomainError } from './errors';

export type AddressKind = 'road' | 'jibun';

export interface AddressCandidate {
  road: string | null;
  jibun: string | null;
  zip: string | null;
  /** 시·도 코드(행정구역코드 앞 2자리) — 알 때만 */
  region_code: string | null;
  building: string | null;
  /** 입력 주소와 같은 쪽 주소가 정규화해서 같으면 true */
  exact: boolean;
  /** 역지오코딩 등으로 만든 후보(다른 필지일 수 있음) */
  approximate: boolean;
  point: { lat: number; lng: number } | null;
}

export interface AddressConvertResult {
  provider: 'juso' | 'vworld';
  candidates: AddressCandidate[];
  note: string | null;
}

export interface GeocodeResult {
  provider: 'vworld';
  /** 좌표를 찾은 주소 종류 */
  kind: AddressKind;
  /** VWorld 가 정제한 주소 */
  refined: string | null;
  point: { lat: number; lng: number };
}

export interface AddressHttp {
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  env: Readonly<Record<string, string | undefined>>;
}

const JUSO_URL = 'https://business.juso.go.kr/addrlink/addrLinkApi.do';
const VWORLD_ADDRESS_URL = 'https://api.vworld.kr/req/address';
const VWORLD_SEARCH_URL = 'https://api.vworld.kr/req/search';
const TIMEOUT_MS = 10_000;

// ---------------------------------------------------------------------------
// 나누기·정규화
// ---------------------------------------------------------------------------

/** 도로명주소 모양: "…로|길 [지하] 번호" (0050 이관 규칙과 같다) */
const ROAD_RE = /(로|길)\s*(지하\s*)?[0-9]/;

/** 한 칸 주소를 도로명·지번으로 나눈다(모양만 본다 — 0050 과 같은 규칙) */
export function splitAddress(text: string | null | undefined): { road: string | null; jibun: string | null } {
  const t = text?.trim();
  if (!t) return { road: null, jibun: null };
  return ROAD_RE.test(t) ? { road: t, jibun: null } : { road: null, jibun: t };
}

/** 비교용: 괄호 참고항목·공백 제거, 옛 시·도 이름을 새 이름으로 */
export function normalizeAddress(text: string): string {
  return text
    .replace(/\([^)]*\)/g, '')
    .replace(/^(광주광역시|전라남도)\s/, '전남광주통합특별시 ')
    .replace(/^서울시\s/, '서울특별시 ')
    .replace(/^인천시\s/, '인천광역시 ')
    .replace(/^강원도\s/, '강원특별자치도 ')
    .replace(/^전라북도\s/, '전북특별자치도 ')
    .replace(/\s+/g, '');
}

/** 도로명주소 검색 API 검색어: 괄호 참고항목과 허용하지 않는 특수문자를 뺀다 */
function jusoKeyword(text: string): string {
  return text
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[%=><[\]{}'";|\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function envKey(env: AddressHttp['env'], name: string): string | null {
  const v = env[name]?.trim().replace(/^["']|["']$/g, '');
  return v ? v : null;
}

/** 시도 횟수 — VWorld 는 가끔 502 를 주거나 연결을 끊는다(2026-11-29 일괄 변환에서 확인) */
const ATTEMPTS = 3;

async function getJson(http: AddressHttp, url: URL, what: string): Promise<unknown> {
  const f = http.fetchImpl ?? ((u: string, i: RequestInit) => fetch(u, i));
  let last = '';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, 300 * attempt));
    let res: Response;
    try {
      res = await f(url.toString(), { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code;
      last = `${what} 호출 실패: ${(e as Error).name}${cause ? ` ${cause}` : ''}`;
      continue;
    }
    if (res.status >= 500) {
      last = `${what} HTTP ${res.status}`;
      continue;
    }
    if (!res.ok) throw new DomainError('validation', `${what} HTTP ${res.status}`);
    const text = await res.text();
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new DomainError('validation', `${what} 응답이 JSON 이 아님`);
    }
  }
  throw new DomainError('validation', `${last} (${ATTEMPTS}회 시도)`);
}

// ---------------------------------------------------------------------------
// 행정안전부 도로명주소 검색 API
// ---------------------------------------------------------------------------

interface JusoRow {
  roadAddrPart1?: string;
  jibunAddr?: string;
  zipNo?: string;
  admCd?: string;
  bdNm?: string;
}

export async function searchJuso(http: AddressHttp, keyword: string): Promise<AddressCandidate[] | null> {
  const key = envKey(http.env, 'JUSO_API_KEY');
  if (!key) return null;
  const url = new URL(JUSO_URL);
  url.search = new URLSearchParams({
    confmKey: key,
    currentPage: '1',
    countPerPage: '10',
    keyword: jusoKeyword(keyword),
    resultType: 'json',
  }).toString();
  const body = (await getJson(http, url, '도로명주소 API')) as {
    results?: { common?: { errorCode?: string; errorMessage?: string }; juso?: JusoRow[] | null };
  };
  const common = body.results?.common;
  if (common?.errorCode && common.errorCode !== '0')
    throw new DomainError('validation', `도로명주소 API 오류 ${common.errorCode}: ${common.errorMessage ?? ''}`.trim());
  return (body.results?.juso ?? []).map((j) => ({
    road: j.roadAddrPart1?.trim() || null,
    jibun: j.jibunAddr?.trim() || null,
    zip: j.zipNo || null,
    region_code: j.admCd && /^[0-9]{2}/.test(j.admCd) ? j.admCd.slice(0, 2) : null,
    building: j.bdNm?.trim() || null,
    exact: false,
    approximate: false,
    point: null,
  }));
}

// ---------------------------------------------------------------------------
// VWorld 지오코더·역지오코딩
// ---------------------------------------------------------------------------

function vworldKey(http: AddressHttp): string {
  const key = envKey(http.env, 'VWORLD_API_KEY');
  if (!key) throw new DomainError('validation', 'VWORLD_API_KEY 가 설정되지 않음');
  return key;
}

interface VworldResponse {
  response?: {
    status?: string;
    error?: { code?: string; text?: string };
    refined?: { text?: string };
    result?: unknown;
  };
}

function vworldStatus(body: VworldResponse, what: string): 'OK' | 'NOT_FOUND' {
  const r = body.response;
  if (r?.status === 'OK') return 'OK';
  if (r?.status === 'NOT_FOUND') return 'NOT_FOUND';
  throw new DomainError('validation', `${what} 오류: ${r?.error?.code ?? r?.status ?? '응답 없음'}`);
}

/** 주소 → 좌표(VWorld getcoord). 못 찾으면 null */
export async function vworldGeocode(
  http: AddressHttp,
  address: string,
  kind: AddressKind,
): Promise<GeocodeResult | null> {
  const url = new URL(VWORLD_ADDRESS_URL);
  url.search = new URLSearchParams({
    service: 'address',
    request: 'getcoord',
    version: '2.0',
    crs: 'epsg:4326',
    type: kind === 'road' ? 'road' : 'parcel',
    refine: 'true',
    simple: 'false',
    format: 'json',
    address: address.replace(/\([^)]*\)/g, ' ').trim(),
    key: vworldKey(http),
  }).toString();
  const body = (await getJson(http, url, 'VWorld 지오코더')) as VworldResponse;
  if (vworldStatus(body, 'VWorld 지오코더') === 'NOT_FOUND') return null;
  const p = (body.response?.result as { point?: { x?: string; y?: string } } | undefined)?.point;
  const lng = Number(p?.x);
  const lat = Number(p?.y);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    provider: 'vworld',
    kind,
    refined: body.response?.refined?.text ?? null,
    point: { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 },
  };
}

/** 좌표 → 도로명·지번(VWorld getAddress type=both) */
export async function vworldReverse(
  http: AddressHttp,
  point: { lat: number; lng: number },
): Promise<{ road: string | null; jibun: string | null; zip: string | null }> {
  const url = new URL(VWORLD_ADDRESS_URL);
  url.search = new URLSearchParams({
    service: 'address',
    request: 'getAddress',
    version: '2.0',
    crs: 'epsg:4326',
    type: 'both',
    zipcode: 'true',
    simple: 'false',
    format: 'json',
    point: `${point.lng},${point.lat}`,
    key: vworldKey(http),
  }).toString();
  const body = (await getJson(http, url, 'VWorld 역지오코딩')) as VworldResponse;
  if (vworldStatus(body, 'VWorld 역지오코딩') === 'NOT_FOUND') return { road: null, jibun: null, zip: null };
  const rows = (body.response?.result ?? []) as { type?: string; text?: string; zipcode?: string }[];
  const road = rows.find((r) => r.type === 'road');
  const parcel = rows.find((r) => r.type === 'parcel');
  return {
    road: road?.text?.replace(/\s*\([^)]*\)\s*$/, '').trim() || null,
    jibun: parcel?.text?.trim() || null,
    zip: road?.zipcode || null,
  };
}

/** VWorld 검색 지번(시·군·구 없이 "삼계동 1520-2")에 도로명주소의 앞부분(시·도·시·군·구)을 붙인다 */
export function jibunWithPrefix(road: string, parcel: string): string {
  const tokens = road
    .replace(/\([^)]*\)/g, ' ')
    .trim()
    .split(/\s+/);
  const roadAt = tokens.findIndex((t, i) => /(로|길)$/.test(t) && /^(지하|[0-9])/.test(tokens[i + 1] ?? ''));
  let prefix = tokens.slice(0, roadAt < 0 ? 2 : roadAt);
  const first = parcel.trim().split(/\s+/)[0];
  const cut = prefix.indexOf(first ?? '');
  if (cut >= 0) prefix = prefix.slice(0, cut);
  return [...prefix, parcel.trim()].join(' ');
}

/** 도로명주소 → 같은 건물 레코드의 지번(VWorld 검색 type=address category=road). 정확히 같은 도로명만 */
export async function vworldSearchRoad(http: AddressHttp, road: string): Promise<AddressCandidate[]> {
  const url = new URL(VWORLD_SEARCH_URL);
  url.search = new URLSearchParams({
    service: 'search',
    request: 'search',
    version: '2.0',
    type: 'address',
    category: 'road',
    query: road.replace(/\([^)]*\)/g, ' ').trim(),
    size: '10',
    format: 'json',
    errorformat: 'json',
    key: vworldKey(http),
  }).toString();
  const body = (await getJson(http, url, 'VWorld 검색')) as VworldResponse;
  if (vworldStatus(body, 'VWorld 검색') === 'NOT_FOUND') return [];
  const items = ((body.response?.result as { items?: unknown[] } | undefined)?.items ?? []) as {
    address?: { road?: string; parcel?: string; zipcode?: string; bldnm?: string };
    point?: { x?: string; y?: string };
  }[];
  const target = normalizeAddress(road);
  const out: AddressCandidate[] = [];
  for (const it of items) {
    const r = it.address?.road?.trim();
    const parcel = it.address?.parcel?.trim();
    if (!r || !parcel || normalizeAddress(r) !== target) continue;
    const cleanRoad = r.replace(/\s*\([^)]*\)\s*$/, '').trim();
    const jibun = jibunWithPrefix(cleanRoad, parcel);
    if (out.some((c) => c.jibun === jibun)) continue;
    const lat = Number(it.point?.y);
    const lng = Number(it.point?.x);
    out.push({
      road: cleanRoad,
      jibun,
      zip: it.address?.zipcode || null,
      region_code: regionCodeOfAddress(cleanRoad),
      building: it.address?.bldnm?.trim() || null,
      exact: true,
      approximate: false,
      point:
        Number.isFinite(lat) && Number.isFinite(lng)
          ? { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 }
          : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 공개 함수
// ---------------------------------------------------------------------------

/** 시·도 이름(새·옛) → 코드. 옛 전라남도·광주광역시는 12(0050) */
const REGION_PREFIX: readonly [string, string][] = [
  ['서울특별시', '11'],
  ['부산광역시', '26'],
  ['대구광역시', '27'],
  ['인천광역시', '28'],
  ['대전광역시', '30'],
  ['울산광역시', '31'],
  ['세종특별자치시', '36'],
  ['경기도', '41'],
  ['충청북도', '43'],
  ['충청남도', '44'],
  ['경상북도', '47'],
  ['경상남도', '48'],
  ['제주특별자치도', '50'],
  ['강원특별자치도', '51'],
  ['강원도', '51'],
  ['전북특별자치도', '52'],
  ['전라북도', '52'],
  ['전남광주통합특별시', '12'],
  ['전라남도', '12'],
  ['광주광역시', '12'],
];

export function regionCodeOfAddress(text: string | null | undefined): string | null {
  const first = text?.trim().split(/\s+/)[0];
  return REGION_PREFIX.find(([n]) => n === first)?.[1] ?? null;
}

/**
 * 도로명주소 → 지번주소 또는 지번주소 → 도로명주소. from = 입력 주소 종류.
 * 도로명주소 API 결과를 먼저 쓰고, 키가 없거나 결과가 없으면 VWorld(좌표 → 역지오코딩)로 후보 하나를 만든다.
 */
export async function convertAddress(
  http: AddressHttp,
  from: AddressKind,
  address: string,
): Promise<AddressConvertResult> {
  const input = address.trim();
  if (!input) throw new DomainError('validation', '주소가 비었음');
  const target = normalizeAddress(input);
  const juso = await searchJuso(http, input);
  if (juso && juso.length) {
    const cands = juso.map((c) => ({ ...c, exact: !!c[from] && normalizeAddress(c[from]) === target }));
    cands.sort((a, b) => Number(b.exact) - Number(a.exact));
    return { provider: 'juso', candidates: cands, note: null };
  }
  if (from === 'road') {
    const same = await vworldSearchRoad(http, input);
    if (same.length)
      return {
        provider: 'vworld',
        candidates: same,
        note: (juso ? '도로명주소 API 결과 없음' : 'JUSO_API_KEY 없음') + ' — VWorld 주소 검색의 같은 건물 레코드',
      };
  }
  const geo = await vworldGeocode(http, input, from);
  if (!geo)
    return {
      provider: 'vworld',
      candidates: [],
      note: juso ? '도로명주소 API·VWorld 모두 결과 없음' : 'JUSO_API_KEY 없음 — VWorld 로 찾았으나 결과 없음',
    };
  const rev = await vworldReverse(http, geo.point);
  const same = rev[from];
  return {
    provider: 'vworld',
    candidates: [
      {
        road: rev.road,
        jibun: rev.jibun,
        zip: rev.zip,
        region_code: regionCodeOfAddress(rev.road ?? rev.jibun),
        building: null,
        exact: !!same && normalizeAddress(same) === target,
        approximate: true,
        point: geo.point,
      },
    ],
    note:
      (juso ? '도로명주소 API 결과 없음 — ' : 'JUSO_API_KEY 없음 — ') +
      'VWorld 좌표의 역지오코딩 결과라 다른 필지·건물일 수 있음(확인 후 저장)',
  };
}

/** 도로명주소(먼저)·지번주소 → 좌표. 둘 다 못 찾으면 null */
export async function geocodeAddress(
  http: AddressHttp,
  input: { road?: string | null; jibun?: string | null },
): Promise<GeocodeResult | null> {
  if (!input.road?.trim() && !input.jibun?.trim()) throw new DomainError('validation', '주소가 비었음');
  if (input.road?.trim()) {
    const r = await vworldGeocode(http, input.road, 'road');
    if (r) return r;
  }
  if (input.jibun?.trim()) return vworldGeocode(http, input.jibun, 'jibun');
  return null;
}

export interface ReverseGeocodeResult {
  provider: 'vworld';
  road: string | null;
  jibun: string | null;
  zip: string | null;
  region_code: string | null;
  point: { lat: number; lng: number };
}

/** 대한민국 대략 범위(독도·마라도 포함) — 바깥 좌표는 부르지 않는다 */
const KR_BOUNDS = { minLat: 33, maxLat: 38.7, minLng: 124.5, maxLng: 132 };

/** 좌표 → 도로명·지번(VWorld 역지오코딩). 둘 다 없으면 null. 점이 놓인 필지라 역 출입구·건물과 다를 수 있다 */
export async function reverseGeocode(
  http: AddressHttp,
  point: { lat: number; lng: number },
): Promise<ReverseGeocodeResult | null> {
  const { lat, lng } = point;
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < KR_BOUNDS.minLat ||
    lat > KR_BOUNDS.maxLat ||
    lng < KR_BOUNDS.minLng ||
    lng > KR_BOUNDS.maxLng
  )
    throw new DomainError('validation', '대한민국 범위 밖 좌표');
  const r = await vworldReverse(http, point);
  if (!r.road && !r.jibun) return null;
  return {
    provider: 'vworld',
    ...r,
    region_code: regionCodeOfAddress(r.road ?? r.jibun),
    point: { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 },
  };
}
