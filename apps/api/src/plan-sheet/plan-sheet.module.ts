import { Module } from '@nestjs/common';
import { PlanSheetController } from './plan-sheet.controller';

@Module({ controllers: [PlanSheetController] })
export class PlanSheetModule {}
