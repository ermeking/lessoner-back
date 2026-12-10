import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { validationExceptionFactory } from './common/validation-exception-factory';

// Общая настройка приложения для main.ts и e2e-тестов: один и тот же префикс,
// версия, пайпы, фильтры и заголовки безопасности, как требует .claude/rules/testing.md.
export function configureApp(app: INestApplication): INestApplication {
  app.use(
    helmet({
      // The API serves JSON and the Swagger UI; upgrading Swagger's own assets to https
      // would break it on plain-http dev servers. TLS is terminated by the proxy in prod.
      contentSecurityPolicy: {
        directives: { 'upgrade-insecure-requests': null },
      },
    }),
  );
  app.use(cookieParser());

  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: validationExceptionFactory,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  return app;
}
