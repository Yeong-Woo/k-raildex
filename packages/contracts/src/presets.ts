/**
 * 관리 앱 "새로 만들기" 단축 입력(프리셋) — 2026-12-03 사용자 지시.
 * 개체 종류마다 미리 채울 값 묶음. 목록 화면에 단추로 보이고, 누르면 새 개체 폼이 이 값으로 채워진 채 열린다(사람이 이름·id 를 적고 저장).
 * 값이 가리키는 상위 계획·출처는 DB 에 있어야 한다(없으면 저장할 때 검증이 막는다).
 */
import type { EntityType } from './ids';

export interface EntityPreset {
  /** 주소에 쓰는 이름(`?preset=`) */
  key: string;
  /** 단추 문구 */
  label: string;
  /** 폼 위 안내 */
  description: string;
  /** 새 개체의 기본값 위에 덮어쓸 값 */
  values: Record<string, unknown>;
}

const NRP5_HEARING = 'src-molit-nrp5-public-hearing';

export const ENTITY_PRESETS: Partial<Record<EntityType, readonly EntityPreset[]>> = {
  plan: [
    {
      key: 'nrp5-hearing',
      label: '제5차 국가철도망 계획 추가',
      description:
        '제5차 국가철도망 구축계획(pp-national-rail-5)에 반영된 계획 — 단계 "상위계획 반영"(2026-12), 출처 "제5차 국가철도망 구축계획 공청회"로 채웠습니다. 이름·id 와 반영 내역(구간·내용)을 적고 저장하세요. 정식 고시가 나오면 고시 출처로 덮어씁니다.',
      values: {
        refs: [{ program_id: 'pp-national-rail-5', class: 'new', source_id: NRP5_HEARING }],
        stage_events: [
          {
            stage: 'plan_listed',
            kind: 'reached',
            date: { value: '2026-12', precision: 'month' },
            source_id: NRP5_HEARING,
            origin: 'manual',
            note: '제5차 국가철도망 구축계획 공청회 — 정식 고시 전',
          },
        ],
        sources: [{ source_id: NRP5_HEARING, field: null, locator: null, note: null }],
      },
    },
  ],
};

export function findPreset(type: EntityType, key: string | undefined): EntityPreset | undefined {
  return key ? ENTITY_PRESETS[type]?.find((p) => p.key === key) : undefined;
}
