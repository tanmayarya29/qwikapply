import { cleanQuestionText, stripOptionDump } from '../../../common/form-rules/question-text';
import { Injectable } from "@nestjs/common";
import { LlmService } from "../../llm/llm.service";
import { JsonSchema, LlmTask } from "../../llm/llm.types";
import { BaseAgent, AgentTool } from "../core/base-agent";
import { Page } from "patchright";

export interface FormField {
  selector: string;
  type:
    | "text"
    | "email"
    | "tel"
    | "number"
    | "textarea"
    | "select"
    | "radio"
    | "checkbox"
    | "file"
    | "password"
    | "date"
    | "url"
    | "custom_select"
    | "autocomplete"
    | "rich_text"
    | "hidden"
    | "unknown";
  label: string;
  name: string;
  required: boolean;
  placeholder: string;
  options: string[]; // for select/radio
  currentValue: string;
  checked: boolean;
  questionText: string; // human-readable question
}

export interface PageAnalysis {
  url: string;
  title: string;
  platform: string; // detected platform
  pageType: "login" | "form" | "review" | "confirmation" | "error" | "unknown";
  fields: FormField[];
  submitButton: string | null;
  nextButton: string | null;
  errors: string[];
  captchaDetected: boolean;
  loginRequired: boolean;
  scenario:
    | "login"
    | "signup"
    | "form"
    | "success"
    | "informational"
    | "unknown";
  recommendedAction:
    | "login"
    | "signup_email"
    | "fill_form"
    | "click_apply"
    | "complete"
    | "close_modal"
    | "wait"
    | "click_element";
  actionSelector: string | null;
  actionText: string | null; // Added for agentic interaction
  buttons: Array<{ text: string; selector: string }>;
  reasoning: string;
}

const nullableString = { type: ["string", "null"] };

const PAGE_CLASSIFY_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    platform: { type: "string" },
    pageType: { type: "string", enum: ["login", "form", "review", "confirmation", "error", "unknown"] },
    loginRequired: { type: "boolean" },
    scenario: { type: "string", enum: ["login", "signup", "form", "success", "informational", "unknown"] },
    recommendedAction: {
      type: "string",
      enum: ["login", "signup_email", "fill_form", "click_apply", "complete", "close_modal", "wait", "click_element"],
    },
    actionSelector: nullableString,
    actionText: nullableString,
    reasoning: { type: "string" },
  },
  required: ["platform", "pageType", "loginRequired", "scenario", "recommendedAction", "actionSelector", "actionText", "reasoning"],
};

const CLICK_TARGET_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    selector: nullableString,
    text: nullableString,
    reasoning: { type: "string" },
  },
  required: ["selector", "text", "reasoning"],
};

/**
 * Page Analyzer Agent
 *
 * Responsibilities:
 * - Extract form fields from a page (labels, types, selectors)
 * - Detect the platform (LinkedIn, Workday, Greenhouse)
 * - Identify page type (login, form, confirmation)
 * - Detect CAPTCHAs and bot challenges
 * - Map form questions to natural language
 */
@Injectable()
export class PageAnalyzerAgent extends BaseAgent {
  protected task: LlmTask = "page_classify";

  constructor(llm: LlmService) {
    super(llm, "PageAnalyzer");
  }

  protected getSystemPrompt(): string {
    return `You are the Page Analyzer for QwikApply.
Your job is to analyze HTML form structures and extract form fields into structured data.
You will receive the simplified DOM of a page and must identify all fillable form fields.

For each field, determine:
- A CSS selector to target it
- The field type (text, select, checkbox, etc.)
- The label/question being asked
- Whether it's required
- Available options (for selects/radios)

Also detect:
- Platform (linkedin, workday, greenhouse, lever, custom)
- Page type (login form, application form, review page, confirmation, error)
- Submit/Next buttons
- CAPTCHA or bot detection challenges
- Error messages on the page`;
  }

  protected getTools(): AgentTool[] {
    return []; // Page analyzer uses direct generation, not tool calling
  }

  /**
   * Analyze a live page and extract all form fields.
   */
  async analyzePage(page: Page): Promise<PageAnalysis> {
    const url = page.url();
    const title = await page.title();

    // Extract simplified DOM (forms and action buttons, stripped of noise)
    const domSnapshot = await page.evaluate(() => {
      // Deep query: pierces open shadow roots when the context init script is installed, else plain.
      function deepAll(root: any, sel: string): any[] {
        const q = (window as any).__qaDeep;
        return q ? q.all(root, sel) : Array.from(root.querySelectorAll(sel));
      }
      // Re-stamp from scratch on every snapshot.
      let stampCounter = 0;
      deepAll(document, "[data-qwikapply-target]").forEach((e: any) =>
        e.removeAttribute("data-qwikapply-target"),
      );

      // "Apply" opens a form; it never submits one. Keep those out of submit candidates.
      const isApplyOpener = (el: any) =>
        /^\s*(easy\s+)?apply\b/i.test(el.textContent || el.value || "");

      function extractForms() {
        const results: any[] = [];

        // Get all form-like containers
        const forms = deepAll(
          document,
          'form, [role="form"], .application-form, .job-application',
        );
        const containers = forms.length > 0 ? forms : [document.body];

        for (const container of containers) {
          // Standard inputs (exclude radios/checkboxes, handled separately)
          deepAll(container, 
              'input:not([type="radio"]):not([type="checkbox"]), textarea, select',
            )
            .forEach((el: any) => {
              const label = findLabel(el);
              const isChecked = !!el.checked;
              results.push({
                tag: el.tagName.toLowerCase(),
                type: el.type || el.tagName.toLowerCase(),
                name: el.name || el.id || "",
                id: el.id || "",
                placeholder: el.placeholder || "",
                required: isRequired(el, label),
                value:
                  el.type === "checkbox" || el.type === "radio"
                    ? isChecked
                      ? "checked"
                      : ""
                    : el.value || "",
                checked: isChecked,
                label,
                options:
                  el.tagName === "SELECT"
                    ? Array.from(el.options).map((o: any) =>
                        o.textContent?.trim(),
                      )
                    : [],
                selector: buildSelector(el),
              });
            });

          // Rich text editors and contenteditable inputs
          deepAll(container, 
              '[contenteditable="true"], .ql-editor, .tox-edit-area iframe',
            )
            .forEach((el: any) => {
              const label = findLabel(el);
              results.push({
                tag: "div",
                type: "rich_text",
                name: el.getAttribute("name") || el.id || "",
                id: el.id || "",
                placeholder: el.getAttribute("placeholder") || "",
                required: isRequired(el, label),
                value: el.innerText || "",
                checked: false,
                label,
                options: [],
                selector: buildSelector(el),
              });
            });

          // Custom dropdowns / autocomplete fields
          deepAll(container, 
              '[role="combobox"], [role="listbox"], [aria-autocomplete], [class*="select__control"], [class*="MuiAutocomplete"]',
            )
            .forEach((el: any) => {
              const label = findLabel(el);
              const options = Array.from(
                el.querySelectorAll(
                  '[role="option"], option, li, [class*="option"]',
                ),
              )
                .map((o: any) => o.textContent?.trim())
                .filter(Boolean)
                .slice(0, 30);
              results.push({
                tag: "div",
                type: el.getAttribute("aria-autocomplete")
                  ? "autocomplete"
                  : "custom_select",
                name: el.getAttribute("name") || el.id || "",
                id: el.id || "",
                placeholder: el.getAttribute("placeholder") || "",
                required: isRequired(el, label),
                value: el.textContent?.trim() || "",
                checked: false,
                label,
                options,
                selector: buildSelector(el),
              });
            });

          // Native radio groups grouped by name
          const radioGroups = new Map<string, any[]>();
          deepAll(container, 'input[type="radio"]')
            .forEach((el: any) => {
              const key = el.name || el.id || buildSelector(el);
              if (!radioGroups.has(key)) radioGroups.set(key, []);
              radioGroups.get(key)!.push(el);
            });

          for (const [groupKey, radios] of radioGroups.entries()) {
            const options = radios
              .map((r: any) => findLabel(r) || r.value || "")
              .filter(Boolean);
            const first = radios[0];
            const groupLabel = findGroupLabel(radios) || findLabel(first);
            const checkedRadio = radios.find((r: any) => r.checked);
            const selector = first.name
              ? `[name="${first.name}"]`
              : buildSelector(first);
            results.push({
              tag: "radiogroup",
              type: "radio",
              name: first.name || groupKey,
              id: first.id || "",
              placeholder: "",
              required: /\*/.test(groupLabel) || radios.some((r: any) => isRequired(r, findLabel(r))),
              value: checkedRadio
                ? findLabel(checkedRadio) || checkedRadio.value || "checked"
                : "",
              checked: !!checkedRadio,
              label: groupLabel || first.getAttribute("aria-label") || "",
              options,
              selector,
            });
          }

          // Native checkbox fields/groups
          const checkboxGroups = new Map<string, any[]>();
          deepAll(container, 'input[type="checkbox"]')
            .forEach((el: any) => {
              const key = el.name || el.id || buildSelector(el);
              if (!checkboxGroups.has(key)) checkboxGroups.set(key, []);
              checkboxGroups.get(key)!.push(el);
            });

          for (const [groupKey, boxes] of checkboxGroups.entries()) {
            const first = boxes[0];
            const isGroup = first.name && boxes.length > 1;
            const options = boxes
              .map((b: any) => findLabel(b) || b.value || "")
              .filter(Boolean);
            const checkedOptions = boxes
              .filter((b: any) => b.checked)
              .map((b: any) => findLabel(b) || b.value || "checked");

            results.push({
              tag: isGroup ? "checkboxgroup" : "checkbox",
              type: "checkbox",
              name: first.name || groupKey,
              id: first.id || "",
              placeholder: "",
              required:
                (isGroup && /\*/.test(findGroupLabel(boxes))) ||
                boxes.some((b: any) => isRequired(b, findLabel(b))),
              value: checkedOptions.join(", "),
              checked: checkedOptions.length > 0,
              label:
                (isGroup ? findGroupLabel(boxes) : findLabel(first)) ||
                first.getAttribute("aria-label") ||
                "",
              options: isGroup ? options : [],
              selector:
                isGroup && first.name
                  ? `[name="${first.name}"]`
                  : buildSelector(first),
            });
          }

          // Radio groups
          deepAll(container, '[role="radiogroup"], [role="listbox"]')
            .forEach((el: any) => {
              // Native radios inside were read above.
              if (el.querySelector('input[type="radio"]')) return;
              const options = Array.from(
                el.querySelectorAll('[role="radio"], [role="option"], label'),
              )
                .map((o: any) => o.textContent?.trim())
                .filter(Boolean);
              if (options.length > 0) {
                results.push({
                  tag: "radiogroup",
                  type: "radio",
                  name: el.getAttribute("aria-label") || "",
                  id: el.id || "",
                  placeholder: "",
                  required: isRequired(el, el.getAttribute("aria-label") || findLabel(el)),
                  value:
                    el.querySelector('[aria-checked="true"], [aria-selected="true"]')?.textContent?.trim() || "",
                  checked: !!el.querySelector('[aria-checked="true"], [aria-selected="true"]'),
                  label: el.getAttribute("aria-label") || findLabel(el),
                  options,
                  selector: buildSelector(el),
                });
              }
            });
        }

        return results;
      }

      function extractButtons() {
        const buttons: any[] = [];
        deepAll(
          document,
          'button, a.btn, a.button, [role="button"], input[type="button"], input[type="submit"]',
        ).forEach((el: any) => {
            const rect = el.getBoundingClientRect();
            const isVisible =
              rect.width > 0 &&
              rect.height > 0 &&
              window.getComputedStyle(el).display !== "none";
            if (!isVisible) return;

            buttons.push({
              text: el.textContent?.trim() || el.value || "",
              id: el.id || "",
              className: el.className || "",
              selector: buildSelector(el),
            });
          });
        return buttons;
      }

      function findLabel(el: any): string {
        // 1. Explicit label via for attribute
        if (el.id) {
          const root = (el.getRootNode?.() as Document | ShadowRoot) || document;
          const label = root.querySelector(
            `label[for="${String(el.id).replace(/"/g, '\\"')}"]`,
          );
          if (label) return label.textContent?.trim() || "";
        }
        // 2. Parent label
        const parent = el.closest("label");
        if (parent)
          return parent.textContent?.trim().replace(el.value, "").trim() || "";
        // 3. aria-label
        if (el.getAttribute("aria-label")) return el.getAttribute("aria-label");
        // 4. Previous sibling text
        const prev = el.previousElementSibling;
        if (prev && prev.tagName === "LABEL")
          return prev.textContent?.trim() || "";
        // 5. Closest legend
        const fieldset = el.closest("fieldset");
        if (fieldset) {
          const legend = fieldset.querySelector("legend");
          if (legend) return legend.textContent?.trim() || "";
        }
        return el.placeholder || el.name || "";
      }

      function findGroupLabel(elements: any[]): string {
        const fieldset = elements[0]?.closest("fieldset");
        if (fieldset) {
          const legend = fieldset.querySelector("legend");
          if (legend?.textContent?.trim()) return legend.textContent.trim();
        }

        const container = elements[0]?.closest(
          '[role="group"], [role="radiogroup"], .form-group, .input-group',
        );
        if (container) {
          const heading = container.querySelector(
            'label, legend, [id*="label"], [class*="label"]',
          );
          if (heading?.textContent?.trim()) return heading.textContent.trim();
        }
        return "";
      }

      function isRequired(el: any, labelText = ""): boolean {
        if (!el) return false;
        const ariaRequired = el.getAttribute("aria-required") === "true";
        const explicit = !!el.required;
        const hasAsterisk = /\*/.test(labelText || "");
        return explicit || ariaRequired || hasAsterisk;
      }

      // Stamp the element with a stable per-snapshot marker and return a selector on it. Positional
      // (nth-of-type) paths are never emitted: they break on any DOM shift and can't tell twins apart.
      function buildSelector(el: any): string {
        let stamp = el.getAttribute("data-qwikapply-target");
        if (!stamp) {
          stamp = `qa-${stampCounter++}`;
          el.setAttribute("data-qwikapply-target", stamp);
        }
        return `[data-qwikapply-target="${stamp}"]`;
      }

      // Detect special elements
      const submitBtn = deepAll(
        document,
        'button[type="submit"], input[type="submit"], [data-testid*="submit"], .submit-button',
      ).find((b: any) => !isApplyOpener(b));

      function findButtonByText(texts: string[]): any {
        const buttons = deepAll(
          document,
          'button, a.button, input[type="button"]',
        );
        return buttons.find((b: any) =>
          texts.some((t) =>
            b.textContent?.toLowerCase().includes(t.toLowerCase()),
          ),
        );
      }

      const nextBtn = findButtonByText([
        "Next",
        "Continue",
        "Save and continue",
      ]);
      // Only a VISIBLE, interactive challenge counts. Invisible badges (e.g. the reCAPTCHA v3
      // `.grecaptcha-badge`) and class-name matches are not challenges.
      const captcha = deepAll(
        document,
        'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[src*="challenges.cloudflare.com"], iframe[title*="captcha" i]',
      ).find((frame: any) => {
        const src = String(frame.getAttribute("src") || "");
        // Skip the invisible reCAPTCHA anchor/badge frames and challenge-less widgets
        if (/recaptcha\/(api2|enterprise)\/anchor/.test(src) && /size=invisible/.test(src)) return false;
        const rect = frame.getBoundingClientRect();
        if (rect.width < 50 || rect.height < 50) return false;
        const style = window.getComputedStyle(frame);
        if (
          style.visibility === "hidden" ||
          style.display === "none" ||
          parseFloat(style.opacity || "1") === 0
        ) {
          return false;
        }
        // Must be inside the viewport-visible area (challenge popups are positioned on screen)
        return rect.bottom > 0 && rect.right > 0;
      });
      const errors = deepAll(
        document,
        '.error, [role="alert"], .form-error, .validation-error',
      )
        .map((e: any) => e.textContent?.trim())
        .filter(Boolean);

      return {
        fields: extractForms(),
        buttons: extractButtons(),
        submitButton: submitBtn ? buildSelector(submitBtn) : null,
        nextButton: nextBtn ? buildSelector(nextBtn) : null,
        captchaDetected: !!captcha,
        errors,
        html: document.body.innerText?.substring(0, 3000) || "",
      };
    }, undefined, false); // main world, where the context init script's window.__qaDeep lives

    // Classify platform, page type, scenario and recommended actions
    const prompt = `Classify this web page and recommend the next automated action to navigate the hiring flow.
CRITICAL RULE 1: If there is a login or signup pop-up modal (or overlay) on the screen, you MUST prioritize the 'login' first then 'signup' scenario and its recommendedAction, even if the background page contains job details!

CRITICAL RULE 2: If there is a modal or options asking how to start the application (e.g., "Autofill with Resume", "Apply Manually", "Use My Last Application"), you MUST prioritize recommending "click_apply" with actionText "Apply Manually" to ensure the form is accessible for our automated filler!

CRITICAL RULE 3: If there is a promotional pop-up, survey, or non-essential modal blocking the view or flow, you MUST prioritize the 'close_modal' recommendedAction and provide the actionSelector for the close button!

Available Scenarios:
- "informational": A job posting details page with an Apply, Easy Apply, or Apply on Site button.
- "login": A page demanding username/email and password.
- "signup": A registration or sign-up page requiring a new account.
- "form": A multi-step or single-page job application questionnaire.
- "success": A final confirmation or thank-you page.
- "unknown": None of the above.

Available recommendedActions:
- "click_apply": Click the main apply button to start the flow (actionSelector required).
- "login": Perform automated login (credentials).
- "signup_email": Register using email and password (the system already has credentials configured). NEVER use Google Sign-In or SSO.
- "fill_form": Answer the questionnaire fields.
- "complete": Stop and mark the application as submitted successfully.
- "close_modal": Dismiss a pop-up or modal that is blocking the view or flow.
- "click_element": Click a specific button or element to proceed (e.g. Next, Save, Continue). ActionSelector or actionText required.
- "wait": Wait or take no action.

Return strict JSON format:
{
  "platform": "linkedin|workday|greenhouse|lever|custom",
  "pageType": "login|form|review|confirmation|error|unknown",
  "loginRequired": boolean,
  "scenario": "login|signup|form|success|informational|unknown",
  "recommendedAction": "login|signup_email|fill_form|click_apply|complete|close_modal|wait|click_element",
  "actionSelector": "css selector of the button to click, or null",
  "actionText": "visible text of the button to click, or null",
  "reasoning": "why did you choose this action"
}`;

    const classification = await this.llm.generateJSON<{
      platform: string;
      pageType: string;
      loginRequired: boolean;
      scenario:
        | "login"
        | "signup"
        | "form"
        | "success"
        | "informational"
        | "unknown";
      recommendedAction:
        | "login"
        | "signup_email"
        | "fill_form"
        | "click_apply"
        | "complete"
        | "close_modal"
        | "wait"
        | "click_element";
      actionSelector: string | null;
      actionText: string | null;
      reasoning: string;
    }>(
      "page_classify",
      prompt,
      `URL: ${url}\nTitle: ${title}\nContent preview: ${domSnapshot.html?.substring(0, 10000)}\nPage Buttons: ${JSON.stringify(domSnapshot.buttons.slice(0, 100))}`,
      PAGE_CLASSIFY_SCHEMA,
    );

    // Map raw fields to typed FormField objects
    const mapped: FormField[] = domSnapshot.fields.map((f: any) => ({
      selector: f.selector,
      type: this.mapFieldType(f.type),
      label: f.label,
      name: f.name,
      required: f.required,
      placeholder: f.placeholder,
      options: f.options || [],
      currentValue: f.value,
      checked: !!f.checked,
      questionText: cleanQuestionText(stripOptionDump(f.label, f.options ?? [])) || f.placeholder || f.name,
    }));

    // A combobox input is read twice, as plain text and as a dropdown: keep the more specific reading.
    const bySelector = new Map<string, FormField>();
    for (const f of mapped) bySelector.set(f.selector, { ...f, required: f.required || !!bySelector.get(f.selector)?.required });
    const fields = [...bySelector.values()];

    return {
      url,
      title,
      platform: classification.platform,
      pageType: classification.pageType as any,
      fields,
      submitButton: domSnapshot.submitButton,
      nextButton: domSnapshot.nextButton,
      errors: domSnapshot.errors,
      captchaDetected: domSnapshot.captchaDetected,
      loginRequired: classification.loginRequired,
      scenario: classification.scenario,
      recommendedAction: classification.recommendedAction,
      actionSelector: classification.actionSelector,
      actionText: classification.actionText || null,
      buttons: (domSnapshot.buttons || []).map((b: any) => ({
        text: String(b?.text || ""),
        selector: String(b?.selector || ""),
      })),
      reasoning: classification.reasoning || "",
    };
  }

  async chooseActionTarget(
    analysis: Pick<
      PageAnalysis,
      | "buttons"
      | "actionText"
      | "actionSelector"
      | "recommendedAction"
      | "reasoning"
    >,
    intent: string,
  ): Promise<{
    selector: string | null;
    text: string | null;
    reasoning: string;
  }> {
    if (!analysis.buttons?.length) {
      return {
        selector: analysis.actionSelector || null,
        text: analysis.actionText || null,
        reasoning: "No visible buttons captured on page",
      };
    }

    const decision = await this.llm.generateJSON<{
      selector: string | null;
      text: string | null;
      reasoning: string;
    }>(
      "click_target",
      `You are selecting the best clickable target on a webpage in real time.
Pick exactly one target from the provided visible buttons list.
Return strict JSON:
{ "selector": string|null, "text": string|null, "reasoning": string }

Rules:
- Choose only from provided buttons.
- Prioritize intent fulfillment over superficial string matching.
- For start-application modal choices, prefer "Apply Manually" when present.
- If uncertain, return the safest likely-progress target.`,
      `INTENT: ${intent}
RECOMMENDED_ACTION: ${analysis.recommendedAction}
MODEL_REASONING: ${analysis.reasoning}
SUGGESTED_TEXT: ${analysis.actionText || "null"}
SUGGESTED_SELECTOR: ${analysis.actionSelector || "null"}
VISIBLE_BUTTONS:
${JSON.stringify(analysis.buttons.slice(0, 60))}`,
      CLICK_TARGET_SCHEMA,
    );

    return {
      selector: decision.selector || null,
      text: decision.text || null,
      reasoning: decision.reasoning || "",
    };
  }

  private mapFieldType(rawType: string): FormField["type"] {
    const map: Record<string, FormField["type"]> = {
      text: "text",
      email: "email",
      tel: "tel",
      number: "number",
      textarea: "textarea",
      select: "select",
      "select-one": "select",
      radio: "radio",
      checkbox: "checkbox",
      file: "file",
      password: "password",
      date: "date",
      url: "url",
      hidden: "hidden",
      rich_text: "rich_text",
      custom_select: "custom_select",
      autocomplete: "autocomplete",
    };
    return map[rawType] || "unknown";
  }
}
