import { defineConfig } from 'vitest/config';

// 워크스페이스 전체 시험. 패키지마다 vitest.config.ts 가 있으면 그 설정을 프로젝트로 쓴다.
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*'],
    passWithNoTests: true,
    // 통합 시험은 파일마다 PostGIS 컨테이너 DB 를 새로 만든다 — 작업자를 많이 쓰면 부하로 API 시험이 시간 초과로 실패한다(2026-12-02)
    maxWorkers: 3,
  },
});
