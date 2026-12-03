/**
 * 역 그룹·정거장 표시 이름(docs/spec/03-data-model.md 2-4절, 0069).
 * 저장 이름에는 정거장 접미사를 넣지 않고, 화면에는 저장 이름 + 접미사를 보인다.
 * SQL 뷰 v_station_display·v_line_station_display 와 같은 규칙 — packages/domain 교차 시험이 맞춘다.
 */
import type { codes } from './codes';

type KorailStationClass = (typeof codes.korailStationClass.values)[number];

/** 정거장 접미사. 높은 것부터(역 그룹은 정거장 중 가장 높은 것) */
export const STOP_NAME_SUFFIXES = ['역', '조차장', '신호장', '신호소'] as const;
export type StopNameSuffix = (typeof STOP_NAME_SUFFIXES)[number];

/** 코레일 정거장 등급 → 접미사. 등급이 없으면 역 그룹 접미사를 쓴다(stationNameSuffix) */
export function stopNameSuffix(korailClass: KorailStationClass | string | null | undefined): StopNameSuffix {
  switch (korailClass) {
    case 'yard':
      return '조차장';
    case 'signal_station':
      return '신호장';
    case 'signal_post':
      return '신호소';
    default:
      return '역';
  }
}

const CURRENT = new Set(['operating', 'suspended', 'under_construction', 'planned']);

/** 역 그룹 접미사: 등급 있는 정거장 중 현재 정거장을 먼저, 그중 가장 높은 접미사. 없으면 "역" */
export function stationNameSuffix(
  stops: readonly { korail_class: string | null | undefined; status: string }[],
): StopNameSuffix {
  const classed = stops.filter((s) => s.korail_class);
  const current = classed.filter((s) => CURRENT.has(s.status));
  const pool = current.length ? current : classed;
  if (!pool.length) return '역';
  const rank = (x: StopNameSuffix) => STOP_NAME_SUFFIXES.indexOf(x);
  return pool.map((s) => stopNameSuffix(s.korail_class)).sort((a, b) => rank(a) - rank(b))[0]!;
}

const TAIL_PAREN = /^(.*?)(\s*\([^()]*\))$/;
const PROVISIONAL_CODE = /^[A-Z]{1,3}[0-9]+$/;
const OLD_MARK = /\s*\(구\)$/;

/**
 * 표시 이름 = 저장 이름 + 접미사(0069·0070).
 * - 옛 역 구분 "(구)"는 앞으로 뺀다: 해운대(구) → (구)해운대역(0071)
 * - 끝의 다른 괄호(부역명) 앞에 끼운다: 방림(양림역사문화마을) → 방림역(양림역사문화마을)
 * - "역"은 이미 "역"으로 끝나는 이름(노면전차 "서대전역")·임시 이름(계획 정거장 번호 "114정거장", 부호 "SB08")에 붙이지 않는다
 */
export function displayName(base: string, suffix: StopNameSuffix): string {
  if (!base) return base;
  // 옛 역 구분 "(구)"는 앞으로(0071): 해운대(구) → (구)해운대역
  const old = OLD_MARK.test(base);
  const b = old ? base.replace(OLD_MARK, '') : base;
  const m = TAIL_PAREN.exec(b);
  const core = m ? m[1]! : b;
  const tail = m ? m[2]! : '';
  const keep = suffix === '역' && (core.endsWith('역') || core.includes('정거장') || PROVISIONAL_CODE.test(core));
  return (old ? '(구)' : '') + (keep ? b : core + suffix + tail);
}

/** 부역명 병기 정식 이름(name_full)에 접미사 끼우기: "대사(충남대병원)" → "대사역(충남대병원)" */
export function displayNameFull(
  base: string,
  nameFull: string | null | undefined,
  suffix: StopNameSuffix,
): string | null {
  if (nameFull == null) return null;
  if (base && nameFull.startsWith(base)) return displayName(base, suffix) + nameFull.slice(base.length);
  return nameFull;
}

/** 저장 이름이 정거장 접미사로 끝나는지(품질 X-stop-name-suffix 와 같은 규칙) */
export const STORED_NAME_SUFFIX_RE = /(신호장|신호소|조차장|화물역)$/;
