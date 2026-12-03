/**
 * 관리 앱 지도의 바탕 자료(현재 노선·계획 선형·시설 선로·역 그룹 점·차량기지) — 화면마다 따로 쓰던 useQuery 를 한 훅으로
 * (리팩터링 C-3, 2026-12-03). 캐시 키가 같아 화면을 오가도 한 번만 받는다. 저장 뒤 `['map']` 무효화로 함께 갱신된다.
 */
import { useQuery } from '@tanstack/react-query';
import { apiOptional } from '../lib/api';
import type { FeatureCollection } from './useMap';

export type BaseMapLayer = 'current-lines' | 'plan-lines' | 'facility-tracks' | 'current-stations' | 'depots';

export function useBaseMapData(layer: BaseMapLayer, enabled = true) {
  return useQuery({
    queryKey: ['map', layer],
    enabled,
    queryFn: () => apiOptional<FeatureCollection>(`/v1/admin/map/${layer}`),
  });
}
