import { Injectable, Logger } from "@nestjs/common";
import { Locator, Page } from "patchright";
import { LlmService } from "../../llm/llm.service";
import { JsonSchema, LlmError } from "../../llm/llm.types";
import { QALearnerAgent } from "./qa-learner.agent";
import {
  PageAnalyzerAgent,
  FormField,
  PageAnalysis,
} from "./page-analyzer.agent";
import { BrowserService } from "../../browser/browser.service";
import { PrismaService } from "../../prisma/prisma.service";
import { StorageService } from "../../storage/storage.service";
import * as path from "path";
import { isSigningQuestion, oneTimeLookup } from "../../profile/answer-resolver";

/** Max nested fillPage calls (new tab / post-login re-analysis). */
export const MAX_FILL_DEPTH = 3;
export interface PendingQuestion {
  question: string;
  fieldType?: string;
  options?: string[];
  required?: boolean;
  selector?: string;
}

/**
 * True when the page analysis points at the final submit control: an explicit submitButton, or an
 * action target whose text reads like a final submit. Any click classified this way must go through
 * the gated `beforeSubmit` hook (dry-run/approval gate + submitAttemptedAt marker) first.
 */
export function looksLikeFinalSubmit(analysis: {
  submitButton?: string | null;
  actionText?: string | null;
  actionSelector?: string | null;
}): boolean {
  if (analysis.submitButton) return true;
  const hint = `${analysis.actionText ?? ''} ${analysis.actionSelector ?? ''}`;
  return /\b(submit|send application|finish application|complete application)\b|type=["']?submit/i.test(hint);
}

export interface FillPageOptions {
  /** Gated hook: records the attempt (after the dry-run/approval gate) BEFORE any click that may be the final submit. */
  beforeSubmit?: () => Promise<void>;
  /** Recursion depth (internal). */
  depth?: number;
  /** Called for every new tab the filler opens/switches to, so the caller can track and close it. */
  onPage?: (page: Page) => void;
  /** The application's resume (tailored or master) used for file-upload fields. */
  resumeId?: string | null;
  /** This application's one-time answers (signatures); the only source a signature field is ever filled from. */
  oneTimeAnswers?: unknown;
}

export interface FillResult {
  fieldsTotal: number;
  fieldsFilled: number;
  fieldsSkipped: number;
  fieldsFailed: string[];
  needsHuman: string[]; // questions that need user input
  filledData: { question: string; answer: string }[]; // NEW: data that was actually filled
  submitted: boolean;
  /** True when the run cannot continue without the user (unanswered required questions, login, ...). */
  needsInput?: boolean;
  /** Short machine reason when needsInput is set: question_unanswered | login_required | captcha. */
  reason?: string;
  /** The pending question(s) and field info to persist for the user. */
  questions?: PendingQuestion[];
  /** The page the filler ended on (it may have switched to a new tab). */
  activePage?: Page;
}

interface FieldInteractionDecision {
  action:
    | "type_text"
    | "set_date"
    | "select_option"
    | "select_many_options"
    | "check"
    | "uncheck"
    | "upload_file"
    | "skip"
    | "needs_human";
  textValue?: string;
  optionIndex?: number;
  optionIndexes?: number[];
  confidence: number;
  reasoning: string;
}

const FIELD_DECISION_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["type_text", "set_date", "select_option", "select_many_options", "check", "uncheck", "upload_file", "skip", "needs_human"],
    },
    textValue: { type: "string" },
    optionIndex: { type: "integer" },
    optionIndexes: { type: "array", items: { type: "integer" } },
    confidence: { type: "number" },
    reasoning: { type: "string" },
  },
  required: ["action", "confidence", "reasoning"],
};

/**
 * Form Filler Agent
 *
 * Responsibilities:
 * - Map form fields to Q&A bank answers
 * - Fill text, select, checkbox, radio, and file fields
 * - Handle multi-page forms (click Next)
 * - Detect CAPTCHAs / login walls and hand them back (never solved, never logged in)
 * - Skip optional diversity/demographic questions
 * - Maintain human-like typing and interaction patterns
 */
@Injectable()
export class FormFillerAgent {
  private readonly logger = new Logger("Agent:FormFiller");

  constructor(
    private readonly llm: LlmService,
    private readonly qaLearner: QALearnerAgent,
    private readonly pageAnalyzer: PageAnalyzerAgent,
    private readonly browserService: BrowserService,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Resiliently click an element by attempting standard click, or falling back to direct DOM dispatch.
   */
  private async resilientClick(page: Page, selector: string) {
    try {
      await page.click(selector, { timeout: 3000 });
    } catch (err: any) {
      this.logger.warn(
        `Standard click failed on ${selector}: ${err.message}. Retrying with force: true...`,
      );
      try {
        await page.click(selector, { timeout: 3000, force: true });
      } catch (err2: any) {
        this.logger.warn(
          `Force click failed on ${selector}: ${err2.message}. Retrying with direct DOM click...`,
        );
        try {
          // Use locator.evaluate to support Playwright pseudo-classes like :text-is
          await page
            .locator(selector)
            .first()
            .evaluate((el: HTMLElement) => el.click());
        } catch (err3: any) {
          throw new Error(`All click attempts failed: ${err3.message}`);
        }
      }
    }
  }

  /**
   * Fill an entire page of form fields.
   */
  async fillPage(
    page: Page,
    userId: string,
    companyName?: string,
    opts: FillPageOptions = {},
  ): Promise<FillResult> {
    const depth = opts.depth ?? 0;
    const recurse = async (target: Page): Promise<FillResult> => {
      if (depth + 1 > MAX_FILL_DEPTH) {
        this.logger.warn(`fillPage recursion limit (${MAX_FILL_DEPTH}) reached; handing back to the orchestrator`);
        return {
          fieldsTotal: 0,
          fieldsFilled: 0,
          fieldsSkipped: 0,
          fieldsFailed: [],
          needsHuman: [],
          filledData: [],
          submitted: false,
          activePage: target,
        };
      }
      const result = await this.fillPage(target, userId, companyName, { ...opts, depth: depth + 1 });
      return { ...result, activePage: result.activePage ?? target };
    };

    // 1. Analyze the page
    const analysis = await this.pageAnalyzer.analyzePage(page);
    this.logger.log(
      `Analyzed page: ${analysis.pageType} on ${analysis.platform} — ${analysis.fields.length} fields`,
    );
    this.logger.log(
      `AI Scenario Decision: "${analysis.scenario}" -> Recommended Action: "${analysis.recommendedAction}" (${analysis.reasoning})`,
    );

    // SCENARIO-BASED AI DECISION HANDLING
    if (analysis.recommendedAction === "complete") {
      this.logger.log(
        "Confirmation or Success page detected! Marking application as successfully completed.",
      );
      return {
        fieldsTotal: 0,
        fieldsFilled: 0,
        fieldsSkipped: 0,
        fieldsFailed: [],
        needsHuman: [],
        filledData: [],
        submitted: true,
      };
    }

    if (analysis.recommendedAction === "wait") {
      this.logger.log(
        'Action is "wait". Skipping field filling and waiting for next iteration.',
      );
      return {
        fieldsTotal: 0,
        fieldsFilled: 0,
        fieldsSkipped: 0,
        fieldsFailed: [],
        needsHuman: [],
        filledData: [],
        submitted: false,
      };
    }

    if (analysis.recommendedAction === "click_apply") {
      // Watch for a new tab/window opening (set up before click!)
      const newPagePromise = page
        .context()
        .waitForEvent("page", { timeout: 5000 })
        .catch(() => null);
      let clicked = false;
      // The AI-chosen target may itself be the final submit: mark (after the gate) before clicking.
      if (looksLikeFinalSubmit(analysis)) await opts.beforeSubmit?.();

      if (analysis.actionText) {
        this.logger.log(
          `Page is informational. Clicking main apply button by text: ${analysis.actionText}`,
        );
        try {
          await page
            .locator('button, a, [role="button"]')
            .filter({ hasText: analysis.actionText })
            .first()
            .click({ timeout: 5000 });
          clicked = true;
        } catch (e: any) {
          this.logger.warn(
            `Failed to click apply button by text "${analysis.actionText}": ${e.message}. Falling back to selector.`,
          );
        }
      }

      if (!clicked && analysis.actionSelector) {
        this.logger.log(
          `Page is informational. Clicking main apply button by selector: ${analysis.actionSelector}`,
        );
        try {
          await this.resilientClick(page, analysis.actionSelector);
          clicked = true;
        } catch (e: any) {
          this.logger.error(
            `Failed to click apply button by selector: ${e.message}`,
          );
        }
      }

      if (clicked) {
        try {
          // Wait to see if a new page was actually spawned
          const newPage = await newPagePromise;
          let targetPage = page;

          if (newPage) {
            this.logger.log(
              "A new tab/window was opened! Switching agent focus to the new page...",
            );
            await newPage.waitForLoadState("networkidle").catch(() => {});
            opts.onPage?.(newPage);
            targetPage = newPage;
          } else {
            await page.waitForLoadState("networkidle").catch(() => {});
            await this.browserService.humanDelay(2000, 4000);
          }

          // Loop back to analyze the page (either the original one if it navigated, or the newly opened tab)
          return recurse(targetPage);
        } catch (err: any) {
          this.logger.error(`Failed to click apply button: ${err.message}`);
        }
      }
    }

    // The server never logs in or creates accounts. A login/signup wall is handed back so the
    // orchestrator parks the run for the user's own browser session (extension).
    if (
      analysis.loginRequired ||
      analysis.pageType === "login" ||
      analysis.scenario === "login" ||
      analysis.scenario === "signup" ||
      analysis.recommendedAction === "signup_email"
    ) {
      this.logger.warn(
        `Login/signup wall on "${analysis.platform || "unknown"}": parking for the user's own browser`,
      );
      return {
        fieldsTotal: 0,
        fieldsFilled: 0,
        fieldsSkipped: 0,
        fieldsFailed: [],
        needsHuman: ["Login required"],
        filledData: [],
        submitted: false,
        needsInput: true,
        reason: "requires_extension",
        questions: [],
      };
    }

    // Captchas are never solved: hand back immediately.
    if (analysis.captchaDetected) {
      this.logger.warn("CAPTCHA detected; parking for the user");
      return {
        fieldsTotal: analysis.fields.length,
        fieldsFilled: 0,
        fieldsSkipped: 0,
        fieldsFailed: [],
        needsHuman: ["CAPTCHA detected"],
        filledData: [],
        submitted: false,
        needsInput: true,
        reason: "captcha",
        questions: [],
      };
    }

    if (analysis.errors.length > 0) {
      this.logger.warn(`Page errors detected: ${analysis.errors.join(", ")}`);
    }

    // 2. Filter out hidden and already-filled fields
    const fillableFields = analysis.fields.filter((f) =>
      this.shouldFillField(f),
    );

    // 3. Get answers for all questions in batch
    const answers = await this.getAnswersForFields(userId, fillableFields, opts.oneTimeAnswers);
    await this.saveNewQuestionsForReview(userId, fillableFields, answers);
    // Fields without a confident answer are never waited on: they are collected as pending questions
    // and handed back (the orchestrator parks the run with an Inbox item).

    // 4. Fill each field
    let filled = 0;
    let skipped = 0;
    const failed: string[] = [];
    const needsHuman: string[] = [];
    const filledData: { question: string; answer: string }[] = [];
    const pendingQuestions: PendingQuestion[] = [];

    for (let i = 0; i < fillableFields.length; i++) {
      const field = fillableFields[i];
      const answer = answers[i];

      // Handle if we need human input
      if (
        !answer ||
        field.type === "unknown" ||
        answer.source === "needs_human" ||
        answer.confidence < 0.4 ||
        !answer.answer?.trim()
      ) {
        needsHuman.push(field.questionText);
        pendingQuestions.push(this.toPendingQuestion(field));
        skipped++;
        continue;
      }

      try {
        const fillStatus = await this.fillField(page, field, answer.answer, userId, opts.resumeId);
        if (fillStatus === "needs_human") {
          needsHuman.push(field.questionText);
          pendingQuestions.push(this.toPendingQuestion(field));
          skipped++;
          continue;
        }
        await this.browserService.humanDelay(300, 800); // natural pause between fields
        filled++;
        filledData.push({
          question: field.questionText,
          answer: answer.answer,
        });
      } catch (err: any) {
        // No model available right now: abort the fill so the run is rescheduled,
        // rather than asking the user for answers the AI would normally supply.
        if (err instanceof LlmError && err.kind === "rate_limit") throw err;
        this.logger.error(
          `Failed to fill "${field.questionText}": ${err.message}`,
        );
        failed.push(field.questionText);
      }
    }

    this.logger.log(
      `Filled ${filled}/${fillableFields.length} fields, ${needsHuman.length} need human, ${failed.length} failed`,
    );

    // Save unanswered questions to the Q&A bank for review (the Inbox item + notification are created by the orchestrator)
    if (needsHuman.length > 0) {
      for (const question of needsHuman) {
        try {
          // Only create if not already pending
          const existing = await this.prisma.qAEntry.findFirst({
            where: { userId, question, source: "pending_review" },
          });
          if (!existing) {
            await this.prisma.qAEntry.create({
              data: {
                userId,
                question,
                answer: "",
                category: "custom",
                source: "pending_review",
                usageCount: 0,
              },
            });
          }
        } catch (err: any) {
          this.logger.debug(`Failed to save pending question: ${err.message}`);
        }
      }
    }

    // Unanswered REQUIRED fields mean the run cannot continue: tell the orchestrator to park.
    const blocking = pendingQuestions.filter((q) => q.required !== false);
    return {
      fieldsTotal: fillableFields.length,
      fieldsFilled: filled,
      fieldsSkipped: skipped,
      fieldsFailed: failed,
      needsHuman,
      filledData,
      submitted: false,
      ...(blocking.length > 0
        ? { needsInput: true, reason: "question_unanswered", questions: blocking }
        : {}),
    };
  }

  private toPendingQuestion(field: FormField): PendingQuestion {
    return {
      question: field.questionText,
      fieldType: field.type,
      options: field.options,
      required: field.required,
      selector: field.selector,
    };
  }

  /**
   * Resolves the resume file to upload: the application's resume if it is a real document
   * (PDF/DOCX), otherwise the newest master with an original file. Downloads it from storage
   * to a temp file; the caller must call cleanup().
   */
  private async resolveResumeFile(
    userId: string,
    resumeId?: string | null,
  ): Promise<{ path: string; cleanup: () => Promise<void> } | null> {
    const isDocument = (key?: string | null) =>
      !!key && !/^https?:/i.test(key) && /\.(pdf|docx?)$/i.test(key);

    const candidates: Array<{ fileUrl: string | null; name: string }> = [];
    if (resumeId) {
      const r = await this.prisma.resume.findFirst({
        where: { id: resumeId, userId },
        select: { fileUrl: true, renderedFileKey: true, type: true, name: true },
      });
      // A tailored version's rendered PDF wins over the original upload
      if (r?.type === 'tailored' && r.renderedFileKey) candidates.push({ fileUrl: r.renderedFileKey, name: `${r.name}.pdf` });
      else if (r) candidates.push(r);
    }
    const master = await this.prisma.resume.findFirst({
      where: { userId, type: "master", fileUrl: { not: null } },
      orderBy: { createdAt: "desc" },
      select: { fileUrl: true, name: true },
    });
    if (master) candidates.push(master);

    for (const c of candidates) {
      if (!isDocument(c.fileUrl)) continue;
      const keyExt = path.extname(c.fileUrl!).toLowerCase();
      const fileName = path.extname(c.name).toLowerCase() === keyExt ? c.name : path.basename(c.fileUrl!);
      try {
        return await this.storage.downloadToTempFile(c.fileUrl!, fileName);
      } catch (err: any) {
        this.logger.warn(`Could not download resume ${c.fileUrl}: ${err.message}`);
      }
    }
    return null;
  }

  /**
   * Get answers for a list of form fields via the Q&A agent.
   */
  private async getAnswersForFields(userId: string, fields: FormField[], oneTimeAnswers?: unknown) {
    const asked = fields.filter((f) => !isSigningQuestion(f.questionText) && !oneTimeLookup(oneTimeAnswers, f.selector, f.questionText));
    const questions = asked.map((f) => ({
      question: f.questionText,
      fieldType: f.type,
    }));
    const batch = await this.qaLearner.answerBatch(userId, questions);
    const byField = new Map(asked.map((f, i) => [f, batch[i]] as const));
    // Signatures never come from the Q&A bank or the model: only the user's one-time answer for this application.
    return fields.map((f) => {
      const once = oneTimeLookup(oneTimeAnswers, f.selector, f.questionText);
      if (once) return { answer: once, confidence: 1, source: "qa_bank" as const, questionCategory: "signature" };
      return (
        byField.get(f) ?? { answer: "", confidence: 0, source: "needs_human" as const, questionCategory: "signature" }
      );
    });
  }

  private async saveNewQuestionsForReview(
    userId: string,
    fields: FormField[],
    answers: Array<{ answer: string } | undefined>,
  ) {
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];
      const question = (field.questionText || "").trim();
      if (!question) continue;

      const existing = await this.prisma.qAEntry.findFirst({
        where: { userId, question },
      });
      if (existing) continue;

      const suggestedAnswer = answers[i]?.answer?.trim() || "";
      await this.prisma.qAEntry.create({
        data: {
          userId,
          question,
          answer: suggestedAnswer,
          category: "custom",
          source: "pending_review",
          usageCount: 0,
        },
      });
    }
  }

  private shouldFillField(field: FormField): boolean {
    if (field.type === "hidden") return false;

    // Radio/checkbox often carry static "value" attributes even when not selected.
    if (field.type === "radio" || field.type === "checkbox") {
      return !field.checked;
    }

    const hasValue =
      typeof field.currentValue === "string" &&
      field.currentValue.trim().length > 0;
    return !hasValue;
  }

  /**
   * Fill a single form field with the appropriate interaction.
   */
  private async fillField(
    page: Page,
    field: FormField,
    value: string,
    userId: string,
    resumeId?: string | null,
  ): Promise<"filled" | "needs_human"> {
    const decision = await this.decideFieldInteraction(field, value, userId);

    if (decision.action === "needs_human" || decision.action === "skip") {
      return "needs_human";
    }

    switch (decision.action) {
      case "type_text": {
        const textValue = decision.textValue ?? value;
        if (
          field.type === "date" ||
          field.type === "number" ||
          field.type === "password"
        ) {
          await page.fill(field.selector, textValue);
        } else if (field.type === "rich_text") {
          await page.locator(field.selector).first().fill(textValue);
        } else if (
          field.type === "custom_select" ||
          field.type === "autocomplete"
        ) {
          await this.resilientClick(page, field.selector);
          await page.keyboard.type(textValue, { delay: 50 });
          await page.keyboard.press("Enter");
        } else {
          await this.browserService.humanType(page, field.selector, textValue);
        }
        return "filled";
      }
      case "set_date": {
        await page.fill(field.selector, decision.textValue ?? value);
        return "filled";
      }
      case "select_option": {
        if (
          typeof decision.optionIndex !== "number" ||
          decision.optionIndex < 0
        ) {
          return "needs_human";
        }
        if (field.type === "select") {
          await page.selectOption(field.selector, {
            index: decision.optionIndex,
          });
          return "filled";
        }
        if (field.type === "radio") {
          const radioSelector = `${field.selector} >> nth=${decision.optionIndex}`;
          await this.resilientClick(page, radioSelector);
          return "filled";
        }
        return "needs_human";
      }
      case "select_many_options": {
        if (
          field.type !== "checkbox" ||
          !Array.isArray(decision.optionIndexes) ||
          decision.optionIndexes.length === 0
        ) {
          return "needs_human";
        }
        const selected = new Set(decision.optionIndexes);
        for (let i = 0; i < field.options.length; i++) {
          const selector = `${field.selector} >> nth=${i}`;
          if (selected.has(i)) await page.check(selector);
          else await page.uncheck(selector);
        }
        return "filled";
      }
      case "check": {
        await page.check(field.selector);
        return "filled";
      }
      case "uncheck": {
        await page.uncheck(field.selector);
        return "filled";
      }
      case "upload_file": {
        const file = await this.resolveResumeFile(userId, resumeId);
        if (!file) return "needs_human";
        try {
          return await this.uploadResume(page, field.selector, file.path);
        } finally {
          await file.cleanup();
        }
      }
      default:
        return "needs_human";
    }
  }

  /**
   * Uploads a file through the target. A real input[type=file] gets setInputFiles; anything else (a styled
   * Browse button / label) is clicked and the context's file-chooser guard supplies the file. Either way the
   * backing input must end up with files, otherwise the field is reported as unfilled.
   */
  private async uploadResume(
    page: Page,
    selector: string,
    filePath: string,
  ): Promise<"filled" | "needs_human"> {
    const target = page.locator(selector).first();
    const isFileInput = await target
      .evaluate((el: Element) => el instanceof HTMLInputElement && el.type === "file")
      .catch(() => false);

    if (isFileInput) {
      await target.setInputFiles(filePath);
    } else {
      const context = page.context();
      this.browserService.armFileChooser(context);
      this.browserService.setChooserResume(context, filePath);
      try {
        await this.resilientClick(page, selector);
        const deadline = Date.now() + 4000;
        while (Date.now() < deadline) {
          if (await this.hasUploadedFile(target)) break;
          await page.waitForTimeout(150);
        }
      } finally {
        this.browserService.setChooserResume(context, null);
      }
    }
    return (await this.hasUploadedFile(target)) ? "filled" : "needs_human";
  }

  /** True when the input behind the target (itself, its label's control, or a nested/nearby one) has files. */
  private async hasUploadedFile(target: Locator): Promise<boolean> {
    return target
      .evaluate((el: any) => {
        const q = (window as any).__qaDeep;
        const find = (root: ParentNode, sel: string): Element[] =>
          q ? q.all(root, sel) : Array.from(root.querySelectorAll(sel));
        const candidates: any[] = [];
        if (el instanceof HTMLInputElement) candidates.push(el);
        if (el.control) candidates.push(el.control);
        candidates.push(...find(el, 'input[type="file"]'));
        const wrap = el.closest("label, form, [class*=upload i], [class*=resume i], div");
        if (wrap) candidates.push(...find(wrap, 'input[type="file"]'));
        // A bare button wired to a detached/hidden input elsewhere: fall back to any file input on the page.
        if (!candidates.length) candidates.push(...find(document, 'input[type="file"]'));
        return candidates.some((c) => c.type === "file" && c.files && c.files.length > 0);
      }, undefined, {}, false) // main world, where window.__qaDeep lives
      .catch(() => false);
  }

  private async decideFieldInteraction(
    field: FormField,
    value: string,
    userId?: string,
  ): Promise<FieldInteractionDecision> {
    const decision = await this.llm.generateJSON<FieldInteractionDecision>(
      "field_decision",
      `You are deciding how to interact with a live application form field in real time.
Return strict JSON:
{
  "action": "type_text|set_date|select_option|select_many_options|check|uncheck|upload_file|skip|needs_human",
  "textValue": "string or omitted",
  "optionIndex": number or omitted,
  "optionIndexes": number[] or omitted,
  "confidence": 0-1,
  "reasoning": "short rationale"
}

Decision rules:
- Choose the single best action based on field metadata and answer.
- If answer is ambiguous or unsafe, return "needs_human".
- For select or radio with known options, prefer "select_option" with optionIndex.
- For checkbox groups with options, use "select_many_options" with optionIndexes.
- For file upload fields, use "upload_file" if the value implies resume/CV upload.
- For simple checkbox consent booleans, use "check" or "uncheck".
- For text-like fields, use "type_text". For date fields, use "set_date".`,
      `FIELD:
${JSON.stringify({
  type: field.type,
  label: field.label,
  questionText: field.questionText,
  required: field.required,
  selector: field.selector,
  options: field.options,
})}

ANSWER:
${value}`,
      FIELD_DECISION_SCHEMA,
      { userId },
    );

    if (!decision?.action) {
      return {
        action: "needs_human",
        confidence: 0,
        reasoning: "No action returned by model",
      };
    }

    return decision;
  }

  /**
   * Click the submit or next button on the form.
   */
  async clickSubmit(
    page: Page,
    analysis: PageAnalysis,
    hooks: { beforeSubmit?: () => Promise<void> } = {},
  ): Promise<"submitted" | "next_page" | "no_button"> {
    if (analysis.submitButton) {
      await this.browserService.humanDelay(500, 1500);
      // Record the attempt atomically before the irreversible click.
      await hooks.beforeSubmit?.();
      await this.resilientClick(page, analysis.submitButton);
      return "submitted";
    }

    if (analysis.nextButton) {
      await this.browserService.humanDelay(500, 1200);
      await this.resilientClick(page, analysis.nextButton);
      return "next_page";
    }

    return "no_button";
  }
}
