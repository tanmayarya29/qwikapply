/**
 * The editor-facing shape of a resume, and the conversion to/from the `contentJson` the rest of the
 * system already stores (personalInfo / experience[].role / education[].institution ...).
 * Everything here is pure and total: unknown or malformed input degrades to empty values, never throws.
 */

export interface StructuredContact { name: string; email: string; phone: string; location: string }
export interface StructuredExperience { company: string; title: string; location: string; start: string; end: string; bullets: string[] }
export interface StructuredEducation { school: string; degree: string; field: string; start: string; end: string; gpa: string }
export interface StructuredProject { name: string; url: string; description: string; bullets: string[] }
export interface StructuredCertification { name: string; issuer: string; date: string }
export interface StructuredLink { label: string; url: string }

export interface StructuredResume {
  contact: StructuredContact;
  summary: string;
  experience: StructuredExperience[];
  education: StructuredEducation[];
  skills: string[];
  projects: StructuredProject[];
  certifications: StructuredCertification[];
  links: StructuredLink[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const first = (o: Obj, ...keys: string[]): string => {
  for (const k of keys) {
    const s = str(o[k]);
    if (s) return s;
  }
  return '';
};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strList = (v: unknown): string[] =>
  arr(v).map((x) => (isObj(x) ? first(x, 'name', 'text', 'skill') : str(x))).filter(Boolean);

/** Reads any stored contentJson (including a JSON string or the legacy shape) into the editor shape. */
export function toStructured(contentJson: unknown): StructuredResume {
  let src: unknown = contentJson;
  if (typeof src === 'string') {
    try { src = JSON.parse(src); } catch { src = {}; }
  }
  const c: Obj = isObj(src) ? src : {};
  const p: Obj = isObj(c.personalInfo) ? c.personalInfo : isObj(c.contact) ? c.contact : {};

  const links: StructuredLink[] = [];
  for (const l of arr(c.links)) {
    if (isObj(l) && str(l.url)) links.push({ label: str(l.label), url: str(l.url) });
  }
  if (links.length === 0) {
    for (const [label, key] of [['LinkedIn', 'linkedin'], ['GitHub', 'github'], ['Website', 'website']] as const) {
      if (str(p[key])) links.push({ label, url: str(p[key]) });
    }
  }

  return {
    contact: { name: str(p.name), email: str(p.email), phone: str(p.phone), location: str(p.location) },
    summary: str(c.summary),
    experience: arr(c.experience).filter(isObj).map((e) => ({
      company: first(e, 'company', 'employer'),
      title: first(e, 'title', 'role', 'position'),
      location: str(e.location),
      start: first(e, 'start', 'startDate'),
      end: first(e, 'end', 'endDate'),
      bullets: strList(e.bullets ?? e.highlights),
    })),
    education: arr(c.education).filter(isObj).map((e) => ({
      school: first(e, 'school', 'institution'),
      degree: str(e.degree),
      field: first(e, 'field', 'major'),
      start: first(e, 'start', 'startDate'),
      end: first(e, 'end', 'endDate'),
      gpa: str(e.gpa),
    })),
    skills: strList(c.skills),
    projects: arr(c.projects).filter(isObj).map((e) => ({
      name: first(e, 'name', 'title'),
      url: str(e.url),
      description: str(e.description),
      bullets: strList(e.bullets),
    })),
    certifications: arr(c.certifications).map((e) =>
      isObj(e) ? { name: first(e, 'name', 'title'), issuer: first(e, 'issuer', 'organization'), date: str(e.date) } : { name: str(e), issuer: '', date: '' },
    ).filter((e) => e.name),
    links,
  };
}

/**
 * Writes the editor shape back as contentJson. Keeps the legacy keys (personalInfo, role, institution,
 * startDate ...) so matching, form filling and the runner keep working, and preserves internal `_` keys
 * (raw text, parse status) from the previous content.
 */
export function fromStructured(s: StructuredResume, previous?: unknown): Record<string, unknown> {
  const prev: Obj = isObj(previous) ? previous : {};
  const kept: Obj = {};
  for (const [k, v] of Object.entries(prev)) if (k.startsWith('_')) kept[k] = v;
  const prevInfo: Obj = isObj(prev.personalInfo) ? prev.personalInfo : {};
  const link = (label: string) => s.links.find((l) => l.label.toLowerCase().includes(label))?.url ?? '';
  return {
    ...kept,
    personalInfo: {
      ...prevInfo,
      name: s.contact.name,
      email: s.contact.email,
      phone: s.contact.phone,
      location: s.contact.location,
      linkedin: link('linkedin') || null,
      github: link('github') || null,
      website: link('web') || link('portfolio') || null,
    },
    summary: s.summary,
    experience: s.experience.map((e) => ({
      company: e.company, role: e.title, location: e.location, startDate: e.start, endDate: e.end, bullets: e.bullets,
    })),
    education: s.education.map((e) => ({
      institution: e.school, degree: e.degree, field: e.field, startDate: e.start, endDate: e.end, gpa: e.gpa || null,
    })),
    skills: s.skills,
    projects: s.projects,
    certifications: s.certifications,
    links: s.links,
    _lastEdited: new Date().toISOString(),
  };
}

// ---- Grounding guard -------------------------------------------------------------------------------

const norm = (v: string): string =>
  v.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** "Present", "Current", "Now" all mean the same open end date. */
const normDate = (v: string): string => {
  const n = norm(v);
  return /^(present|current|now|ongoing|today)$/.test(n) ? 'present' : n;
};

export interface GroundingResult { ok: boolean; violations: string[] }

/** The one master entry this text names: the same name, or the only one whose name contains it or is contained in it. */
function onlyMatch<T>(entries: T[], name: (e: T) => string, value: string): T | undefined {
  const v = norm(value);
  if (!v) return undefined;
  const same = entries.filter((e) => norm(name(e)) === v);
  if (same.length) return same.length === 1 ? same[0] : undefined;
  const near = entries.filter((e) => norm(name(e)) && (` ${v} `.includes(` ${norm(name(e))} `) || ` ${norm(name(e))} `.includes(` ${v} `)));
  return near.length === 1 ? near[0] : undefined;
}

/**
 * Models rewrite facts in their own format ("July 2021 – June 2022" as one date, degree and field as one line). Tailoring
 * is about wording, so the facts are copied back from the master resume: contact details, and for every job and school
 * that is clearly one of the master's, its name, title, degree and dates. Anything not clearly the master's stays as
 * written, for checkGrounding to judge.
 */
export function restoreFacts(masterContent: unknown, tailoredContent: unknown): unknown {
  const master = toStructured(masterContent);
  const t = toStructured(tailoredContent);
  if (!t.experience.length && !t.education.length) return tailoredContent;
  const used = new Set<unknown>();
  const claim = <T>(e: T | undefined): T | undefined => {
    if (!e || used.has(e)) return undefined;
    used.add(e);
    return e;
  };
  t.contact = master.contact;
  t.links = master.links;
  t.experience = t.experience.map((e) => {
    // Several jobs at one employer are told apart by their title.
    const titled = master.experience.filter((m) => norm(m.title) === norm(e.title));
    const m = claim(onlyMatch(master.experience, (x) => x.company, e.company) ?? onlyMatch(titled, (x) => x.company, e.company));
    return m ? { ...m, bullets: e.bullets } : e;
  });
  t.education = t.education.map((e) => {
    const degreed = master.education.filter((m) => onlyMatch([m], (x) => `${x.degree} ${x.field}`, `${e.degree} ${e.field}`) || onlyMatch([m], (x) => x.degree, e.degree));
    return claim(onlyMatch(master.education, (x) => x.school, e.school) ?? onlyMatch(degreed, (x) => x.school, e.school)) ?? e;
  });
  return fromStructured(t, tailoredContent);
}

/**
 * A tailored resume may rephrase and reorder, but it must not add employers, titles, degrees, schools,
 * dates or certifications the master resume does not have. Deterministic comparison of structured fields;
 * every value in the tailored version must already appear in the master (an empty value is always fine).
 */
export function checkGrounding(masterContent: unknown, tailoredContent: unknown): GroundingResult {
  const master = toStructured(masterContent);
  const tailored = toStructured(tailoredContent);
  const violations: string[] = [];
  if (!tailored.summary && !tailored.experience.length && !tailored.education.length) {
    violations.push('content: the tailored version has no readable resume content');
  }

  const set = (values: string[], f: (v: string) => string = norm) => new Set(values.map(f).filter(Boolean));
  const companies = set(master.experience.map((e) => e.company));
  const titles = set(master.experience.map((e) => e.title));
  const schools = set(master.education.map((e) => e.school));
  const degrees = set(master.education.map((e) => `${e.degree}`));
  const fields = set(master.education.map((e) => e.field));
  const dates = set([...master.experience, ...master.education].flatMap((e) => [e.start, e.end]), normDate);
  const certs = set(master.certifications.map((c) => c.name));

  const check = (kind: string, value: string, allowed: Set<string>, f: (v: string) => string = norm) => {
    const n = f(value);
    if (n && !allowed.has(n)) violations.push(`${kind}: ${value}`);
  };

  for (const e of tailored.experience) {
    check('employer', e.company, companies);
    check('job title', e.title, titles);
    check('date', e.start, dates, normDate);
    check('date', e.end, dates, normDate);
  }
  for (const e of tailored.education) {
    check('school', e.school, schools);
    check('degree', e.degree, degrees);
    check('field of study', e.field, fields);
    check('date', e.start, dates, normDate);
    check('date', e.end, dates, normDate);
  }
  for (const c of tailored.certifications) check('certification', c.name, certs);

  return { ok: violations.length === 0, violations: [...new Set(violations)] };
}
