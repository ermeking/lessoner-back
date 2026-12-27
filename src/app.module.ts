import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Request } from 'express';
import { LoggerModule } from 'nestjs-pino';
import { isInternalRead } from './common/internal-request';
import { RolesGuard } from './common/guards/roles.guard';
import { SessionGuard } from './common/guards/session.guard';
import { OriginMiddleware } from './common/middleware/origin.middleware';
import { ConfigModule } from './config/config.module';
import { PrismaModule } from './prisma/prisma.module';
import { AdminContentModule } from './modules/admin-content/admin-content.module';
import { AdminUsersModule } from './modules/admin-users/admin-users.module';
import { AuthModule } from './modules/auth/auth.module';
import { HealthModule } from './modules/health/health.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { LearningModule } from './modules/learning/learning.module';
import { ReportsModule } from './modules/reports/reports.module';
import { StatsModule } from './modules/stats/stats.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    ConfigModule,
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
        transport:
          process.env.NODE_ENV !== 'production'
            ? { target: 'pino-pretty' }
            : undefined,
        // The session token travels in the cookie and in Set-Cookie: neither may reach the logs.
        redact: [
          'req.headers.cookie',
          'req.headers.authorization',
          'req.body.password',
          'req.body.currentPassword',
          'req.body.newPassword',
          'res.headers["set-cookie"]',
        ],
      },
    }),
    // A loose ceiling for every endpoint (a class behind one school IP must not trip it);
    // stricter limits are set per endpoint with @Throttle.
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 300 }],
      skipIf: (context) =>
        isInternalRead(
          context.switchToHttp().getRequest<Request>(),
          process.env.NODE_ENV === 'production',
        ),
    }),
    PrismaModule,
    AuthModule,
    HealthModule,
    CatalogModule,
    LearningModule,
    UsersModule,
    AdminContentModule,
    AdminUsersModule,
    ReportsModule,
    StatsModule,
  ],
  providers: [
    // Order matters: limits → session → roles (docs/ARCHITECTURE-BACKEND.md, section 4).
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(OriginMiddleware).forRoutes('*path');
  }
}
