import { Module } from '@nestjs/common';
import { AdminContentController } from './admin-content.controller';
import { AdminContentService } from './admin-content.service';
import { AdminCoursesController } from './admin-courses.controller';
import { AdminExercisesController } from './admin-exercises.controller';
import { AdminLessonsController } from './admin-lessons.controller';
import { AdminModulesController } from './admin-modules.controller';
import { AdminTracksController } from './admin-tracks.controller';
import { AdminTranslationsService } from './admin-translations.service';

// Depends only on Prisma and common (docs/ARCHITECTURE-BACKEND.md, section 3): it does not use AccessService.
@Module({
  controllers: [
    AdminTracksController,
    AdminCoursesController,
    AdminModulesController,
    AdminLessonsController,
    AdminExercisesController,
    AdminContentController,
  ],
  providers: [AdminContentService, AdminTranslationsService],
})
export class AdminContentModule {}
