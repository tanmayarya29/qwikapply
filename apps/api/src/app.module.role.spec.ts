import 'reflect-metadata';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { Injectable, Module } from '@nestjs/common';
import { Cron, CronExpression, SchedulerRegistry } from '@nestjs/schedule';
import { NestFactory } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { AppModule, disableBackgroundProcessors } from './app.module';
import { AutomationProcessor } from './modules/automation/automation.processor';
import { ResumeRenderProcessor } from './modules/resumes/resume-render.processor';

@Injectable()
class CronProbe {
  @Cron(CronExpression.EVERY_HOUR)
  tick() {}
}

async function bootProbe(role: 'api' | 'worker' | 'all') {
  @Module({ imports: [...(AppModule.register(role).imports ?? [])], providers: [CronProbe] })
  class ProbeModule {}
  const app = await NestFactory.createApplicationContext(ProbeModule, { logger: false });
  const registry = (() => {
    try {
      return app.get(SchedulerRegistry);
    } catch {
      return null;
    }
  })();
  const jobs = registry ? registry.getCronJobs().size : 0;
  await app.close();
  return { hasScheduler: !!registry, jobs };
}

describe('role gating', () => {
  it('registers crons only in worker and all', async () => {
    expect(await bootProbe('api')).toEqual({ hasScheduler: false, jobs: 0 });
    expect((await bootProbe('worker')).jobs).toBe(1);
    expect((await bootProbe('all')).jobs).toBe(1);
  });

  it('only the known processors exist, so gating it covers every @Processor', () => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts') && !p.endsWith('.spec.ts') && /@Processor\(/.test(readFileSync(p, 'utf8'))) found.push(name);
      }
    };
    walk(join(__dirname));
    expect(found.sort()).toEqual(['automation.processor.ts', 'resume-render.processor.ts']);
  });

  it('keeps the processor in worker/all and strips it in api', () => {
    const has = () => Reflect.hasMetadata('bullmq:processor_metadata', AutomationProcessor);
    const hasRender = () => Reflect.hasMetadata('bullmq:processor_metadata', ResumeRenderProcessor);
    disableBackgroundProcessors('worker');
    disableBackgroundProcessors('all');
    expect(has()).toBe(true);
    expect(hasRender()).toBe(true);
    disableBackgroundProcessors('api');
    expect(has()).toBe(false);
    expect(hasRender()).toBe(false);
    expect(AutomationProcessor.prototype.onApplicationBootstrap.call({})).toBeUndefined();
  });
});
