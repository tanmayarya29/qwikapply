import { Injectable } from '@nestjs/common';
import { LlmService } from '../../llm/llm.service';
import { LlmTask } from '../../llm/llm.types';
import { PrismaService } from '../../prisma/prisma.service';
import { isUserOnly } from '../../../common/form-rules/user-only';
import { BaseAgent, AgentTool, AgentRunContext } from '../core/base-agent';

export interface QAResult {
  answer: string;
  confidence: number;   // 0-1
  source: 'resume' | 'qa_bank' | 'ai_generated' | 'needs_human';
  questionCategory: string;
}

/**
 * Q&A Learner Agent
 *
 * Responsibilities:
 * - Search the Q&A bank for existing answers to known questions
 * - Generate answers from resume context (RAG) for new questions
 * - Learn from user corrections and expand the Q&A bank
 * - Flag low-confidence answers for HITL review
 * - Categorize questions for faster future lookups
 */
@Injectable()
export class QALearnerAgent extends BaseAgent {
  protected task: LlmTask = 'qa_agent';

  constructor(
    llm: LlmService,
    private readonly prisma: PrismaService,
  ) {
    super(llm, 'QALearner');
  }

  protected getSystemPrompt(): string {
    return `You are the Q&A Agent for QwikApply, an automated job application system.

Your job is to answer application form questions using:
1. The user's Q&A bank (previously answered questions)
2. The user's resume data (RAG)
3. Intelligent generation for common questions

Question categories:
- PERSONAL: name, email, phone, address, LinkedIn, etc.
- EXPERIENCE: years of experience, current role, past roles, etc.
- AVAILABILITY: start date, relocation, remote preference
- COMPENSATION: salary expectations, equity preferences
- TECHNICAL: specific tech skills, programming languages, frameworks
- BEHAVIORAL: why this company, strengths, weaknesses, etc.
- CUSTOM: anything that doesn't fit above categories

Rules:
- For PERSONAL questions, always use the resume/profile data
- For previously answered questions, reuse the stored answer
- For BEHAVIORAL questions, generate thoughtful answers based on resume context
- Never answer visa, legal, demographic, signature or consent questions: only the user may
- Set confidence < 0.5 for answers that need human review
- NEVER guess at factual information (salary, dates, employers, etc.)

Use tools to search the Q&A bank and resume data.`;
  }

  protected getTools(ctx: AgentRunContext): AgentTool[] {
    return [
      {
        declaration: {
          name: 'search_qa_bank',
          description: 'Search the Q&A bank for similar previously-answered questions. Returns the best matches.',
          parameters: {
            type: 'object',
            properties: {
              question: { type: 'string', description: 'The question to search for' },
            },
            required: ['question'],
          },
        },
        execute: async (args) => this.searchQABank(ctx.userId, args.question),
      },
      {
        declaration: {
          name: 'get_resume_context',
          description: 'Retrieve relevant sections from the user\'s resume to answer a question.',
          parameters: {
            type: 'object',
            properties: {
              questionContext: { type: 'string', description: 'What information is needed from the resume' },
            },
            required: ['questionContext'],
          },
        },
        execute: async (args) => this.getResumeContext(ctx.userId, args.questionContext),
      },
      {
        declaration: {
          name: 'save_qa_entry',
          description: 'Save a new question-answer pair to the Q&A bank for future reuse.',
          parameters: {
            type: 'object',
            properties: {
              question: { type: 'string' },
              answer: { type: 'string' },
              category: { type: 'string' },
              confidence: { type: 'number' },
            },
            required: ['question', 'answer', 'category'],
          },
        },
        execute: async (args) =>
          this.saveQAEntry({
            userId: ctx.userId,
            question: args.question,
            answer: args.answer,
            category: args.category,
            confidence: args.confidence,
          }),
      },
    ];
  }

  // ---- Tool implementations ----

  private async searchQABank(userId: string, question: string) {
    // Fetch all user's Q&A entries
    const entries = (await this.prisma.qAEntry.findMany({
      where: { userId, source: { in: ['user', 'resume'] } },
      orderBy: { usageCount: 'desc' },
      take: 50,
    })).filter((e) => !isUserOnly(e.question));

    if (entries.length === 0) {
      return { matches: [], message: 'No Q&A entries found. This is a new question.' };
    }

    // Semantic similarity matching
    const matchResult = await this.llm.generateJSON<{ matches: Array<{ index: number; similarity: number; reusable: boolean }> }>(
      'qa_match',
      `You are a semantic similarity engine. Given a TARGET question and a list of STORED questions, 
find the most similar ones. Return JSON: { "matches": [{ "index": number, "similarity": 0-1, "reusable": boolean }] }
Only include matches with similarity > 0.6. "reusable" means the stored answer can be directly used.`,
      `TARGET: ${question}\n\nSTORED:\n${entries.map((e, i) => `${i}: ${e.question}`).join('\n')}`,
      {
        type: 'object',
        properties: {
          matches: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                index: { type: 'integer' },
                similarity: { type: 'number' },
                reusable: { type: 'boolean' },
              },
              required: ['index', 'similarity', 'reusable'],
            },
          },
        },
        required: ['matches'],
      },
      { userId },
    );

    const results = matchResult.matches
      .filter(m => m.similarity > 0.6)
      .map(m => ({
        question: entries[m.index]?.question,
        answer: entries[m.index]?.answer,
        category: entries[m.index]?.category,
        similarity: m.similarity,
        reusable: m.reusable,
      }))
      .slice(0, 5);

    return { matches: results };
  }

  private async getResumeContext(userId: string, questionContext: string) {
    const resume = await this.prisma.resume.findFirst({
      where: { userId, type: 'master' },
      orderBy: { createdAt: 'desc' },
    });

    if (!resume) return { error: 'No master resume found.' };

    // Return the raw text — the model can extract the relevant parts
    return {
      rawText: resume.rawText?.substring(0, 6000) || '',
      contentJson: resume.contentJson,
    };
  }

  private async saveQAEntry(args: { userId: string; question: string; answer: string; category: string; confidence?: number }) {
    if (isUserOnly(args.question)) return { action: 'refused', reason: 'Only the user may answer this question; it is never stored.' };
    // Check for existing similar question to update instead of duplicate
    const existing = await this.prisma.qAEntry.findFirst({
      where: { userId: args.userId, question: args.question },
    });

    if (existing) {
      if (existing.source === 'user' || existing.source === 'resume') {
        return { action: 'preserved', id: existing.id, reason: 'Existing user or resume answer is never overwritten by the agent.' };
      }
      const updated = await this.prisma.qAEntry.update({
        where: { id: existing.id },
        data: {
          answer: args.answer,
          usageCount: { increment: 1 },
        },
      });
      return { action: 'updated', id: updated.id };
    }

    const entry = await this.prisma.qAEntry.create({
      data: {
        userId: args.userId,
        question: args.question,
        answer: args.answer,
        category: args.category,
        source: (args.confidence ?? 1) >= 0.7 ? 'ai' : 'pending_review',
        usageCount: 1,
      },
    });

    return { action: 'created', id: entry.id };
  }

  // ---- Public API ----

  /**
   * Answer a question from an application form.
   */
  async answerQuestion(userId: string, question: string, fieldType?: string): Promise<QAResult> {
    if (isUserOnly(question)) return { answer: '', confidence: 0, source: 'needs_human', questionCategory: 'user_only' };
    const result = await this.run(
      `Answer this application form question for the user.

QUESTION: "${question}"
${fieldType ? `FIELD TYPE: ${fieldType}` : ''}

Steps:
1. Search the Q&A bank for similar previously-answered questions
2. If a high-similarity match exists (>0.8), reuse it
3. If no match, check the resume for relevant information
4. Generate an answer based on available context
5. Save the new Q&A entry for future reuse
6. Return the answer with confidence level

Return JSON: { "answer": string, "confidence": 0-1, "source": "resume|qa_bank|ai_generated|needs_human", "questionCategory": string }`,
      { userId, fieldType },
    );

    if (!result.success) {
      return {
        answer: '',
        confidence: 0,
        source: 'needs_human',
        questionCategory: 'unknown',
      };
    }

    return result.output as QAResult;
  }

  /**
   * Batch answer multiple questions at once.
   */
  async answerBatch(userId: string, questions: Array<{ question: string; fieldType?: string }>): Promise<QAResult[]> {
    const results: QAResult[] = [];
    for (const q of questions) {
      const answer = await this.answerQuestion(userId, q.question, q.fieldType);
      results.push(answer);
    }
    return results;
  }

  /**
   * Learn from a user correction — update the Q&A bank.
   */
  async learnCorrection(userId: string, question: string, correctedAnswer: string, category: string) {
    await this.saveQAEntry({
      userId,
      question,
      answer: correctedAnswer,
      category,
      confidence: 1.0, // User-provided = 100% confidence
    });
  }
}
