import { Module } from '@nestjs/common';
import { ConfigModule } from '../../config/config.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { ContentImportCommand } from './content-import.command';
import { ContentImportService } from './content-import.service';

@Module({
  imports: [ConfigModule, PrismaModule],
  providers: [ContentImportCommand, ContentImportService],
})
export class ContentImportModule {}
