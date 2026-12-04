import { Module } from '@nestjs/common';
import { PlanLineageController } from './plan-lineage.controller';

@Module({ controllers: [PlanLineageController] })
export class PlanLineageModule {}
