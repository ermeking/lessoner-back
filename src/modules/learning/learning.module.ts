import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { LearningController } from './learning.controller';
import { LearningService } from './learning.service';

@Module({
  imports: [AccessModule],
  controllers: [LearningController],
  providers: [LearningService],
})
export class LearningModule {}
