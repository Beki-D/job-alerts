import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { PREVIEW_FETCHER } from '../collector/collector.service';
import { SITE_FETCHER } from '../sources/website/site-fetcher';

const offline = async () => {
  throw new Error('offline in tests');
};

/** The whole API against the test schema, never touching the network (pages can be supplied per test). */
export async function createTestApp(pages: Record<string, string> = {}): Promise<INestApplication> {
  const ref = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PREVIEW_FETCHER)
    .useValue({ fetchPage: offline })
    .overrideProvider(SITE_FETCHER)
    .useValue({ fetchPage: async (url: string) => pages[url] ?? offline() })
    .compile();
  const app = ref.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}
