import type { INestApplication } from '@nestjs/common';

/** Shared by the server and the tests. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
}
