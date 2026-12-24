import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UpdateAutopilotDto } from './autopilot.dto';

const check = (body: object) =>
  validateSync(plainToInstance(UpdateAutopilotDto, body), { whitelist: true, forbidNonWhitelisted: true });

describe('UpdateAutopilotDto', () => {
  it('accepts paused alongside the other settings (the Settings form sends it)', () => {
    expect(check({ paused: true, dailyCap: 5, tailorResume: false, dryRun: true })).toHaveLength(0);
  });

  it('rejects a non-boolean paused', () => {
    expect(check({ paused: 'yes' })).not.toHaveLength(0);
  });
});
