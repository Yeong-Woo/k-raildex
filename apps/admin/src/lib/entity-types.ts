import { codes, type EntityType } from '@k-raildex/contracts';

/** URL·API 경로의 개체 종류(kebab-case) */
export const toSlug = (t: EntityType) => t.replace(/_/g, '-');
export const fromSlug = (s: string): EntityType | null => {
  const t = s.replace(/-/g, '_');
  return (codes.entityType.values as readonly string[]).includes(t) ? (t as EntityType) : null;
};

/** 내비게이션 묶음(05 문서 2절). 앞 둘(철도망·계획) 뒤에 열차·지도 묶음이 오고(Shell — 2026-12-04 사용자 지시), 나머지는 그 뒤 */
export const NAV_GROUPS: { label: string; types: EntityType[] }[] = [
  { label: '철도망', types: ['station', 'line_station', 'line', 'service', 'train_class', 'facility'] },
  { label: '계획', types: ['plan_program', 'plan_item', 'plan', 'transfer_center'] },
  { label: '연표·번호', types: ['event', 'train_number_range', 'rolling_stock_range', 'rolling_stock_model'] },
  { label: '기타', types: ['operator', 'source_group', 'source', 'route_map', 'glossary_term'] },
];
