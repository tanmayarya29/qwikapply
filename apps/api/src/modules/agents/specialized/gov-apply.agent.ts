import { Injectable } from '@nestjs/common';
import { isUserOnly } from '../../../common/form-rules/user-only';
import { detailFor } from '../../gov-documents/gov-details';
import { LlmService } from '../../llm/llm.service';
import { LlmTask } from '../../llm/llm.types';
import { AgentRunContext, AgentTool, BaseAgent } from '../core/base-agent';

export const GOV_HITL_KINDS = [
  'declaration',
  'consent',
  'signature',
  'captcha',
  'otp',
  'payment',
  'identity_number',
  'missing_detail',
  'missing_document',
  'ambiguous_field',
  'final_submit',
] as const;
export type GovHitlKind = (typeof GOV_HITL_KINDS)[number];

export interface GovPlanFieldInput {
  key: string;
  label: string;
  fieldType?: string;
  required?: boolean;
}

export interface GovPlanDocMeta {
  kind: string;
  preset: string | null;
  mimeType: string;
}

/** Anonymized snapshot passed into the ReAct agent: NEVER contains actual detail values, file bytes, or personal fields. */
export interface GovPlanSnapshot {
  portalHost: string;
  /** Optional preset family key (e.g. from portal image-size rules), kept portal-agnostic inside the agent. */
  siteFamily: string | null;
  jobTitle?: string;
  fields: GovPlanFieldInput[];
  uploads: GovPlanFieldInput[];
  availableDetailKeys: string[];
  personalAllowed: boolean;
  documents: GovPlanDocMeta[];
}

export interface GovPlanFillAction {
  key: string;
  label: string;
  source: 'gov_detail' | 'gov_document';
  targetKey: string;
}

export interface GovPlanHitlGate {
  key: string;
  label: string;
  kind: GovHitlKind;
  reason: string;
  blocking: boolean;
}

export interface GovPlanTraceStep {
  step: number;
  thought: string;
  action: string;
  observation: string;
  status: 'ready' | 'needs_human' | 'blocked';
}

export interface GovApplyPlan {
  mode: 'react_llm' | 'deterministic';
  summary: string;
  canAutoFill: boolean;
  fillActions: GovPlanFillAction[];
  hitlGates: GovPlanHitlGate[];
  trace: GovPlanTraceStep[];
}

const FILE_RULES: [string, RegExp][] = [
  ['photo', /\bphoto(?:graph)?\b(?! (?:id|identity)\b)/i],
  ['signature', /\bsignature\b/i],
  ['thumb', /\bthumb\b/i],
  ['class10', /\b(?:class (?:10|x)|10th|matric\w*)\b.*\bcertificate\b/i],
  ['class12', /\b(?:class (?:12|xii)|12th|higher secondary|intermediate)\b.*\bcertificate\b/i],
  ['marksheet', /\b(?:degree|graduation|bachelors?)\b.*\bmark ?sheets?\b/i],
  ['degree', /\b(?:degree|graduation|bachelors?)\b.*\bcertificate\b/i],
  ['category_certificate', /\b(?:caste|category|sc st obc|ews)\b.*\bcertificate\b/i],
  ['disability_certificate', /\b(?:disability|pwbd|pwd)\b.*\bcertificate\b/i],
];

const IDENTITY_RE = /\baadhaa?r\b|\bpan (?:no|number|card)\b|\bpassport (?:no|number)\b|\bvoter id\b|\bdriving licen[cs]e\b/i;
const CAPTCHA_RE = /\bcaptcha\b|\bsecurity code\b|\bverification code\b|\bverify you.?re human\b/i;
const OTP_RE = /\botp\b|\bone time (?:password|code)\b|\bmobile verification\b|\bemail verification\b/i;
const PAYMENT_RE = /\bpayment\b|\bapplication fee\b|\bpay now\b|\bchallan\b|\bupi\b|\bcard number\b/i;
const DECLARATION_RE = /\bdeclaration\b|\bi hereby\b|\bundertaking\b|\bself attestation\b/i;
const SIGNATURE_RE = /\bsignature\b|\bthumb impression\b/i;
const CONSENT_RE = /\bconsent\b|\bagree to\b|\bterms and conditions\b|\bprivacy policy\b/i;

export function inferGovFileKind(label: string): string | null {
  if (/\bdeclaration\b|\blive photo\b|\bid proof\b|\bidentity\b|\baadhaa?r\b/i.test(label)) return null;
  const matches = FILE_RULES.filter(([, re]) => re.test(label)).map(([k]) => k);
  return matches.length === 1 ? matches[0] : null;
}

/** Classifies a government form field or upload slot into an explicit HITL checkpoint kind, or null when safe to auto-fill. */
export function classifyGovHitlKind(field: GovPlanFieldInput): GovHitlKind | null {
  const text = `${field.label} ${field.key}`;
  if (CAPTCHA_RE.test(text)) return 'captcha';
  if (OTP_RE.test(text)) return 'otp';
  if (PAYMENT_RE.test(text)) return 'payment';
  if (IDENTITY_RE.test(text)) return 'identity_number';
  if (DECLARATION_RE.test(text)) return 'declaration';
  if (field.fieldType === 'checkbox') return 'consent';
  if (CONSENT_RE.test(text)) return 'consent';
  if (field.fieldType !== 'file' && SIGNATURE_RE.test(text)) return 'signature';
  if (isUserOnly(field.label, field.key)) return 'declaration';
  return null;
}

const HITL_REASONS: Record<GovHitlKind, string> = {
  captcha: 'Complete the human verification check directly on the official portal.',
  otp: 'Enter the one-time code sent to your phone or email.',
  payment: 'Review the fee and complete payment directly on the official portal.',
  identity_number: 'Identity numbers are never saved or sent to AI; enter them yourself.',
  declaration: 'Read and confirm declarations yourself before proceeding.',
  consent: 'Tick consent or choice checkboxes yourself.',
  signature: 'Verify or add your signature yourself.',
  missing_detail: 'No saved detail matches this field yet; fill it here or save it under Government jobs.',
  missing_document: 'No matching document/preset is saved yet; upload it under Government jobs → Documents.',
  ambiguous_field: 'Not confident which saved value matches this field; verify and enter it yourself.',
  final_submit: 'Review every filled value against your certificates, then press Submit yourself.',
};

/** Inspects anonymized form fields against saved detail keys and HITL rules. */
export function inspectGovFields(snapshot: GovPlanSnapshot) {
  const detailSet = new Set(snapshot.availableDetailKeys);
  const fillActions: GovPlanFillAction[] = [];
  const hitlGates: GovPlanHitlGate[] = [];

  for (const field of snapshot.fields) {
    const hitl = classifyGovHitlKind(field);
    if (hitl) {
      hitlGates.push({ key: field.key, label: field.label, kind: hitl, reason: HITL_REASONS[hitl], blocking: true });
      continue;
    }
    const detailKey = detailFor(field.label, field.key);
    if (detailKey && detailSet.has(detailKey)) {
      fillActions.push({ key: field.key, label: field.label, source: 'gov_detail', targetKey: detailKey });
    } else if (detailKey && !detailSet.has(detailKey)) {
      hitlGates.push({ key: field.key, label: field.label, kind: 'missing_detail', reason: HITL_REASONS.missing_detail, blocking: !!field.required });
    } else if (field.required) {
      hitlGates.push({ key: field.key, label: field.label, kind: 'ambiguous_field', reason: HITL_REASONS.ambiguous_field, blocking: true });
    }
  }
  return { fillActions, hitlGates };
}

/** Checks upload slot readiness using document metadata only (never file bytes). */
export function inspectGovDocuments(snapshot: GovPlanSnapshot) {
  const fillActions: GovPlanFillAction[] = [];
  const hitlGates: GovPlanHitlGate[] = [];

  for (const upload of snapshot.uploads) {
    const kind = inferGovFileKind(upload.label);
    if (!kind) {
      hitlGates.push({ key: upload.key, label: upload.label, kind: 'missing_document', reason: HITL_REASONS.missing_document, blocking: !!upload.required });
      continue;
    }
    const matches = snapshot.documents.filter((d) => d.kind === kind);
    const fits = snapshot.siteFamily
      ? matches.find((d) => d.preset?.startsWith(`${snapshot.siteFamily}-`))
      : matches[0];
    if (fits) {
      fillActions.push({ key: upload.key, label: upload.label, source: 'gov_document', targetKey: kind });
    } else {
      hitlGates.push({
        key: upload.key,
        label: upload.label,
        kind: 'missing_document',
        reason: matches.length && snapshot.siteFamily
          ? `A ${kind} file is saved, but not sized for ${snapshot.siteFamily.toUpperCase()}; prepare it under Government jobs → Documents.`
          : HITL_REASONS.missing_document,
        blocking: !!upload.required,
      });
    }
  }
  return { fillActions, hitlGates };
}

/** Safe deterministic ReAct-style plan & HITL trace. Works with zero AI keys and guarantees privacy. */
export function buildDeterministicGovPlan(snapshot: GovPlanSnapshot): GovApplyPlan {
  const fieldRes = inspectGovFields(snapshot);
  const docRes = inspectGovDocuments(snapshot);
  const fillActions = [...fieldRes.fillActions, ...docRes.fillActions];
  const hitlGates: GovPlanHitlGate[] = [
    ...fieldRes.hitlGates,
    ...docRes.hitlGates,
    { key: '__final_submit__', label: 'Final review & Submit', kind: 'final_submit', reason: HITL_REASONS.final_submit, blocking: true },
  ];
  const blockingCount = hitlGates.filter((g) => g.blocking).length;
  const trace: GovPlanTraceStep[] = [
    {
      step: 1,
      thought: `Inspect ${snapshot.fields.length} text/choice fields on ${snapshot.portalHost} without sending personal values to AI.`,
      action: 'inspect_form_fields',
      observation: `${fieldRes.fillActions.length} field(s) match saved detail keys; ${fieldRes.hitlGates.length} require human review or input.`,
      status: fieldRes.hitlGates.some((g) => g.blocking) ? 'needs_human' : 'ready',
    },
    {
      step: 2,
      thought: `Check ${snapshot.uploads.length} upload slot(s) against saved document metadata${snapshot.siteFamily ? ` for ${snapshot.siteFamily.toUpperCase()} size rules` : ''}.`,
      action: 'check_document_readiness',
      observation: `${docRes.fillActions.length} upload(s) ready to attach; ${docRes.hitlGates.length} left for the user.`,
      status: docRes.hitlGates.some((g) => g.blocking) ? 'needs_human' : 'ready',
    },
    {
      step: 3,
      thought: 'Ensure declarations, OTPs, human checks, payments, identity numbers, and final Submit remain under human control (HITL).',
      action: 'emit_step_plan',
      observation: `${fillActions.length} safe fill action(s) planned; ${blockingCount} blocking HITL checkpoint(s) including final Submit.`,
      status: 'needs_human',
    },
  ];
  const summary = fillActions.length
    ? `Ready to fill ${fillActions.length} item(s) on ${snapshot.portalHost}. ${blockingCount} item(s) stay with you (HITL), including final review and Submit.`
    : `No saved items matched ${snapshot.portalHost} automatically. ${blockingCount} item(s) require your input (HITL).`;
  return {
    mode: 'deterministic',
    summary,
    canAutoFill: fillActions.length > 0,
    fillActions,
    hitlGates,
    trace,
  };
}

/**
 * ReAct + HITL agent for government job applications.
 *
 * Strictly preserves the privacy invariant from GovDocumentsService:
 * - Only anonymized field labels, boolean availability flags, and document metadata enter the ReAct context/LLM.
 * - Never handles raw certificate bytes, birth date, category, disability, Aadhaar, or detail values.
 * - Never auto-submits, pays, signs declarations, or bypasses verification gates.
 * - Falls back cleanly to buildDeterministicGovPlan() when no LLM is configured or a run fails.
 */
@Injectable()
export class GovApplyAgent extends BaseAgent {
  protected task: LlmTask = 'page_classify';

  constructor(llm: LlmService) {
    super(llm, 'GovApplyAgent');
  }

  protected getSystemPrompt(): string {
    return [
      'You are QwikApply’s Government Job Application Planner (ReAct + Human-in-the-Loop).',
      'You only ever see ANONYMIZED field labels, boolean key availability, and document metadata — never personal values or file contents.',
      'Your job:',
      '1. Call inspect_form_fields to see which fields match saved detail keys and which are HITL-only or missing.',
      '2. Call check_document_readiness to verify upload slots against document metadata/presets.',
      '3. Optionally call classify_hitl_gate for any ambiguous label.',
      '4. Call emit_step_plan with a clear, plain-language summary and step-by-step Thought/Action/Observation trace.',
      '5. Always leave declarations, consent checkboxes, signatures, OTPs, CAPTCHAs, payments, identity numbers, and final Submit to the human (HITL).',
    ].join('\n');
  }

  protected getTools(ctx: AgentRunContext): AgentTool[] {
    const snapshot = ctx.snapshot as GovPlanSnapshot;
    return [
      {
        declaration: {
          name: 'inspect_form_fields',
          description: 'Inspect anonymized form fields against available detail keys and HITL rules.',
          parameters: { type: 'object', properties: {} },
        },
        execute: async () => inspectGovFields(snapshot),
      },
      {
        declaration: {
          name: 'check_document_readiness',
          description: 'Check upload slots against saved document metadata and portal preset family.',
          parameters: { type: 'object', properties: {} },
        },
        execute: async () => inspectGovDocuments(snapshot),
      },
      {
        declaration: {
          name: 'classify_hitl_gate',
          description: 'Classify a single form field label into a HITL checkpoint kind.',
          parameters: {
            type: 'object',
            properties: {
              key: { type: 'string' },
              label: { type: 'string' },
              fieldType: { type: 'string' },
            },
            required: ['key', 'label'],
          },
        },
        execute: async (args) => {
          const kind = classifyGovHitlKind({
            key: String(args.key ?? ''),
            label: String(args.label ?? ''),
            fieldType: args.fieldType ? String(args.fieldType) : undefined,
          });
          return { kind, reason: kind ? HITL_REASONS[kind] : null };
        },
      },
      {
        declaration: {
          name: 'emit_step_plan',
          description: 'Emit the final plain-language summary and ReAct trace for the user.',
          parameters: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              trace: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    step: { type: 'number' },
                    thought: { type: 'string' },
                    action: { type: 'string' },
                    observation: { type: 'string' },
                    status: { type: 'string', enum: ['ready', 'needs_human', 'blocked'] },
                  },
                  required: ['step', 'thought', 'action', 'observation', 'status'],
                },
              },
            },
            required: ['summary', 'trace'],
          },
        },
        execute: async (args) => {
          const summary = typeof args.summary === 'string' ? args.summary.trim().slice(0, 600) : '';
          const rawTrace = Array.isArray(args.trace) ? args.trace : [];
          const trace: GovPlanTraceStep[] = rawTrace
            .slice(0, 12)
            .map((t: Record<string, unknown>, idx: number) => ({
              step: typeof t?.step === 'number' ? t.step : idx + 1,
              thought: String(t?.thought ?? '').slice(0, 400),
              action: String(t?.action ?? '').slice(0, 80),
              observation: String(t?.observation ?? '').slice(0, 400),
              status: (t?.status === 'ready' || t?.status === 'blocked' ? t.status : 'needs_human') as GovPlanTraceStep['status'],
            }))
            .filter((t) => t.thought || t.observation);
          if (summary && trace.length) ctx.emittedPlan = { summary, trace };
          return { recorded: !!ctx.emittedPlan };
        },
      },
    ];
  }

  /** Produces a dynamic ReAct + HITL plan over anonymized metadata, with safe deterministic fallback. */
  async plan(userId: string, snapshot: GovPlanSnapshot): Promise<GovApplyPlan> {
    const base = buildDeterministicGovPlan(snapshot);
    const ctx: AgentRunContext = { userId, snapshot };
    try {
      const task = `Plan safe autofill and human-in-the-loop checkpoints for ${snapshot.portalHost}${snapshot.jobTitle ? ` (${snapshot.jobTitle})` : ''}. Call inspect_form_fields, check_document_readiness, and emit_step_plan.`;
      const res = await this.run(task, ctx);
      const emitted = ctx.emittedPlan as { summary: string; trace: GovPlanTraceStep[] } | undefined;
      if (res.success && emitted) {
        // Fill actions and HITL gates ALWAYS stay grounded in deterministic safety checks.
        return {
          ...base,
          mode: 'react_llm',
          summary: emitted.summary,
          trace: emitted.trace,
        };
      }
    } catch (err: unknown) {
      this.logger.warn(`GovApplyAgent fell back to deterministic plan: ${(err as Error)?.message ?? err}`);
    }
    return base;
  }
}
