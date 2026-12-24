import { Injectable, Logger } from "@nestjs/common";
import { Locator, Page } from "patchright";
import { LlmService } from "../../llm/llm.service";
import { LlmError } from "../../llm/llm.types";
import {
  PageAnalyzerAgent,
  FormField,
  PageAnalysis,
} from "./page-analyzer.agent";
import { BrowserService } from "../../browser/browser.service";
import { PrismaService } from "../../prisma/prisma.service";
import { StorageService } from "../../storage/storage.service";
import * as path from "path";
import type { ApplyField } from "../../ats/ats.types";
import {
  acceptLlmAnswers,
  buildFieldDecisionPrompt,
  FIELD_DECISION_SCHEMA,
  FIELD_DECISION_SYSTEM,
  formatQa,
  LlmAnswer,
  resolveFields,
} from "../../automation/field-values";
import type { ResolverProfile, ResolverQAEntry } from "../../profile/answer-resolver";
import { pickApplyTarget } from "../../../common/form-rules/click-target";
import { matchOption } from "../../../common/form-rules/option-match";
import { isUserOnly } from "../../../common/form-rules/user-only";
import { cleanQuestionText, notAQuestion, stripOptionDump } from "../../../common/form-rules/question-text";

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
  jobTitle?: string;
  jobDescription?: string | null;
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

/** What goes into one field: text, the exact labels to choose, "true" to tick a box, or the resume. */
type FieldAnswer = string | string[] | { file: true };

const FIELD_TYPES: Partial<Record<FormField["type"], ApplyField["fieldType"]>> = {
  text: "text", email: "email", tel: "tel", url: "url", number: "number", date: "date", textarea: "textarea",
  rich_text: "textarea", select: "select", radio: "radio", file: "file",
};

/** The page field as the shared answer rules see it; null for a control we cannot fill. */
export function toApplyField(f: FormField): ApplyField | null {
  const options = f.options.map((o) => o?.trim()).filter(Boolean);
  let fieldType = FIELD_TYPES[f.type];
  if (f.type === "checkbox") fieldType = options.length > 1 ? "multiselect" : "checkbox";
  if (f.type === "custom_select" || f.type === "autocomplete") fieldType = options.length ? "select" : "text";
  if (!fieldType) return null;
  return {
    key: f.selector,
    label: cleanQuestionText(stripOptionDump(f.questionText, options)),
    fieldType,
    required: f.required,
    ...(options.length ? { options: options.map((o) => ({ label: o, value: o })) } : {}),
  };
}

/**
 * Form Filler Agent
 *
 * Responsibilities:
 * - Answer fields from the profile and the user's saved answers, then one grounded model call for the rest
 * - Fill text, select, checkbox, radio, and file fields
 * - Handle multi-page forms (click Next)
 * - Detect CAPTCHAs / login walls and hand them back (never solved, never logged in)
 * - Leave visa, legal, demographic, signature and terms questions to the user
 * - Maintain human-like typing and interaction patterns
 */
@Injectable()
export class FormFillerAgent {
  private readonly logger = new Logger("Agent:FormFiller");

  constructor(
    private readonly llm: LlmService,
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
      // A button that plainly starts an application wins over the model's choice, unless there is already a form here.
      const opener = analysis.fields.length === 0 ? pickApplyTarget(analysis.buttons ?? []) : null;
      // The AI-chosen target may itself be the final submit: mark (after the gate) before clicking.
      if (!opener && looksLikeFinalSubmit(analysis)) await opts.beforeSubmit?.();
      if (opener) {
        this.logger.log(`Clicking the apply button "${opener.text}"`);
        clicked = await this.resilientClick(page, opener.selector).then(() => true, () => false);
      }

      if (!clicked && analysis.actionText) {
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

    // 3. Decide every answer before touching the form
    const { answers, userOnly } = await this.decideAnswers(userId, fillableFields, companyName, opts);
    if (userOnly.length > 0) {
      return {
        fieldsTotal: fillableFields.length,
        fieldsFilled: 0,
        fieldsSkipped: 0,
        fieldsFailed: [],
        needsHuman: [],
        filledData: [],
        submitted: false,
        needsInput: true,
        reason: "user_only",
        questions: userOnly.map((f) => this.toPendingQuestion(f)),
      };
    }
    // Fields without an answer are never waited on: required ones are handed back as pending questions
    // (the orchestrator parks the run with an Inbox item), optional ones stay empty.

    // 4. Fill each field
    let filled = 0;
    let skipped = 0;
    const failed: string[] = [];
    const needsHuman: string[] = [];
    const filledData: { question: string; answer: string }[] = [];
    const pendingQuestions: PendingQuestion[] = [];

    for (const field of fillableFields) {
      const answer = answers.get(field);
      if (answer === undefined) {
        skipped++;
        if (field.required) {
          needsHuman.push(field.questionText);
          pendingQuestions.push(this.toPendingQuestion(field));
        }
        continue;
      }

      try {
        const fillStatus = await this.fillField(page, field, answer, userId, opts.resumeId);
        if (fillStatus === "needs_human") {
          skipped++;
          if (field.required) {
            needsHuman.push(field.questionText);
            pendingQuestions.push(this.toPendingQuestion(field));
          }
          continue;
        }
        await this.browserService.humanDelay(300, 800); // natural pause between fields
        filled++;
        filledData.push({
          question: field.questionText,
          answer: typeof answer === "string" ? answer : Array.isArray(answer) ? answer.join(", ") : "Your resume",
        });
      } catch (err: any) {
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
   * Profile and saved answers first, then one grounded model call for the required questions left. Nothing is made up:
   * what has no evidence goes to the user, and so does everything only the user may answer.
   */
  private async decideAnswers(
    userId: string,
    fields: FormField[],
    companyName: string | undefined,
    opts: FillPageOptions,
  ): Promise<{ answers: Map<FormField, FieldAnswer>; userOnly: FormField[] }> {
    const byKey = new Map<string, FormField>();
    const known: ApplyField[] = [];
    const userOnly: FormField[] = [];
    for (const f of fields) {
      if (isUserOnly(f.questionText, f.name)) {
        if (f.required) userOnly.push(f);
        continue;
      }
      const a = toApplyField(f);
      if (!a) continue;
      byKey.set(a.key, f);
      known.push(a);
    }
    if (userOnly.length > 0) return { answers: new Map(), userOnly };
    const [profile, qa, resume] = await Promise.all([
      this.prisma.applicationProfile.findUnique({ where: { userId } }),
      this.prisma.qAEntry.findMany({
        where: { userId, answer: { not: "" }, source: { in: ["user", "resume"] } },
        select: { question: true, answer: true },
      }) as Promise<ResolverQAEntry[]>,
      this.prisma.resume.findFirst({
        where: { userId, type: "master" },
        orderBy: { updatedAt: "desc" },
        select: { rawText: true, contentJson: true },
      }),
    ]);
    const content = resume?.contentJson as { experience?: { company?: unknown }[] } | null | undefined;
    const resumeText = resume ? `${resume.rawText ?? ""}\n${JSON.stringify(content ?? {})}` : "";
    const resolved = resolveFields(known, (profile ?? {}) as ResolverProfile, qa, "resume", {
      companyName: companyName ?? null,
      resumeText,
      resumeCompanies: (content?.experience ?? []).map((e) => e?.company).filter((c): c is string => typeof c === "string"),
    });

    const values = [...resolved.values];
    if (resolved.needsLlm.length > 0) {
      values.push(...(await this.askModel(userId, resolved.needsLlm, resumeText, profile, qa, companyName, opts)));
    }
    const answers = new Map<FormField, FieldAnswer>();
    for (const v of values) {
      const field = byKey.get(v.key);
      if (!field) continue;
      if (typeof v.value === "string") answers.set(field, v.value);
      else if (Array.isArray(v.value)) answers.set(field, v.value);
      else answers.set(field, { file: true });
    }
    return { answers, userOnly };
  }

  private async askModel(
    userId: string,
    fields: ApplyField[],
    resumeText: string,
    profile: unknown,
    qa: ResolverQAEntry[],
    company: string | undefined,
    opts: FillPageOptions,
  ) {
    const profileJson = JSON.parse(JSON.stringify(profile ?? {}));
    try {
      const res = await this.llm.generateJSON<{ answers: LlmAnswer[] }>(
        "field_decision",
        FIELD_DECISION_SYSTEM,
        buildFieldDecisionPrompt({
          jobTitle: opts.jobTitle ?? "this role",
          company: company ?? "this company",
          jobDescription: opts.jobDescription ?? "",
          resumeText,
          profile: profileJson,
          fields,
          qa,
        }),
        FIELD_DECISION_SCHEMA,
        { userId },
      );
      return acceptLlmAnswers(fields, res?.answers, `${resumeText}\n${JSON.stringify(profileJson)}\n${formatQa(qa)}`).accepted;
    } catch (err: any) {
      // A busy model: abort so the run is rescheduled, rather than asking the user what the AI would normally supply.
      if (err instanceof LlmError && err.kind === "rate_limit") throw err;
      this.logger.warn(`No model answers (${err?.message ?? err}); asking the user instead`);
      return [];
    }
  }

  private shouldFillField(field: FormField): boolean {
    if (field.type === "hidden" || field.type === "password") return false;
    // Bot traps, human checks, one-time codes and page controls are never ours to fill.
    if (notAQuestion(field.questionText, field.name)) return false;

    // Radio/checkbox often carry static "value" attributes even when not selected.
    if (field.type === "radio" || field.type === "checkbox") {
      return !field.checked;
    }

    const hasValue =
      typeof field.currentValue === "string" &&
      field.currentValue.trim().length > 0;
    return !hasValue;
  }

  /** Puts one decided answer into its control. "needs_human" when the control does not take it exactly. */
  private async fillField(
    page: Page,
    field: FormField,
    answer: FieldAnswer,
    userId: string,
    resumeId?: string | null,
  ): Promise<"filled" | "needs_human"> {
    if (field.type === "file") {
      const file = await this.resolveResumeFile(userId, resumeId);
      if (!file) return "needs_human";
      try {
        return await this.uploadResume(page, field.selector, file.path);
      } finally {
        await file.cleanup();
      }
    }
    if (typeof answer === "object" && !Array.isArray(answer)) return "needs_human";
    const labels = Array.isArray(answer) ? answer : [answer];
    const indexes = labels.map((l) => field.options.findIndex((o) => o?.trim() === l));

    switch (field.type) {
      case "select":
        if (indexes.length !== 1 || indexes[0] < 0) return "needs_human";
        await page.selectOption(field.selector, { index: indexes[0] });
        return "filled";
      case "radio": {
        if (indexes.length !== 1 || indexes[0] < 0) return "needs_human";
        // A native group's selector matches every radio; an ARIA group's matches the box around them.
        const inputs = page.locator(field.selector);
        const choices = (await inputs.count()) > 1 ? inputs : inputs.locator('[role="radio"], [role="option"], label');
        if ((await choices.count()) !== field.options.length) return "needs_human";
        await choices.nth(indexes[0]).click({ timeout: 3000 }).catch(() => choices.nth(indexes[0]).click({ timeout: 3000, force: true }));
        return "filled";
      }
      case "checkbox": {
        if (field.options.length > 1) {
          if (indexes.some((i) => i < 0)) return "needs_human";
          for (const i of indexes) await page.locator(field.selector).nth(i).check();
          return "filled";
        }
        if (answer === "true") await page.check(field.selector);
        else if (answer === "false") await page.uncheck(field.selector);
        else return "needs_human";
        return "filled";
      }
      case "custom_select":
      case "autocomplete":
        return this.pickFromList(page, field.selector, labels[0]);
      case "date":
        if (!/^\d{4}-\d{2}-\d{2}$/.test(labels[0])) return "needs_human";
        await page.fill(field.selector, labels[0]);
        return "filled";
      case "number":
      case "rich_text":
        await page.locator(field.selector).first().fill(labels[0]);
        return "filled";
      case "text":
      case "textarea":
      case "email":
      case "tel":
      case "url":
        await this.browserService.humanType(page, field.selector, labels[0]);
        return "filled";
      default:
        return "needs_human";
    }
  }

  /** Opens a custom dropdown and clicks the one option that fits. Never confirms with Enter, which takes whatever is first. */
  private async pickFromList(page: Page, selector: string, answer: string): Promise<"filled" | "needs_human"> {
    const options = page.locator('[role="option"]:visible');
    const readOptions = async () => (await options.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
    await this.resilientClick(page, selector);
    await page.waitForTimeout(300);
    let shown = await readOptions();
    let hit = matchOption(answer, shown);
    if (!hit) {
      // Long lists load as you type.
      await page.keyboard.type(answer.split(",")[0].trim(), { delay: 30 });
      for (let waited = 0; waited < 3000 && !hit; waited += 300) {
        await page.waitForTimeout(300);
        shown = await readOptions();
        hit = matchOption(answer, shown);
      }
    }
    if (!hit) {
      await page.keyboard.press("Escape");
      return "needs_human";
    }
    await options.nth(shown.indexOf(hit)).click({ timeout: 3000 });
    return "filled";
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
