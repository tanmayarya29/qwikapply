import { Injectable } from '@nestjs/common';
import { GovApplyAgent, type GovPlanSnapshot } from '../agents/specialized/gov-apply.agent';
import { GovDocumentsService, officialHost } from '../gov-documents/gov-documents.service';
import type { GovApplyPlanDto, GovPlanRequestDto } from './dto/gov-job.dto';

function siteFamily(host: string): 'upsc' | 'ibps' | null {
  if (/(^|\.)(upsc|upsconline)\.(gov|nic)\.in$/.test(host)) return 'upsc';
  return /(^|\.)ibps\.in$/.test(host) ? 'ibps' : null;
}

/**
 * Builds an anonymized snapshot (detail KEYS and document METADATA only — NEVER values or file bytes)
 * and runs the ReAct + HITL planner on an official recruitment portal URL.
 */
@Injectable()
export class GovApplyPlanService {
  constructor(
    private readonly docs: GovDocumentsService,
    private readonly agent: GovApplyAgent,
  ) {}

  async plan(userId: string, dto: GovPlanRequestDto): Promise<GovApplyPlanDto> {
    const portalHost = officialHost(dto.url);
    const [details, docs, personal] = await Promise.all([
      this.docs.details(userId),
      this.docs.list(userId),
      this.docs.personalSettings(userId),
    ]);
    const snapshot: GovPlanSnapshot = {
      portalHost,
      siteFamily: siteFamily(portalHost),
      jobTitle: dto.jobTitle,
      fields: dto.fields,
      uploads: dto.uploads ?? [],
      // Keys only — actual values NEVER leave GovDocumentsService into the agent/LLM.
      availableDetailKeys: Object.keys(details).filter((k) => !!details[k as keyof typeof details]),
      personalAllowed: personal.allowed,
      documents: docs.map((d) => ({ kind: d.kind, preset: d.preset, mimeType: d.mimeType })),
    };
    return this.agent.plan(userId, snapshot);
  }
}
