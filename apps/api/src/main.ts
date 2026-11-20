import './config/env';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { loadSettings } from './config/settings';

async function bootstrap(): Promise<void> {
  const settings = loadSettings();
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  // Local only: no login in v1. In Docker the container listens on all interfaces and compose publishes on 127.0.0.1.
  await app.listen(settings.apiPort, process.env.API_HOST || '127.0.0.1');
}

void bootstrap();
