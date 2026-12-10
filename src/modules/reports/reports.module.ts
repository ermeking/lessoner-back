import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AdminReportsController } from './admin-reports.controller';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

// Whether a student may report about a lesson is the same question as whether they may read it,
// and access decisions live only in AccessService.
@Module({
  imports: [AccessModule],
  controllers: [ReportsController, AdminReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
