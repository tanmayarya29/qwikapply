import { Injectable } from '@nestjs/common';
import { LlmService } from '../../llm/llm.service';
import { LlmTask } from '../../llm/llm.types';
import { PrismaService } from '../../prisma/prisma.service';
import { BaseAgent, AgentTool, AgentRunContext } from '../core/base-agent';

interface MatchResult {
  matchedJobs: Array<{
    title: string;
    company: string;
    url: string;
    matchScore: number;
    matchReasons: string[];
    missingSkills: string[];
  }>;
  expandedKeywords: string[];
  suggestedRoles: string[];
}

const ROLE_SYNONYMS: Record<string, string[]> = {
  sde: ['SDE', 'SWE', 'Software Engineer', 'Software Developer', 'Software Development Engineer'],
  swe: ['SWE', 'SDE', 'Software Engineer', 'Software Developer'],
  backend: ['Backend Engineer', 'Server-side Engineer', 'API Developer', 'Platform Engineer', 'Backend Developer'],
  frontend: ['Frontend Engineer', 'UI Engineer', 'Web Developer', 'Frontend Developer'],
  fullstack: ['Full Stack Engineer', 'Full-Stack Developer', 'Product Engineer'],
  devops: ['DevOps Engineer', 'SRE', 'Site Reliability Engineer', 'Platform Engineer', 'Infrastructure Engineer'],
  data: ['Data Engineer', 'ETL Developer', 'Analytics Engineer', 'Data Platform Engineer'],
  ml: ['ML Engineer', 'Machine Learning Engineer', 'AI Engineer', 'Applied Scientist'],
};

/** Pure synonym + experience-level expander shared by JobMatcherAgent and live discovery. */
export function expandRoleKeywords(keywords: string[], experienceYears?: number): string[] {
  const levelPrefixes: string[] = [];
  if (experienceYears !== undefined) {
    if (experienceYears <= 2) levelPrefixes.push('Junior', 'Associate', 'Entry-level', '');
    else if (experienceYears <= 5) levelPrefixes.push('', 'Mid-level', 'II');
    else if (experienceYears <= 8) levelPrefixes.push('Senior', 'III', 'Sr.');
    else if (experienceYears <= 12) levelPrefixes.push('Staff', 'Principal', 'Lead', 'IV');
    else levelPrefixes.push('Principal', 'Distinguished', 'Fellow');
  }
  const expanded = new Set<string>();
  for (const kw of keywords) {
    const key = kw.toLowerCase().replace(/\s+/g, '');
    const syns = ROLE_SYNONYMS[key] ? [kw, ...ROLE_SYNONYMS[key]] : [kw];
    for (const syn of syns) {
      expanded.add(syn);
      for (const prefix of levelPrefixes) {
        if (prefix) expanded.add(`${prefix} ${syn}`);
      }
    }
  }
  return Array.from(expanded);
}

/**
 * Job Matching Agent
 *
 * Responsibilities:
 * - Expand role keywords into synonyms (SDE → SWE, Software Engineer, etc.)
 * - Map experience levels (3yr → Mid, 7yr → Senior)
 * - Score jobs against user profile
 * - Suggest new roles the user might not have considered
 */
@Injectable()
export class JobMatcherAgent extends BaseAgent {
  protected task: LlmTask = 'job_match';

  constructor(
    llm: LlmService,
    private readonly prisma: PrismaService,
  ) {
    super(llm, 'JobMatcher');
  }

  protected getSystemPrompt(): string {
    return `You are the Job Matching Agent for QwikApply.

Your job is to:
1. Take user's role preferences and expand them into all common variations
2. Score job listings against the user's profile
3. Identify missing skills and match reasons
4. Suggest related roles the user might not have considered

Role synonym knowledge:
- SDE / SWE / Software Engineer / Software Developer / Programmer
- Backend Engineer / Server-side Engineer / API Developer / Platform Engineer
- Frontend Engineer / UI Engineer / Web Developer / Client-side Engineer
- Full Stack / Full-Stack Developer / Product Engineer
- DevOps / SRE / Platform Engineer / Infrastructure Engineer
- Data Engineer / ETL Developer / Analytics Engineer
- ML Engineer / AI Engineer / Applied Scientist

Experience level mapping:
- 0-2 years: Junior / Entry-level / Associate / New Grad
- 2-5 years: Mid-level / IC2 / SDE II / Engineer II
- 5-8 years: Senior / IC3 / SDE III / Staff candidate
- 8-12 years: Staff / IC4 / Principal candidate / Tech Lead
- 12+ years: Principal / IC5 / Distinguished / Fellow

When scoring, consider: skills overlap, experience match, location fit, company size preference.

Use the tools provided to look up user data and save results.`;
  }

  protected getTools(ctx: AgentRunContext): AgentTool[] {
    return [
      {
        declaration: {
          name: 'get_user_preferences',
          description: 'Retrieve the current user\'s job preferences including keywords, experience level, locations, and salary range.',
          parameters: { type: 'object', properties: {} },
        },
        execute: async () => this.getUserPreferences(ctx.userId),
      },
      {
        declaration: {
          name: 'expand_keywords',
          description: 'Expand a list of role keywords into all common synonym variations.',
          parameters: {
            type: 'object',
            properties: {
              keywords: {
                type: 'array',
                items: { type: 'string' },
                description: 'List of role keywords to expand',
              },
              experienceYears: { type: 'number', description: 'Years of experience' },
            },
            required: ['keywords'],
          },
        },
        execute: async (args) => this.expandKeywords(args.keywords, args.experienceYears),
      },
      {
        declaration: {
          name: 'save_match_results',
          description: 'Save the job matching results to the database.',
          parameters: {
            type: 'object',
            properties: {
              results: { type: 'string', description: 'JSON string of match results' },
            },
            required: ['results'],
          },
        },
        execute: async (args) => this.saveResults(ctx.userId, args.results),
      },
    ];
  }

  // ---- Tool implementations ----

  private async getUserPreferences(userId: string) {
    const prefs = await this.prisma.jobPreference.findUnique({ where: { userId } });
    if (!prefs) return { error: 'No preferences set. User needs to configure job preferences first.' };
    return prefs;
  }

  private async expandKeywords(keywords: string[], experienceYears?: number) {
    return { expandedKeywords: expandRoleKeywords(keywords, experienceYears), originalKeywords: keywords };
  }

  private async saveResults(userId: string, resultsJson: string) {
    // Log the matching results
    await this.prisma.automationLog.create({
      data: {
        userId,
        agent: 'job_matcher',
        action: 'match_complete',
        status: 'success',
        details: resultsJson,
      },
    });
    return { saved: true };
  }

  // ---- Public API ----

  /**
   * Match jobs for a user based on their preferences.
   */
  async matchJobs(userId: string): Promise<MatchResult> {
    const result = await this.run(
      'Find and match jobs for the user based on their configured preferences. Expand their keywords into all variations, then return suggested roles and expanded keyword list.',
      { userId },
    );

    if (!result.success) {
      throw new Error(`Job matching failed: ${result.error}`);
    }

    return result.output as MatchResult;
  }

  /**
   * Quick keyword expansion without full agent loop.
   */
  async quickExpand(keywords: string[], experienceYears?: number) {
    return this.expandKeywords(keywords, experienceYears);
  }
}
