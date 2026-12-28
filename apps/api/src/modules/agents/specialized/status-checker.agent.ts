import { Injectable } from '@nestjs/common';
import { LlmService } from '../../llm/llm.service';
import { JsonSchema, LlmTask } from '../../llm/llm.types';
import { BaseAgent, AgentTool } from '../core/base-agent';

export type EmailOutcome =
  | 'offer'
  | 'interview'
  | 'assessment'
  | 'rejection'
  | 'confirmation'
  | 'security_code'
  | 'other';

export interface EmailClassification {
  outcome: EmailOutcome;
  confidence: number;
  suggestedAppStatus: string | null;
  mode: 'deterministic' | 'llm';
  reasoning: string;
}

const CODE_RE = /\b(?:verification|security|one[- ]time|otp)\s+code\b|\bverify your email\b|\bconfirm your application code\b/i;
const OFFER_RE = /\b(?:offer of employment|job offer|pleased to extend an offer|we['’]?d like to offer you|congratulations.*offer)\b/i;
const INTERVIEW_RE = /\b(?:interview|schedule a call|phone screen|technical screen|video call|chat with (?:our|the) team|next round)\b/i;
const ASSESSMENT_RE = /\b(?:coding (?:challenge|test|assessment)|online assessment|take[- ]home|hackerrank|codility|codesignal|karat)\b/i;
const REJECTION_RE = /\b(?:not moving forward|will not be moving forward|decided not to proceed|other candidates|regret to inform|position has been filled|not selected|unfortunately[, ]+(?:we|your|after|the))\b/i;
const CONFIRM_RE = /\b(?:thank you for applying|thanks for applying|application received|we received your application|successfully submitted your application|your application to)\b/i;

const CLASSIFY_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['offer', 'interview', 'assessment', 'rejection', 'confirmation', 'security_code', 'other'] },
    confidence: { type: 'number' },
    reasoning: { type: 'string' },
  },
  required: ['outcome', 'confidence', 'reasoning'],
};

const OUTCOME_TO_STATUS: Record<EmailOutcome, string | null> = {
  offer: 'offered',
  interview: 'interviewing',
  assessment: 'interviewing',
  rejection: 'rejected',
  confirmation: 'submitted',
  security_code: null,
  other: null,
};

/** Pure deterministic classifier for job-application status emails. */
export function classifyApplicationEmail(subject: string, snippet = ''): EmailClassification {
  const text = `${subject}\n${snippet}`;
  if (CODE_RE.test(text)) {
    return { outcome: 'security_code', confidence: 0.95, suggestedAppStatus: null, mode: 'deterministic', reasoning: 'Email contains a verification or security code.' };
  }
  if (OFFER_RE.test(text)) {
    return { outcome: 'offer', confidence: 0.92, suggestedAppStatus: OUTCOME_TO_STATUS.offer, mode: 'deterministic', reasoning: 'Offer language detected.' };
  }
  if (REJECTION_RE.test(text)) {
    return { outcome: 'rejection', confidence: 0.9, suggestedAppStatus: OUTCOME_TO_STATUS.rejection, mode: 'deterministic', reasoning: 'Rejection phrasing detected.' };
  }
  if (ASSESSMENT_RE.test(text)) {
    return { outcome: 'assessment', confidence: 0.9, suggestedAppStatus: OUTCOME_TO_STATUS.assessment, mode: 'deterministic', reasoning: 'Assessment or coding test invitation detected.' };
  }
  if (CONFIRM_RE.test(text) && !/\b(?:interview|schedule a call|phone screen|technical screen|video call|next round)\b/i.test(subject)) {
    return { outcome: 'confirmation', confidence: 0.9, suggestedAppStatus: OUTCOME_TO_STATUS.confirmation, mode: 'deterministic', reasoning: 'Application receipt confirmation detected.' };
  }
  if (INTERVIEW_RE.test(text)) {
    return { outcome: 'interview', confidence: 0.85, suggestedAppStatus: OUTCOME_TO_STATUS.interview, mode: 'deterministic', reasoning: 'Interview scheduling language detected.' };
  }
  if (CONFIRM_RE.test(text)) {
    return { outcome: 'confirmation', confidence: 0.9, suggestedAppStatus: OUTCOME_TO_STATUS.confirmation, mode: 'deterministic', reasoning: 'Application receipt confirmation detected.' };
  }
  return { outcome: 'other', confidence: 0.2, suggestedAppStatus: null, mode: 'deterministic', reasoning: 'No standard application status pattern matched.' };
}

/**
 * Status Checker Agent — classifies application emails (confirmations, rejections, assessments,
 * interviews, offers, security codes) to close the end-to-end application tracking loop.
 */
@Injectable()
export class StatusCheckerAgent extends BaseAgent {
  protected task: LlmTask = 'supervisor';

  constructor(llm: LlmService) {
    super(llm, 'StatusChecker');
  }

  protected getSystemPrompt(): string {
    return 'Classify job-application emails into offer, interview, assessment, rejection, confirmation, security_code, or other.';
  }

  protected getTools(): AgentTool[] {
    return [];
  }

  async classifyEmail(subject: string, snippet = '', userId?: string): Promise<EmailClassification> {
    const base = classifyApplicationEmail(subject, snippet);
    if (base.outcome !== 'other') return base;
    if (!/\b(?:application|candidate|role|position|job|hiring|recruit|interview)\b/i.test(`${subject} ${snippet}`)) return base;
    try {
      const llm = await this.llm.generateJSON<{ outcome: EmailOutcome; confidence: number; reasoning: string }>(
        'supervisor',
        this.getSystemPrompt(),
        JSON.stringify({ subject: subject.slice(0, 200), snippet: snippet.slice(0, 600) }),
        CLASSIFY_SCHEMA,
        { userId },
      );
      return {
        outcome: llm.outcome,
        confidence: Number.isFinite(llm.confidence) ? Math.max(0, Math.min(1, llm.confidence)) : 0.5,
        suggestedAppStatus: OUTCOME_TO_STATUS[llm.outcome] ?? null,
        mode: 'llm',
        reasoning: llm.reasoning || base.reasoning,
      };
    } catch {
      return base;
    }
  }
}
