import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { FormField } from "../agents/specialized/page-analyzer.agent";

type FlowPageData = {
  url: string;
  pageType: string;
  fields: FormField[];
  filledData: { question: string; answer: string }[];
  selectorsUsed: string[];
  buttonsClicked: string[];
};

type FlowData = {
  pages: FlowPageData[];
  totalDurationMs: number;
  strategy: string;
};

@Injectable()
export class KnowledgeService {
  private readonly logger = new Logger(KnowledgeService.name);

  constructor(private readonly prisma: PrismaService) {}

  async recordSuccess(platform: string, url: string, flowData: FlowData) {
    const urlPattern = this.toUrlPattern(url);
    const key = `flow:${urlPattern}`;
    const value = JSON.stringify(flowData);

    await this.prisma.platformKnowledge.upsert({
      where: {
        platform_knowledgeType_key: {
          platform,
          knowledgeType: "form_flow",
          key,
        },
      },
      update: {
        value,
        urlPattern,
        successCount: { increment: 1 },
        lastUsedAt: new Date(),
      },
      create: {
        platform,
        urlPattern,
        knowledgeType: "form_flow",
        key,
        value,
        successCount: 1,
        lastUsedAt: new Date(),
      },
    });
  }

  async recordFailure(
    platform: string,
    url: string,
    error: string,
    context: Record<string, unknown>,
  ) {
    const urlPattern = this.toUrlPattern(url);
    const key = `failure:${urlPattern}`;
    const value = JSON.stringify({
      error,
      context,
      at: new Date().toISOString(),
    });

    await this.prisma.platformKnowledge.upsert({
      where: {
        platform_knowledgeType_key: {
          platform,
          knowledgeType: "strategy",
          key,
        },
      },
      update: {
        value,
        urlPattern,
        failureCount: { increment: 1 },
        lastUsedAt: new Date(),
      },
      create: {
        platform,
        urlPattern,
        knowledgeType: "strategy",
        key,
        value,
        failureCount: 1,
        lastUsedAt: new Date(),
      },
    });
  }

  async getKnowledge(platform: string, url: string) {
    const hostname = this.getHostname(url);
    return this.prisma.platformKnowledge.findMany({
      where: {
        platform,
        OR: [{ urlPattern: hostname }, { urlPattern: "*" }],
      },
      orderBy: [{ successCount: "desc" }, { updatedAt: "desc" }],
    });
  }

  async getBestStrategy(platform: string) {
    const candidates = await this.prisma.platformKnowledge.findMany({
      where: {
        platform,
        knowledgeType: { in: ["strategy", "form_flow"] },
      },
      orderBy: [{ successCount: "desc" }, { updatedAt: "desc" }],
      take: 1,
    });

    const best = candidates[0];
    if (!best) return null;

    const total = best.successCount + best.failureCount;
    const confidence = total > 0 ? best.successCount / total : 0.5;
    return {
      strategy: best.key,
      confidence,
      data: this.safeParse(best.value),
    };
  }

  async getReplayFlow(platform: string, url: string) {
    const urlPattern = this.toUrlPattern(url);
    const item = await this.prisma.platformKnowledge.findUnique({
      where: {
        platform_knowledgeType_key: {
          platform,
          knowledgeType: "form_flow",
          key: `flow:${urlPattern}`,
        },
      },
    });
    return item ? this.safeParse(item.value) : null;
  }

  async recordSelectorOutcome(
    platform: string,
    url: string,
    selector: string,
    success: boolean,
  ) {
    if (!selector) return;
    const urlPattern = this.toUrlPattern(url);
    await this.prisma.platformKnowledge.upsert({
      where: {
        platform_knowledgeType_key: {
          platform,
          knowledgeType: "selector",
          key: selector,
        },
      },
      update: {
        urlPattern,
        successCount: success ? { increment: 1 } : undefined,
        failureCount: success ? undefined : { increment: 1 },
        lastUsedAt: new Date(),
      },
      create: {
        platform,
        urlPattern,
        knowledgeType: "selector",
        key: selector,
        value: JSON.stringify({ selector }),
        successCount: success ? 1 : 0,
        failureCount: success ? 0 : 1,
        lastUsedAt: new Date(),
      },
    });
  }

  private getHostname(url: string): string {
    try {
      return new URL(url).hostname;
    } catch {
      return "*";
    }
  }

  private toUrlPattern(url: string): string {
    try {
      const parsed = new URL(url);
      return parsed.hostname;
    } catch {
      return "*";
    }
  }

  private safeParse(value: string) {
    try {
      return JSON.parse(value);
    } catch {
      this.logger.debug("Failed to parse knowledge JSON");
      return null;
    }
  }
}
