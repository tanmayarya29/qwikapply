import { Injectable, Logger } from '@nestjs/common';
import { LlmService } from '../../llm/llm.service';
import { JsonSchema } from '../../llm/llm.types';

export enum TaskType {
  MATCH_JOBS = 'match_jobs',
  TAILOR_RESUME = 'tailor_resume',
  ANALYZE_PAGE = 'analyze_page',
  FILL_FORM = 'fill_form',
  ANSWER_QUESTION = 'answer_question',
  GOV_APPLY = 'gov_apply',
  CHECK_STATUS = 'check_status',
  UNKNOWN = 'unknown',
}

export interface SupervisorDecision {
  taskType: TaskType;
  priority: 'high' | 'medium' | 'low';
  agentToInvoke: string;
  reasoning: string;
  params: Record<string, any>;
  requiresHITL: boolean;
}

/**
 * Supervisor Agent — the brain of the system.
 *
 * Responsibilities:
 * - Classifies incoming tasks
 * - Routes to the correct specialized agent
 * - Makes priority decisions
 * - Determines if HITL is needed
 */
@Injectable()
export class SupervisorAgent {
  private readonly logger = new Logger('Agent:Supervisor');

  constructor(private readonly llm: LlmService) {}

  private readonly SYSTEM_PROMPT = `You are the Supervisor Agent for QwikApply, an AI job application system.

Your role is to analyze incoming tasks and route them to the correct specialized agent.

Available agents:
- job_matcher: Finds and matches jobs to user profile. Use for job searching, role matching, synonym expansion.
- resume_tailor: Modifies resumes for specific job descriptions. Use for CV customization, ATS optimization.
- page_analyzer: Classifies live pages or extension DOM snapshots and recommends the safest next action.
- form_filler: Fills application forms on job sites. Use for browser-based form automation.
- qa_learner: Handles new/unknown questions. Use when a question isn't in the Q&A bank.
- gov_apply: Plans and gates official government job applications with HITL steps.
- status_checker: Classifies application emails (confirmations, rejections, assessments, interviews, offers).

Return JSON with: taskType, priority, agentToInvoke, reasoning, params, requiresHITL.`;

  private static readonly DECISION_SCHEMA: JsonSchema = {
    type: 'object',
    properties: {
      taskType: { type: 'string', enum: ['match_jobs', 'tailor_resume', 'analyze_page', 'fill_form', 'answer_question', 'gov_apply', 'check_status', 'unknown'] },
      priority: { type: 'string', enum: ['high', 'medium', 'low'] },
      agentToInvoke: { type: 'string', enum: ['job_matcher', 'resume_tailor', 'page_analyzer', 'form_filler', 'qa_learner', 'gov_apply', 'status_checker'] },
      reasoning: { type: 'string' },
      params: { type: 'object', description: 'Free-form parameters for the target agent' },
      requiresHITL: { type: 'boolean' },
    },
    required: ['taskType', 'priority', 'agentToInvoke', 'reasoning', 'params', 'requiresHITL'],
  };

  /**
   * Classify and route a task to the appropriate agent.
   */
  async route(taskDescription: string, context: Record<string, any> = {}): Promise<SupervisorDecision> {
    this.logger.log(`Routing: ${taskDescription.substring(0, 60)}...`);

    try {
      const decision = await this.llm.generateJSON<SupervisorDecision>(
        'supervisor',
        this.SYSTEM_PROMPT,
        `Task: ${taskDescription}\nContext: ${JSON.stringify(context)}`,
        SupervisorAgent.DECISION_SCHEMA,
        { userId: typeof context.userId === 'string' ? context.userId : undefined },
      );

      this.logger.log(`Routed to ${decision.agentToInvoke} (${decision.priority}) — ${decision.reasoning}`);
      return decision;
    } catch (err: any) {
      this.logger.error(`Routing failed: ${err.message}`);

      // Fallback: simple keyword-based routing
      return this.fallbackRoute(taskDescription);
    }
  }

  /**
   * Keyword-based fallback routing when the LLM is unavailable.
   */
  private fallbackRoute(task: string): SupervisorDecision {
    const lower = task.toLowerCase();

    if (lower.includes('gov') || lower.includes('government') || lower.includes('official portal')) {
      return { taskType: TaskType.GOV_APPLY, priority: 'high', agentToInvoke: 'gov_apply', reasoning: 'Keyword match: government portal', params: {}, requiresHITL: true };
    }
    if (lower.includes('analyze') || lower.includes('page snapshot') || lower.includes('classify page')) {
      return { taskType: TaskType.ANALYZE_PAGE, priority: 'high', agentToInvoke: 'page_analyzer', reasoning: 'Keyword match: page analysis', params: {}, requiresHITL: false };
    }
    if (lower.includes('match') || lower.includes('find job') || lower.includes('search')) {
      return { taskType: TaskType.MATCH_JOBS, priority: 'medium', agentToInvoke: 'job_matcher', reasoning: 'Keyword match: job search', params: {}, requiresHITL: false };
    }
    if (lower.includes('resume') || lower.includes('tailor') || lower.includes('cv')) {
      return { taskType: TaskType.TAILOR_RESUME, priority: 'high', agentToInvoke: 'resume_tailor', reasoning: 'Keyword match: resume', params: {}, requiresHITL: false };
    }
    if (lower.includes('apply') || lower.includes('fill') || lower.includes('form')) {
      return { taskType: TaskType.FILL_FORM, priority: 'high', agentToInvoke: 'form_filler', reasoning: 'Keyword match: form fill', params: {}, requiresHITL: false };
    }
    if (lower.includes('question') || lower.includes('answer')) {
      return { taskType: TaskType.ANSWER_QUESTION, priority: 'medium', agentToInvoke: 'qa_learner', reasoning: 'Keyword match: Q&A', params: {}, requiresHITL: false };
    }
    if (lower.includes('status') || lower.includes('check')) {
      return { taskType: TaskType.CHECK_STATUS, priority: 'low', agentToInvoke: 'status_checker', reasoning: 'Keyword match: status', params: {}, requiresHITL: false };
    }

    return { taskType: TaskType.UNKNOWN, priority: 'low', agentToInvoke: 'qa_learner', reasoning: 'No keyword match, defaulting to Q&A', params: {}, requiresHITL: true };
  }
}
