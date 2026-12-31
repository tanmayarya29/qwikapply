/**
 * Fills a government application form the user has open, from the details and files they saved for this. It never
 * presses a button on the page: Next, declarations, human checks, codes, payment and Submit are always the user's.
 */
import type { BgRequest, GovFile, GovHelp, GovPlan, GovQueueJob, ResumeFile } from '../shared/types';
import { applyValue, collectFields, fileContextText, highlight, type FieldTarget } from './dom';
import { findObstacle } from './page';
import type { PanelItem, PanelView } from './panel';
import { base64ToFile, setFileOnInput } from './resume-file';

type Send = <T>(msg: BgRequest) => Promise<T>;

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const FILES: [string, RegExp][] = [
  ['photo', /\bphoto(?:graph)?\b(?! (?:id|identity)\b)/],
  ['signature', /\bsignature\b/],
  ['thumb', /\bthumb\b/],
  ['class10', /\b(?:class (?:10|x)|10th|matric\w*)\b.*\bcertificate\b/],
  ['class12', /\b(?:class (?:12|xii)|12th|higher secondary|intermediate)\b.*\bcertificate\b/],
  ['marksheet', /\b(?:degree|graduation|bachelors?)\b.*\bmark ?sheets?\b/],
  ['degree', /\b(?:degree|graduation|bachelors?)\b.*\bcertificate\b/],
  ['category_certificate', /\b(?:caste|category|sc st obc|ews)\b.*\bcertificate\b/],
  ['disability_certificate', /\b(?:disability|pwbd|pwd)\b.*\bcertificate\b/],
];

/** The one kind of file an upload asks for, or null when it names none or several. */
export function fileKind(text: string): string | null {
  const t = plain(text);
  if (/\bdeclaration\b|\blive photo\b|\bid proof\b|\bidentity\b|\baadhaa?r\b/.test(t)) return null;
  const kinds = FILES.filter(([, re]) => re.test(t)).map(([k]) => k);
  return kinds.length === 1 ? kinds[0] : null;
}

/** How forms write the categories. Only used for a value that is one of these codes. */
const CATEGORY_WORDS: Record<string, string[]> = {
  UR: ['General', 'Unreserved', 'General (UR)', 'UR (General)', 'UR/General', 'General/UR', 'Unreserved (UR)', 'GEN'],
  EWS: ['Economically Weaker Section', 'Economically Weaker Sections', 'Economically Weaker Section (EWS)', 'EWS (Economically Weaker Section)', 'General-EWS'],
  OBC: ['OBC (NCL)', 'OBC-NCL', 'OBC (Non Creamy Layer)', 'OBC Non Creamy Layer', 'Other Backward Class', 'Other Backward Classes', 'Other Backward Class (OBC)'],
  SC: ['Scheduled Caste', 'Scheduled Castes', 'Scheduled Caste (SC)', 'SC (Scheduled Caste)'],
  ST: ['Scheduled Tribe', 'Scheduled Tribes', 'Scheduled Tribe (ST)', 'ST (Scheduled Tribe)'],
};

async function put(t: FieldTarget, value: string): Promise<boolean> {
  const { fieldType } = t.descriptor;
  if (fieldType === 'checkbox') return false; // on these forms a tick box is a declaration or a choice
  const day = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  const isoDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (fieldType === 'date') {
    if (day) return !!(await applyValue(t, `${day[3]}-${day[2]}-${day[1]}`));
    if (isoDay) return !!(await applyValue(t, `${isoDay[1]}-${isoDay[2]}-${isoDay[3]}`));
    return false;
  }
  const el = t.elements[0] as HTMLInputElement;
  if (el.maxLength > 0 && value.length > el.maxLength && fieldType !== 'select' && fieldType !== 'radio') return false; // cut short would be wrong
  const tries = fieldType === 'select' || fieldType === 'radio' ? [value, ...(CATEGORY_WORDS[value] ?? [])] : [value];
  for (const v of tries) if (await applyValue(t, v)) return true;
  return false;
}

const accepts = (el: HTMLInputElement, f: GovFile) => {
  const a = el.accept.toLowerCase();
  if (!a) return true;
  if (f.mimeType === 'image/jpeg') return /jpe?g|image\/\*/.test(a);
  if (f.mimeType === 'image/png') return /png|image\/\*/.test(a);
  return /pdf/.test(a);
};

const show = (t: FieldTarget) => () => {
  const el = t.elements[0];
  (el.closest('label') ?? el).scrollIntoView({ block: 'center' });
  el.focus({ preventScroll: true });
};

export interface GovFillOptions {
  job?: GovQueueJob | null;
  onNext?: (outcome: 'applied' | 'skipped') => void;
  onStop?: () => void;
}

export async function fillGovForm(doc: Document, send: Send, again: () => void, opts: GovFillOptions = {}): Promise<PanelView> {
  const queueActions = opts.job && opts.onNext && opts.onStop
    ? [
        { label: 'Mark applied & next', run: () => opts.onNext!('applied'), primary: true },
        { label: 'Skip & next', run: () => opts.onNext!('skipped') },
        { label: 'Stop queue', run: opts.onStop },
      ]
    : [];
  const action = (label: string, primary = false) => [{ label, run: again, primary: primary && !queueActions.length }, ...queueActions];
  const prefix = opts.job ? `${opts.job.title} (${opts.job.recruiter}) — ` : '';
  const obstacle = findObstacle(doc);
  if (obstacle === 'login') return { status: `${prefix}Sign in here yourself first. QwikApply never fills passwords or codes.`, groups: [], actions: action('I’m signed in', true) };

  const targets = collectFields(doc);
  if (!targets.length) return { status: `${prefix}There are no empty fields on this page.`, groups: [], actions: action('Look again') };
  const texts = targets.filter((t) => t.descriptor.fieldType !== 'file');
  const uploads = targets.filter((x) => x.descriptor.fieldType === 'file');
  const [help, plan] = await Promise.all([
    send<GovHelp>({ type: 'govForm', fields: texts.slice(0, 300).map((t) => ({ key: t.descriptor.key.slice(0, 300), label: t.descriptor.label.slice(0, 1000) })) }),
    send<GovPlan>({
      type: 'govPlan',
      fields: texts.slice(0, 300).map((t) => ({ key: t.descriptor.key.slice(0, 300), label: t.descriptor.label.slice(0, 1000), fieldType: t.descriptor.fieldType, required: !!t.descriptor.required })),
      uploads: uploads.slice(0, 40).map((t) => ({ key: t.descriptor.key.slice(0, 300), label: t.descriptor.label.slice(0, 1000), required: !!t.descriptor.required })),
    }).catch(() => null),
  ]);

  const answers = new Map(help.answers.filter((a) => !a.userOnly).map((a) => [a.key, a.value]));
  const filled: PanelItem[] = [];
  const yours: PanelItem[] = [];
  const left = (t: FieldTarget, why?: string) => {
    highlight(t, 'needs');
    yours.push({ label: t.descriptor.label, value: why, show: show(t) });
  };

  for (const t of texts) {
    const value = answers.get(t.descriptor.key.slice(0, 300));
    if (value && (await put(t, value))) {
      highlight(t, 'filled');
      filled.push({ label: t.descriptor.label, value, show: show(t) });
    } else if (value) left(t, `Saved as “${value}”, but it does not fit this field.`);
    else if (t.descriptor.required) left(t);
  }

  for (const t of targets.filter((x) => x.descriptor.fieldType === 'file')) {
    const el = t.elements[0] as HTMLInputElement;
    if (el.files?.length) continue;
    const { label } = t.descriptor;
    const kind = fileKind(label) ?? fileKind(fileContextText(el, label));
    const file = kind && help.files.find((f) => f.kind === kind);
    if (!file || !accepts(el, file)) {
      left(t, kind && !file ? 'Nothing saved for this that fits this site. Prepare it under Government jobs, Documents.' : 'Add this file yourself.');
      continue;
    }
    let data: ResumeFile;
    try {
      data = await send<ResumeFile>({ type: 'govFile', id: file.id });
    } catch (e) {
      left(t, `Could not load ${file.fileName}: ${(e as Error).message}`);
      continue;
    }
    if (setFileOnInput(el, base64ToFile({ ...data, name: file.fileName }))) {
      highlight(t, 'file');
      filled.push({ label, value: `${file.fileName}${file.fits ? '' : ' (check the size this notice asks for)'}`, show: show(t) });
    } else left(t, 'Add this file yourself.');
  }

  const traceItems: PanelItem[] = (plan?.trace ?? []).map((s) => ({
    label: `Step ${s.step} (${s.action})`,
    value: `${s.thought} → ${s.observation}`,
  }));
  const gateNotes = (plan?.hitlGates ?? []).filter((g) => !yours.some((y) => y.label === g.label) && g.key !== '__final_submit__').map((g) => ({
    label: g.label,
    value: `${g.kind}: ${g.reason}`,
  }));

  return {
    status: `${prefix}${plan?.summary ?? (filled.length ? 'Check every answer against your certificates. Many forms cannot be changed after you send them.' : 'Nothing here matched your saved details.')}`,
    groups: [
      { title: 'Left for you (HITL)', items: [...yours, ...gateNotes], tone: 'ask' },
      { title: 'Filled', items: filled },
      ...(traceItems.length ? [{ title: `Agent plan (${plan?.mode === 'react_llm' ? 'ReAct AI' : 'Rules'})`, items: traceItems }] : []),
    ],
    note: `${obstacle ? 'The human check is yours to do. ' : ''}QwikApply does not press anything here. Declarations, codes, payment and the final submit are yours.`,
    actions: action('Fill the next page'),
  };
}
