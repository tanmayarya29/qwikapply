import { Injectable } from '@nestjs/common';
import type { AtsAdapter, AtsId } from './ats.types';
import { AshbyAdapter } from './ashby.adapter';
import { GreenhouseAdapter } from './greenhouse.adapter';
import { LeverAdapter } from './lever.adapter';
import { SmartRecruitersAdapter } from './smartrecruiters.adapter';
import { WorkableAdapter } from './workable.adapter';

@Injectable()
export class AtsRegistry {
  private readonly adapters: AtsAdapter[] = [
    new GreenhouseAdapter(),
    new LeverAdapter(),
    new AshbyAdapter(),
    new SmartRecruitersAdapter(),
    new WorkableAdapter(),
  ];

  /** Adapter that recognises this URL, or null (unknown ATS / custom domain). */
  forUrl(url: string): AtsAdapter | null {
    return this.adapters.find((a) => a.parseUrl(url) !== null) ?? null;
  }

  get(id: AtsId): AtsAdapter {
    const a = this.adapters.find((x) => x.id === id);
    if (!a) throw new Error(`No ATS adapter registered for "${id}"`);
    return a;
  }

  all(): AtsAdapter[] {
    return [...this.adapters];
  }
}
