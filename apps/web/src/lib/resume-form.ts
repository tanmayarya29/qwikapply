import { z } from 'zod';
import type { StructuredResume } from './api';

const t = (max: number) => z.string().trim().max(max, `Keep this under ${max} characters`);
const email = z.string().trim().refine((v) => v === '' || /^\S+@\S+\.\S+$/.test(v), 'Enter a valid email');
const url = z.string().trim().max(500).refine((v) => v === '' || /^https?:\/\/\S+\.\S+/.test(v), 'Start with https://');

/** Editor form values. Bullets are `{ text }` objects so react-hook-form can reorder them; skills are one text box. */
export const resumeFormSchema = z.object({
  contact: z.object({ name: t(200), email, phone: t(60), location: t(200) }),
  summary: t(3000),
  experience: z
    .array(
      z.object({
        company: t(200),
        title: t(200),
        location: t(200),
        start: t(40),
        end: t(40),
        bullets: z.array(z.object({ text: t(1000) })),
      }),
    )
    .max(50),
  education: z.array(z.object({ school: t(200), degree: t(200), field: t(200), start: t(40), end: t(40), gpa: t(20) })).max(50),
  skills: z.string().max(5000, 'That is a lot of skills. Trim the list.'),
  projects: z.array(z.object({ name: t(200), url, description: t(1000), bullets: z.string().max(5000) })).max(50),
  certifications: z.array(z.object({ name: t(200), issuer: t(200), date: t(40) })).max(50),
  links: z.array(z.object({ label: t(100), url })).max(20),
});
export type ResumeFormValues = z.infer<typeof resumeFormSchema>;

const lines = (v: string) => v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const list = (v: string) => v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

export function structuredToForm(s: StructuredResume): ResumeFormValues {
  return {
    contact: { ...s.contact },
    summary: s.summary,
    experience: s.experience.map((e) => ({ ...e, bullets: e.bullets.map((text) => ({ text })) })),
    education: s.education.map((e) => ({ ...e })),
    skills: s.skills.join(', '),
    projects: s.projects.map((p) => ({ name: p.name, url: p.url, description: p.description, bullets: p.bullets.join('\n') })),
    certifications: s.certifications.map((c) => ({ ...c })),
    links: s.links.map((l) => ({ ...l })),
  };
}

/** Drops blank bullets, skills and entries that have nothing filled in. */
export function formToStructured(v: ResumeFormValues): StructuredResume {
  const blank = (o: Record<string, unknown>) =>
    Object.values(o).every((x) => (typeof x === 'string' ? x.trim() === '' : Array.isArray(x) ? x.length === 0 : false));
  const experience = v.experience
    .map((e) => ({ ...e, bullets: e.bullets.map((b) => b.text.trim()).filter(Boolean) }))
    .filter((e) => !blank(e));
  return {
    contact: v.contact,
    summary: v.summary,
    experience,
    education: v.education.filter((e) => !blank(e)),
    skills: [...new Set(list(v.skills))],
    projects: v.projects.map((p) => ({ ...p, bullets: lines(p.bullets) })).filter((p) => !blank(p)),
    certifications: v.certifications.filter((c) => !blank(c)),
    links: v.links.filter((l) => l.url.trim() !== ''),
  };
}

/** Moves item `from` to `to` (for the up/down buttons). */
export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length || from === to) return items;
  const next = items.slice();
  const [it] = next.splice(from, 1);
  next.splice(to, 0, it);
  return next;
}
