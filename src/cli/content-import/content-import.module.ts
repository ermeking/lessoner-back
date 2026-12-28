import { Module } from '@nestjs/common';
import { ConfigModule } from '../../config/config.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { ContentPublishCommand } from '../content-publish/content-publish.command';
import { ContentPublishService } from '../content-publish/content-publish.service';
import { ContentImportCommand } from './content-import.command';
import { ContentImportService } from './content-import.service';

@Module({
  imports: [ConfigModule, PrismaModule],
  providers: [
    ContentImportCommand,
    ContentImportService,
    ContentPublishCommand,
    ContentPublishService,
  ],
})
export class ContentImportModule {}
