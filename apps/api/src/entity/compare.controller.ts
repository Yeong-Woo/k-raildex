/**
 * 자료 대조(docs/design/data-compare-review.md 4절): 외부 기준 자료와 도감 값이 엇갈린 칸 목록·고르기·도감 유지.
 * 고르기는 변경 묶음 하나(도메인 적용기 — EntityService.apply), 도감 유지는 ext.compare_decision(대조 상태).
 */
import { Body, Controller, Get, HttpCode, Inject, Post, Query } from '@nestjs/common';
import { codes, compareKeepSchema, comparePickSchema } from '@k-raildex/contracts';
import { compareClearDecisions, compareKeep, compareList, comparePickOps } from '@k-raildex/domain';
import { z } from 'zod';
import { CurrentPrincipal, RequireScope, type Principal } from '../auth/principal';
import { limitParam, offsetParam, writeOptionsSchema } from '../common/http';
import { EntityService } from './entity.service';

type Q = Record<string, string | undefined>;

@Controller('v1/admin/compare')
export class CompareController {
  constructor(@Inject(EntityService) private readonly svc: EntityService) {}

  @Get()
  @RequireScope('admin:read')
  async list(@Query() query: Q) {
    const q = z
      .object({
        kind: z.enum(codes.compareKind.values).optional(),
        q: z.string().min(1).optional(),
        region: z.string().min(1).optional(),
        dataset: z.string().min(1).optional(),
        limit: limitParam,
        offset: offsetParam,
      })
      .parse(query);
    return compareList(this.svc.db, q);
  }

  @Post('pick')
  @HttpCode(200)
  @RequireScope('admin:write')
  async pick(@Body() body: unknown, @Query() query: Q, @CurrentPrincipal() p: Principal) {
    const input = comparePickSchema.parse(body ?? {});
    const opts = writeOptionsSchema.parse(query);
    const ops = await comparePickOps(this.svc.db, input);
    const r = await this.svc.apply(p, ops, opts, input.title ?? `자료 대조 — ${input.picks.length}칸 고름`);
    if (!opts.dry_run) await compareClearDecisions(this.svc.db, input.picks);
    return { changeset_id: r.changeset_id, data_version: r.data_version, dry_run: opts.dry_run, ops: ops.length };
  }

  @Post('keep')
  @HttpCode(200)
  @RequireScope('admin:write')
  async keep(@Body() body: unknown, @CurrentPrincipal() p: Principal) {
    const input = compareKeepSchema.parse(body ?? {});
    return compareKeep(this.svc.db, input, p.userId);
  }
}
