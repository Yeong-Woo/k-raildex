/**
 * 관리 API — 엑셀식 표(0011, docs/design/plan-program-page.md 5b절).
 * GET  /v1/admin/plan-sheet/items?program=a,b  반영 항목 표(고른 상위 계획 — 합집합)
 * GET  /v1/admin/plan-sheet/plans?program=a,b  계획 사업 표(비면 전부)
 * POST /v1/admin/plan-sheet/export             화면의 표(칸·행) → xlsx·csv 파일(보이는 그대로)
 * 고치기는 변경 묶음(POST /v1/admin/changesets)으로 — 이 경로는 읽기와 파일 만들기만 한다.
 */
import { Body, Controller, Get, HttpCode, Inject, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { adminSheetExportSchema } from '@k-raildex/contracts';
import { adminPlanItemSheet, adminPlanSheet, buildSheetFile } from '@k-raildex/domain';
import { z } from 'zod';
import { RequireScope } from '../auth/principal';
import { DbService } from '../db/db.service';

@Controller('v1/admin/plan-sheet')
export class PlanSheetController {
  constructor(@Inject(DbService) private readonly dbs: DbService) {}

  @Get('items')
  @RequireScope('admin:read')
  async items(@Query() query: Record<string, string | undefined>) {
    const q = z.object({ program: z.string().min(1) }).parse(query);
    return adminPlanItemSheet(this.dbs.db, q.program);
  }

  @Get('plans')
  @RequireScope('admin:read')
  async plans(@Query() query: Record<string, string | undefined>) {
    const q = z.object({ program: z.string().optional() }).parse(query);
    return adminPlanSheet(this.dbs.db, q.program);
  }

  @Post('export')
  @HttpCode(200)
  @RequireScope('admin:read')
  async export(@Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const input = adminSheetExportSchema.parse(body);
    const file = await buildSheetFile(input);
    void reply.header('Content-Type', file.contentType);
    void reply.header(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(file.filename)}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    );
    void reply.header('Cache-Control', 'no-store');
    return reply.send(file.body);
  }
}
