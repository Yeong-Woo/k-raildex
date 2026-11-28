/** 운영 API 응답 형태(apps/api ops.controller · packages/domain ops.ts)와 조회 훅 */
import { useQuery } from '@tanstack/react-query';
import type { AgentBudgetStatus, JobState, OpsJob, OpsStatus, ValidationResult } from '@k-raildex/domain';
import { api, apiOptional, qs } from '../lib/api';

// 응답 형태는 도메인 타입을 그대로 쓴다(형식만 가져오므로 브라우저 번들에 서버 코드가 들어가지 않는다)
export type { JobState, OpsJob, OpsStatus, ValidationResult };
export type AgentBudget = AgentBudgetStatus;
export const PENDING_STATES: readonly JobState[] = ['created', 'retry', 'active'];

export const STATE_LABEL: Record<JobState, string> = {
  created: '대기',
  retry: '재시도 대기',
  active: '실행 중',
  completed: '완료',
  cancelled: '취소',
  failed: '실패',
};
export const STATE_TONE: Record<JobState, 'neutral' | 'good' | 'warn' | 'danger' | 'info'> = {
  created: 'neutral',
  retry: 'warn',
  active: 'info',
  completed: 'good',
  cancelled: 'neutral',
  failed: 'danger',
};

export interface RunnableJobs {
  items: { task: string; label: string; description: string }[];
  jobs: { name: string; label: string; description: string }[];
}

export interface ApiToken {
  id: string;
  name: string;
  scopes: string[];
  user_kind: string;
  user_name: string;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
}

export const fmtTime = (v: string | null | undefined) => (v ? v.slice(0, 19).replace('T', ' ') : '—');

/** 걸린 시간(초) */
export function duration(j: Pick<OpsJob, 'started_at' | 'completed_at'>): string {
  if (!j.started_at) return '—';
  const end = j.completed_at ? Date.parse(j.completed_at) : Date.now();
  const s = Math.max(0, (end - Date.parse(j.started_at)) / 1000);
  return s < 60 ? `${s.toFixed(1)}초` : `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초`;
}

export function useOpsStatus(refetchMs = 15_000) {
  return useQuery({
    queryKey: ['ops-status'],
    queryFn: () => apiOptional<OpsStatus>('/v1/admin/ops/status'),
    refetchInterval: refetchMs,
  });
}

/** 끝나지 않은 작업이 하나라도 있으면 3초마다 새로 고침 */
export const JOBS_REFRESH_MS = 3000;

export function useJobs(filter: { state?: string; name?: string; kind?: string }) {
  return useQuery({
    queryKey: ['jobs', filter],
    queryFn: () => api<{ items: OpsJob[]; total: number; pgboss: boolean }>(`/v1/admin/jobs${qs(filter)}`),
    refetchInterval: (q) =>
      q.state.data?.items.some((j) => PENDING_STATES.includes(j.state)) ? JOBS_REFRESH_MS : false,
  });
}
