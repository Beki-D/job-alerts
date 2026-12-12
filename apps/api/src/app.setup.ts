import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

/** Shared by the server and the tests. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  // CV uploads arrive as base64 JSON (a 10 MB file is about 13.4 MB encoded).
  (app as NestExpressApplication).useBodyParser('json', { limit: '15mb' });
}
