import type { StructuredResume } from './resume-structured';

const esc = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const dateRange = (start: string, end: string): string => [start, end].filter(Boolean).join(' - ');
const joinDot = (parts: string[]): string => parts.filter(Boolean).join(' | ');

const CSS = `
  @page { size: Letter; margin: 0.6in; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5pt; line-height: 1.35; color: #111; margin: 0; }
  h1 { font-size: 20pt; margin: 0 0 2pt; letter-spacing: 0.2pt; }
  h2 { font-size: 11pt; text-transform: uppercase; letter-spacing: 0.8pt; border-bottom: 1px solid #444; padding-bottom: 2pt; margin: 14pt 0 6pt; }
  p { margin: 0 0 3pt; }
  .contact { margin: 0 0 4pt; color: #222; }
  .entry { margin: 0 0 8pt; page-break-inside: avoid; }
  .head { font-weight: bold; }
  .meta { color: #333; }
  ul { margin: 3pt 0 0; padding-left: 16pt; }
  li { margin: 0 0 2pt; }
`;

/**
 * Renders a clean, single-column, ATS-friendly HTML resume: real text, standard section headings, a plain
 * list for bullets, no images, no tables, no multi-column layout. Every value is HTML-escaped.
 */
export function renderResumeHtml(r: StructuredResume): string {
  const out: string[] = [];
  const section = (title: string, body: string[]) => {
    if (body.length) out.push(`<section><h2>${title}</h2>${body.join('')}</section>`);
  };
  const bullets = (items: string[]) => {
    const li = items.filter(Boolean).map((b) => `<li>${esc(b)}</li>`).join('');
    return li ? `<ul>${li}</ul>` : '';
  };

  const name = r.contact.name || 'Resume';
  const contactLine = joinDot([r.contact.email, r.contact.phone, r.contact.location].map(esc));
  const linkLine = joinDot(r.links.map((l) => esc(l.url)).filter(Boolean));
  out.push(`<header><h1>${esc(name)}</h1>${contactLine ? `<p class="contact">${contactLine}</p>` : ''}${linkLine ? `<p class="contact">${linkLine}</p>` : ''}</header>`);

  section('Summary', r.summary ? [`<p>${esc(r.summary)}</p>`] : []);

  section('Experience', r.experience
    .filter((e) => e.company || e.title)
    .map((e) =>
      `<div class="entry"><p class="head">${esc(joinDot([e.title, e.company]))}</p>` +
      `<p class="meta">${esc(joinDot([dateRange(e.start, e.end), e.location]))}</p>${bullets(e.bullets)}</div>`));

  section('Education', r.education
    .filter((e) => e.school || e.degree)
    .map((e) =>
      `<div class="entry"><p class="head">${esc(joinDot([[e.degree, e.field].filter(Boolean).join(', '), e.school]))}</p>` +
      `<p class="meta">${esc(joinDot([dateRange(e.start, e.end), e.gpa ? `GPA ${e.gpa}` : '']))}</p></div>`));

  section('Skills', r.skills.length ? [`<p>${esc(r.skills.join(', '))}</p>`] : []);

  section('Projects', r.projects
    .filter((p) => p.name)
    .map((p) =>
      `<div class="entry"><p class="head">${esc(joinDot([p.name, p.url]))}</p>${p.description ? `<p>${esc(p.description)}</p>` : ''}${bullets(p.bullets)}</div>`));

  section('Certifications', r.certifications
    .filter((c) => c.name)
    .map((c) => `<p>${esc(joinDot([c.name, c.issuer, c.date]))}</p>`));

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(name)} - Resume</title><style>${CSS}</style></head><body>${out.join('')}</body></html>`;
}
