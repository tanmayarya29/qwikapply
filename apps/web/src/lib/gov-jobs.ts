import type { GovJob } from './api';

export type Category = 'UR' | 'EWS' | 'OBC' | 'SC' | 'ST';
export const CATEGORY_LABELS: Record<Category, string> = { UR: 'General (UR)', EWS: 'EWS', OBC: 'OBC (non-creamy layer)', SC: 'SC', ST: 'ST' };

export interface AboutMe {
  birthDate: string;
  category: Category;
  disability: boolean;
}

const INDIA = 'Asia/Kolkata';
const indiaDay = (d: string) => new Date(d).toLocaleDateString('en-CA', { timeZone: INDIA }); // YYYY-MM-DD

export const closesText = (d: string) => `${new Date(d).toLocaleString('en-IN', { timeZone: INDIA, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}, India time`;
export const dayText = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: INDIA, day: 'numeric', month: 'short', year: 'numeric' });

export function deadline(job: Pick<GovJob, 'opensAt' | 'closesAt'>, now = new Date()): { text: string; tone: 'danger' | 'warning' | 'neutral' | 'info' } {
  if (job.opensAt && new Date(job.opensAt) > now) return { text: `Opens ${dayText(job.opensAt)}`, tone: 'info' };
  if (!job.closesAt) return { text: 'Closing date not known', tone: 'neutral' };
  const left = (new Date(job.closesAt).getTime() - now.getTime()) / 86_400_000;
  if (left <= 0) return { text: 'Closed', tone: 'neutral' };
  if (left <= 1) return { text: 'Closes within a day', tone: 'danger' };
  return { text: `${Math.floor(left)} days left`, tone: Math.floor(left) <= 7 ? 'warning' : 'neutral' };
}

/**
 * Whether the user is within the notice's age limit on the last day to apply. Null when it cannot be told. A guide only:
 * other relaxations (such as for ex-servicemen or government staff) are in the notice.
 */
export function ageCheck(job: Pick<GovJob, 'ageLimits' | 'closesAt'>, me: AboutMe): { ok: boolean; text: string } | null {
  if (!job.ageLimits || !job.closesAt || !/^\d{4}-\d{2}-\d{2}$/.test(me.birthDate)) return null;
  const { limits, extraForDisability } = job.ageLimits;
  // A post with no seats kept for a category is open to it on the general limit.
  const as = me.category in limits ? me.category : 'UR';
  if (!(as in limits)) return null;
  const limit = limits[as] + (me.disability ? (extraForDisability ?? 0) : 0);
  const [y, m, d] = me.birthDate.split('-');
  const on = indiaDay(job.closesAt);
  const ok = on <= `${String(+y + limit).padStart(4, '0')}-${m}-${d}`;
  const age = +on.slice(0, 4) - +y - (on.slice(5) < `${m}-${d}` ? 1 : 0);
  const note = as !== me.category ? `, on the general limit because no ${me.category} seats are listed` : '';
  return { ok, text: `You will be ${age} on the last day. The limit is ${limit}${note}.` };
}

export const DETAIL_GROUPS: { title: string; note?: string; fields: [key: string, label: string][] }[] = [
  { title: 'Names', note: 'Write each name exactly as it is on your class 10 certificate.', fields: [['fullName', 'Your full name'], ['fatherName', 'Father’s name'], ['motherName', 'Mother’s name'], ['guardianName', 'Guardian’s name']] },
  { title: 'Contact', fields: [['email', 'Email'], ['mobile', 'Mobile number'], ['addressLine1', 'Address line 1'], ['addressLine2', 'Address line 2'], ['city', 'City or town'], ['district', 'District'], ['state', 'State'], ['pincode', 'PIN code']] },
  { title: 'Class 10', fields: [['class10Board', 'Board'], ['class10School', 'School'], ['class10RollNo', 'Roll number'], ['class10Year', 'Year of passing'], ['class10Percent', 'Percentage']] },
  { title: 'Class 12', fields: [['class12Board', 'Board'], ['class12School', 'School or college'], ['class12RollNo', 'Roll number'], ['class12Year', 'Year of passing'], ['class12Percent', 'Percentage']] },
  { title: 'Degree', fields: [['degreeName', 'Degree'], ['degreeUniversity', 'University'], ['degreeYear', 'Year of passing'], ['degreePercent', 'Percentage']] },
];

export const DOCUMENT_LABELS: Record<string, string> = {
  photo: 'Photo', signature: 'Signature', thumb: 'Left thumb print', declaration: 'Handwritten declaration', id_card: 'Photo ID', class10: 'Class 10 certificate', class12: 'Class 12 certificate',
  degree: 'Degree certificate', marksheet: 'Degree marksheet', experience: 'Experience certificate', name_change: 'Name change proof',
  category_certificate: 'Caste or EWS certificate', disability_certificate: 'Disability certificate',
};
export const PERSONAL_DOCUMENTS = ['category_certificate', 'disability_certificate'];
export const kb = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);
