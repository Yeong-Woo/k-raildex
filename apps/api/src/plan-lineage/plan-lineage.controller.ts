/** 관리 API — 계획 계보(0009 PL): 회차가 있는 상위 계획 종류 하나의 반영 항목·계보 간선. 읽기 전용 */
import { Controller, Get, Inject, Query } from '@nestjs/common';
import { adminPlanLineage } from '@k-raildex/domain';
import { z } from 'zod';
import { RequireScope } from '../auth/principal';
import { DbService } from '../db/db.service';

@Controller('v1/admin/plan-lineage')
export class PlanLineageController {
  constructor(@Inject(DbService) private readonly dbs: DbService) {}

  @Get()
  @RequireScope('admin:read')
  async lineage(@Query() query: Record<string, string | undefined>) {
    const q = z.object({ kind: z.string().min(1).default('national_rail') }).parse(query);
    return adminPlanLineage(this.dbs.db, q.kind);
  }
}
