import { Module } from '@nestjs/common';
import { TrainsController } from './trains.controller';

@Module({ controllers: [TrainsController] })
export class TrainsModule {}
