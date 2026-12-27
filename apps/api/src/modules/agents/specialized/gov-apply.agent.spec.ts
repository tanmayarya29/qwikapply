import { describe, expect, it, vi } from 'vitest';
import type { LlmService } from '../../llm/llm.service';
import { GovApplyPlanService } from '../../gov-jobs/gov-apply-plan.service';
import { GovApplyAgent, buildDeterministicGovPlan, classifyGovHitlKind, type GovPlanSnapshot } from './gov-apply.agent';

const snapshot = (o: Partial<GovPlanSnapshot> = {}): GovPlanSnapshot => ({
  portalHost: 'portal.gov.example',
  siteFamily: 'portala',
  jobTitle: 'Public Recruitment Form',
  fields: [
    { key: 'full_name', label: 'Full Name', fieldType: 'text', required: true },
    { key: 'father_name', label: "Father's Name", fieldType: 'text', required: true },
    { key: 'mother_name', label: "Mother's Name", fieldType: 'text', required: true },
    { key: 'aadhaar', label: 'Aadhaar Number', fieldType: 'text', required: true },
    { key: 'decl', label: 'I hereby declare all details are true', fieldType: 'checkbox', required: true },
    { key: 'otp', label: 'Enter OTP', fieldType: 'text', required: true },
    { key: 'captcha', label: 'Security Code / CAPTCHA', fieldType: 'text', required: true },
    { key: 'fee', label: 'Application Fee Payment', fieldType: 'text', required: true },
  ],
  uploads: [
    { key: 'photo', label: 'Upload Photograph', required: true },
    { key: 'sig', label: 'Upload Signature', required: true },
    { key: 'caste', label: 'Upload Category Certificate', required: false },
  ],
  availableDetailKeys: ['fullName', 'fatherName'],
  personalAllowed: true,
  documents: [
    { kind: 'photo', preset: 'portala-photo', mimeType: 'image/jpeg' },
    { kind: 'signature', preset: 'portalb-signature', mimeType: 'image/jpeg' },
  ],
  ...o,
});

describe('classifyGovHitlKind', () => {
  it('routes sensitive, verification, payment, declaration, and identity fields to HITL', () => {
    expect(classifyGovHitlKind({ key: 'c', label: 'Enter CAPTCHA' })).toBe('captcha');
    expect(classifyGovHitlKind({ key: 'o', label: 'Mobile OTP' })).toBe('otp');
    expect(classifyGovHitlKind({ key: 'p', label: 'Application Fee Payment' })).toBe('payment');
    expect(classifyGovHitlKind({ key: 'a', label: 'Aadhaar No' })).toBe('identity_number');
    expect(classifyGovHitlKind({ key: 'd', label: 'I hereby declare', fieldType: 'checkbox' })).toBe('declaration');
    expect(classifyGovHitlKind({ key: 'x', label: 'Send alerts', fieldType: 'checkbox' })).toBe('consent');
    expect(classifyGovHitlKind({ key: 'f', label: 'Full Name', fieldType: 'text' })).toBeNull();
  });
});

describe('buildDeterministicGovPlan', () => {
  it('plans safe detail and matching-preset upload fills, marks wrong-preset/missing/HITL gates, and ends with final_submit', () => {
    const plan = buildDeterministicGovPlan(snapshot());
    expect(plan.mode).toBe('deterministic');
    expect(plan.canAutoFill).toBe(true);
    expect(plan.fillActions).toEqual([
      { key: 'full_name', label: 'Full Name', source: 'gov_detail', targetKey: 'fullName' },
      { key: 'father_name', label: "Father's Name", source: 'gov_detail', targetKey: 'fatherName' },
      { key: 'photo', label: 'Upload Photograph', source: 'gov_document', targetKey: 'photo' },
    ]);
    const gates = new Map(plan.hitlGates.map((g) => [g.key, g]));
    expect(gates.get('mother_name')?.kind).toBe('missing_detail');
    expect(gates.get('aadhaar')?.kind).toBe('identity_number');
    expect(gates.get('decl')?.kind).toBe('declaration');
    expect(gates.get('otp')?.kind).toBe('otp');
    expect(gates.get('captcha')?.kind).toBe('captcha');
    expect(gates.get('fee')?.kind).toBe('payment');
    expect(gates.get('sig')).toMatchObject({ kind: 'missing_document', reason: expect.stringContaining('PORTALA') });
    expect(gates.get('__final_submit__')?.kind).toBe('final_submit');
    expect(plan.trace).toHaveLength(3);
  });
});

describe('GovApplyAgent (ReAct + privacy)', () => {
  it('executes ReAct tool calls and returns emitted trace while keeping safety gates grounded', async () => {
    const seenPrompts: string[] = [];
    const responses = [
      {
        text: '',
        toolCalls: [
          { id: 'c1', name: 'inspect_form_fields', args: {} },
          { id: 'c2', name: 'check_document_readiness', args: {} },
        ],
        stopReason: 'tool_use',
        usage: { inputTokens: 10, outputTokens: 10 },
        provider: 'mock',
        model: 'm1',
        assistantMessage: { role: 'assistant', parts: [] },
      },
      {
        text: '',
        toolCalls: [
          {
            id: 'c3',
            name: 'emit_step_plan',
            args: {
              summary: 'Fill 2 saved fields and 1 matching photo; leave verification, payment, signature preset, and Submit to you.',
              trace: [
                { step: 1, thought: 'Check fields', action: 'inspect_form_fields', observation: '2 ready, 6 HITL', status: 'needs_human' },
                { step: 2, thought: 'Check docs', action: 'check_document_readiness', observation: '1 matching photo ready', status: 'needs_human' },
              ],
            },
          },
        ],
        stopReason: 'tool_use',
        usage: { inputTokens: 10, outputTokens: 10 },
        provider: 'mock',
        model: 'm1',
        assistantMessage: { role: 'assistant', parts: [] },
      },
      {
        text: 'Done',
        toolCalls: [],
        stopReason: 'end',
        usage: { inputTokens: 5, outputTokens: 5 },
        provider: 'mock',
        model: 'm1',
        assistantMessage: { role: 'assistant', parts: [] },
      },
    ];
    let i = 0;
    const llm = {
      generate: vi.fn(async (req: any) => {
        seenPrompts.push(JSON.stringify(req.messages));
        return responses[i++];
      }),
    } as unknown as LlmService;

    const agent = new GovApplyAgent(llm);
    const plan = await agent.plan('u1', snapshot());
    expect(plan.mode).toBe('react_llm');
    expect(plan.summary).toContain('Fill 2 saved fields');
    expect(plan.trace).toHaveLength(2);
    expect(plan.hitlGates.some((g) => g.kind === 'final_submit')).toBe(true);
    expect(seenPrompts.join('\n')).not.toContain('SUPER_SECRET');
  });

  it('falls back cleanly to deterministic plan when LLM fails', async () => {
    const llm = { generate: vi.fn(async () => { throw new Error('LLM offline'); }) } as unknown as LlmService;
    const plan = await new GovApplyAgent(llm).plan('u1', snapshot());
    expect(plan.mode).toBe('deterministic');
    expect(plan.canAutoFill).toBe(true);
    expect(plan.trace.length).toBeGreaterThanOrEqual(3);
  });

  it('never leaks raw gov detail values or personal values from GovApplyPlanService into the agent', async () => {
    const captured: GovPlanSnapshot[] = [];
    const docs: any = {
      details: vi.fn(async () => ({ fullName: 'SECRET_REAL_NAME', fatherName: 'SECRET_FATHER_NAME' })),
      list: vi.fn(async () => [{ kind: 'photo', preset: 'portala-photo', mimeType: 'image/jpeg', name: 'my-secret.jpg' }]),
      personalSettings: vi.fn(async () => ({ allowed: true, birthDate: '1999-01-01', category: 'OBC', benchmarkDisability: false })),
    };
    const agent: any = {
      plan: vi.fn(async (_u: string, snap: GovPlanSnapshot) => {
        captured.push(snap);
        return buildDeterministicGovPlan(snap);
      }),
    };
    const svc = new GovApplyPlanService(docs, agent);
    await svc.plan('u1', {
      url: 'https://recruitment.gov.in/form',
      fields: [{ key: 'full_name', label: 'Full Name', required: true }],
      uploads: [{ key: 'photo', label: 'Upload Photograph', required: true }],
    });
    const serialized = JSON.stringify(captured[0]);
    expect(serialized).not.toContain('SECRET_REAL_NAME');
    expect(serialized).not.toContain('SECRET_FATHER_NAME');
    expect(serialized).not.toContain('1999-01-01');
    expect(serialized).not.toContain('OBC');
    expect(serialized).not.toContain('my-secret.jpg');
    expect(captured[0].availableDetailKeys).toEqual(['fullName', 'fatherName']);
  });
});
