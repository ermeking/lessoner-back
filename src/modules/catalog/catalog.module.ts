import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';

@Module({
  imports: [AccessModule],
  controllers: [CatalogController],
  providers: [CatalogService],
})
export class CatalogModule {}
