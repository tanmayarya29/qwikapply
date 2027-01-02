/**
 * Understands an application page: which part is the form, what is still open in it, which button sends it, and whether
 * it went through. Everything read here is data about the page, never instructions. No chrome.* usage, so it runs under jsdom.
 */
import type { CheckSeen } from '../shared/types';
import type { FieldTarget, Root } from './dom';
import { collectFields, extractLabel, fileContextText, isFillable, queryControls } from './dom';

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

export function isShown(el: Element): boolean {
  const view = el.ownerDocument.defaultView;
  for (let n: Element | null = el; n; n = n.parentElement ?? ((n.getRootNode() as ShadowRoot).host ?? null)) {
    if ((n as HTMLElement).hidden) return false;
    const cs = view?.getComputedStyle(n);
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
  }
  return true;
}

// ------------------------------------------------------------------ the form

const isResumeInput = (el: HTMLElement) =>
  (el as HTMLInputElement).type === 'file' &&
  /resume|\bcv\b/i.test(fileContextText(el, `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('data-testid') ?? ''} ${el.getAttribute('name') ?? ''} ${el.id}`));
const isContactInput = (el: HTMLElement) => {
  const type = ((el as HTMLInputElement).type || '').toLowerCase();
  if (type === 'email' || type === 'tel') return true;
  const meta = `${el.getAttribute('name')} ${el.id} ${el.getAttribute('data-testid')} ${el.getAttribute('autocomplete')} ${el.getAttribute('aria-label')} ${el.getAttribute('placeholder')} ${(el as HTMLInputElement).labels?.[0]?.textContent ?? ''}`;
  return /e-?mail|first.?name|last.?name|full.?name|phone/i.test(meta) || /e-?mail|first.?name|last.?name|full.?name|phone/i.test(extractLabel(el));
};

/**
 * The part of the page that holds the application form, or null when there is none. A search box or a newsletter
 * sign-up is not one: it needs a resume upload, or contact fields among at least three fields.
 */
export function findApplicationForm(doc: Document): Root | null {
  const looksRight = (els: HTMLElement[]) => els.some(isResumeInput) || (els.length >= 3 && els.some(isContactInput));
  const best = Array.from(doc.forms)
    .map((form) => ({ form, els: queryControls(form).filter(isFillable) }))
    .filter((f) => looksRight(f.els))
    .sort((a, b) => b.els.length - a.els.length)[0];
  if (best) return best.form;
  // No <form>, or one inside a web component or a same-site frame.
  return looksRight(queryControls(doc).filter(isFillable)) ? doc : null;
}

const HOSTED_FORM =
  /^(boards|job-boards)(\.eu)?\.greenhouse\.io$|^jobs(\.eu)?\.lever\.co$|^jobs\.ashbyhq\.com$|^apply\.workable\.com$|^jobs\.smartrecruiters\.com$|^ats\.rippling\.com$|\.bamboohr\.com$|\.breezy\.hr$|\.recruitee\.com$|\.jobs\.personio\.(de|com)$|^jobs\.jobvite\.com$|\.myworkdayjobs\.com$|\.icims\.com$/i;

const APPLY_PATH_RE = /\/(apply|application|careers?|jobs?|candidate|recruit)/i;
const isNonSearchFillable = (el: HTMLElement) => {
  if (!isFillable(el)) return false;
  const type = ((el as HTMLInputElement).type || '').toLowerCase();
  const role = (el.getAttribute('role') || '').toLowerCase();
  return type !== 'search' && role !== 'searchbox';
};

/**
 * Fallback form finder for explicit user clicks on "Fill this application": works on multi-step pages,
 * custom React/Vue/Angular portals, and non-English sites that do not carry standard email/name/resume markers.
 * Keeps `findApplicationForm()` strict so automatic checks (like `isSent()`) never false-negative.
 */
export function findUserForm(doc: Document): Root | null {
  const strict = findApplicationForm(doc);
  if (strict) return strict;
  const qualifies = (els: HTMLElement[]) => {
    if (els.length >= 2) return true;
    if (els.length === 1) {
      const el = els[0];
      const tag = el.tagName;
      const type = ((el as HTMLInputElement).type || '').toLowerCase();
      if (type === 'file' || tag === 'TEXTAREA' || el.getAttribute('role') === 'combobox') return true;
      try {
        return APPLY_PATH_RE.test(new URL(doc.defaultView?.location.href ?? '').pathname);
      } catch {
        return false;
      }
    }
    return false;
  };
  const bestForm = Array.from(doc.forms)
    .map((form) => ({ form, els: queryControls(form).filter(isNonSearchFillable) }))
    .filter((f) => qualifies(f.els))
    .sort((a, b) => b.els.length - a.els.length)[0];
  if (bestForm) return bestForm.form;
  return qualifies(queryControls(doc).filter(isNonSearchFillable)) ? doc : null;
}

/** A form shown in a frame from a hiring site, which the browser does not let us read from here: its own address. */
export function embeddedForm(doc: Document): string | null {
  for (const f of Array.from(doc.querySelectorAll('iframe[src]'))) {
    try {
      const u = new URL(f.getAttribute('src')!, doc.baseURI);
      if (u.protocol === 'https:' && HOSTED_FORM.test(u.hostname) && u.hostname !== doc.defaultView?.location.hostname) return u.toString();
    } catch {
      /* not an address */
    }
  }
  return null;
}

// ------------------------------------------------------------------ the job

function jobPosting(doc: Document): { title?: string; company?: string } {
  for (const s of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const data = JSON.parse(s.textContent ?? '');
      const all = [data, ...(Array.isArray(data) ? data : []), ...(Array.isArray(data?.['@graph']) ? data['@graph'] : [])];
      const job = all.find((x) => x?.['@type'] === 'JobPosting');
      if (job) {
        const org = job.hiringOrganization;
        return { title: typeof job.title === 'string' ? job.title : undefined, company: typeof org === 'string' ? org : typeof org?.name === 'string' ? org.name : undefined };
      }
    } catch {
      /* not JSON */
    }
  }
  return {};
}

export function readJob(doc: Document): { title?: string; company?: string } {
  const meta = (p: string) => norm(doc.querySelector(`meta[property="${p}"]`)?.getAttribute('content'));
  const posted = jobPosting(doc);
  const heading = Array.from(doc.querySelectorAll('h1, h2')).filter(isShown).map((h) => norm(h.textContent)).find((t) => t && !/^(apply|submit your application|application)\b/i.test(t));
  const title = norm(posted.title) || heading || meta('og:title') || norm(doc.title);
  // "Backend Engineer at Acme", "Job Application for Backend Engineer at Acme"
  const fromTitle = / (?:at|@) ([^|–—]{2,80})$/.exec(norm(doc.title))?.[1];
  const company = norm(posted.company) || norm(fromTitle) || meta('og:site_name');
  return { ...(title ? { title: title.slice(0, 300) } : {}), ...(company ? { company: company.slice(0, 200) } : {}) };
}

// ------------------------------------------------------------------ what stops us

export type Obstacle = 'login' | 'human_check';

/** A sign-in form, or a human check the user has to do. Neither is ever filled or solved. An invisible badge is neither. */
export function findObstacle(doc: Document): Obstacle | null {
  const controls = queryControls(doc);
  if (controls.some((el) => (el as HTMLInputElement).type === 'password' && isShown(el))) return 'login';
  return humanCheckOpen(doc) ? 'human_check' : null;
}

const CHECKBOX_CHECK = /recaptcha\/(api2|enterprise)\/anchor(?!.*size=invisible)|hcaptcha\.com\/captcha.*frame=checkbox(?!.*size=invisible)|challenges\.cloudflare\.com/i;
const PUZZLE = /recaptcha\/(api2|enterprise)\/bframe|hcaptcha\.com\/captcha.*frame=challenge|arkoselabs|funcaptcha|captcha-delivery\.com/i;

/** Whose human check is open and not passed yet, or null. */
export function openHumanCheck(doc: Document): CheckSeen['vendor'] | null {
  const solved = Array.from(doc.querySelectorAll<HTMLTextAreaElement>('[name="g-recaptcha-response"], [name="h-captcha-response"], [name="cf-turnstile-response"]')).some((t) => !!t.value);
  const open = Array.from(doc.querySelectorAll('iframe[src]')).find((f) => {
    const src = f.getAttribute('src')!;
    if (!isShown(f)) return false;
    const r = f.getBoundingClientRect();
    if (PUZZLE.test(src)) return r.width >= 100 && r.height >= 100 && r.bottom > 0 && r.right > 0;
    return CHECKBOX_CHECK.test(src) && !solved && r.width >= 50 && r.height >= 30;
  });
  const src = open?.getAttribute('src');
  if (!src) return null;
  return /hcaptcha\.com/i.test(src) ? 'hcaptcha' : /recaptcha\//i.test(src) ? 'recaptcha' : /challenges\.cloudflare\.com/i.test(src) ? 'turnstile' : 'other';
}

/** A visible human check that has not been passed. */
export const humanCheckOpen = (doc: Document): boolean => !!openHumanCheck(doc);

// ------------------------------------------------------------------ what is still open

const FILE_NAME = /[^\s/\\]{1,120}\.(pdf|docx?|rtf|txt|odt)\b/i;

/** The required questions that are still empty right now. */
export function openQuestions(root: Root): FieldTarget[] {
  return collectFields(root).filter((t) => {
    if (!t.descriptor.required) return false;
    if (t.descriptor.fieldType !== 'file') return true;
    const el = t.elements[0] as HTMLInputElement;
    // Upload widgets often clear their input once the file is on its way, and show its name instead.
    return !(el.files?.length || FILE_NAME.test(fileContextText(el, '')));
  });
}

/** What a field holds now, in words. */
export function currentValue(t: FieldTarget): string {
  const el = t.elements[0];
  if (t.descriptor.fieldType === 'radio') {
    const on = (t.elements as HTMLInputElement[]).find((r) => r.checked);
    return on ? norm(on.labels?.[0]?.textContent) || on.value : '';
  }
  if (t.descriptor.fieldType === 'checkbox') return (el as HTMLInputElement).checked ? 'Ticked' : '';
  if (t.descriptor.fieldType === 'file') return Array.from((el as HTMLInputElement).files ?? []).map((f) => f.name).join(', ') || (FILE_NAME.exec(fileContextText(el, ''))?.[0] ?? '');
  if (el.tagName === 'SELECT') return norm((el as HTMLSelectElement).selectedOptions[0]?.textContent);
  if (el.getAttribute('role') === 'combobox') {
    const box = el.closest('[class*="container"], [class*="select"]') ?? el.parentElement;
    return norm(box?.querySelector('[class*="single-value"], [class*="singleValue"], [class*="multi-value"]')?.textContent) || norm((el as HTMLInputElement).value);
  }
  return norm((el as HTMLInputElement).value);
}

// ------------------------------------------------------------------ sending it

const SEND = /^(submit|send)( (my|your|the|this))?( (job )?application)?( now)?$|^apply( now| for this (job|position|role))?$/i;
const NEXT = /^(next|continue|save (and|&) (continue|next)|next step|review( (my|your) application)?)$/i;

function buttons(root: Root): HTMLElement[] {
  const out: HTMLElement[] = [];
  const walk = (r: ParentNode, depth: number) => {
    out.push(...Array.from(r.querySelectorAll<HTMLElement>('button, input[type="submit"], [role="button"]')));
    if (depth < 6) {
      r.querySelectorAll('*').forEach((e) => {
        if (e.shadowRoot) walk(e.shadowRoot, depth + 1);
        if (e.tagName === 'IFRAME') {
          try {
            const doc = (e as HTMLIFrameElement).contentDocument;
            if (doc) walk(doc, depth + 1);
          } catch {
            /* cross-origin: skip */
          }
        }
      });
    }
  };
  walk(root as ParentNode, 0);
  return out.filter((b) => isShown(b) && !(b as HTMLButtonElement).disabled && b.getAttribute('aria-disabled') !== 'true');
}
const nameOf = (b: HTMLElement) => norm(b.getAttribute('aria-label')) || norm(b.textContent) || norm((b as HTMLInputElement).value);

/** The one button that sends this form. Null when there is none, more than one, or another step comes first. */
export function findSend(root: Root): HTMLElement | null {
  const all = buttons(root);
  if (all.some((b) => NEXT.test(nameOf(b)))) return null;
  const hits = all.filter((b) => SEND.test(nameOf(b)));
  return hits.length === 1 ? hits[0] : null;
}

export const hasNextStep = (root: Root) => buttons(root).some((b) => NEXT.test(nameOf(b)));

const SENT =
  /\b(application|submission) (has been |was |is )?(successfully )?(submitted|received|sent)\b|\bthank(s| you) for (applying|your (job )?application|submitting your application)\b|\bwe(['’]ve| have) received your (job )?application\b|\bsuccessfully (applied|submitted)\b/i;

/** The site says it has the application. While the form is still there, nothing counts as sent. */
export function isSent(doc: Document): boolean {
  if (findApplicationForm(doc)) return false;
  const text = Array.from(doc.querySelectorAll('h1, h2, h3, h4, p, [role="alert"], [role="status"], [class*="success" i], [class*="confirm" i], [class*="thank" i]'))
    .filter(isShown)
    .map((e) => norm(e.textContent))
    .filter((t) => t.length < 600)
    .join(' | ');
  return SENT.test(text.slice(0, 20_000));
}

/** The form is still open and marks a field as wrong: the site did not take it. */
export function isRefused(root: Root): boolean {
  if ('isConnected' in root && !root.isConnected) return false;
  return Array.from((root as ParentNode).querySelectorAll('[aria-invalid="true"], [class*="field-error" i], [class*="fieldError" i], [class*="error-message" i]')).some(
    (e) => isShown(e) && (e.getAttribute('aria-invalid') === 'true' || !!norm(e.textContent)),
  );
}
