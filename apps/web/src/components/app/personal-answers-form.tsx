'use client';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import { api, type PersonalAnswers } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, Input, Select, SwitchRow } from '@/components/ui/form';
import { ConfirmDialog } from './confirm-dialog';

type Facts = PersonalAnswers['facts'];
type Traits = PersonalAnswers['traits'];
type YesNo = '' | 'yes' | 'no';

const COUNTRIES = [
  'India', 'United States', 'United Kingdom', 'Canada', 'Germany', 'Netherlands', 'Ireland', 'France', 'Spain', 'Sweden', 'Poland', 'Switzerland',
  'Singapore', 'United Arab Emirates', 'Saudi Arabia', 'Qatar', 'Australia', 'New Zealand', 'Japan',
];
const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

const FACTS: [keyof Facts, string, string?][] = [
  ['over18', 'Are you 18 or older?'],
  ['boundByAgreement', 'Are you bound by a non-compete, non-solicitation or other agreement that limits a new job?'],
  ['restrictedCountry', 'Are you a citizen or resident of, or living in, Cuba, Iran, North Korea, Syria, Russia, Belarus or an occupied part of Ukraine?'],
  ['publicOfficial', 'Are you or a close relative a government official now, or in the last five years?'],
  ['recording', 'May employers record or transcribe your interviews?'],
];
const COMMON: Facts = { over18: true, boundByAgreement: false, restrictedCountry: false, publicOfficial: false };

const YES_NO: [string, string][] = [['yes', 'Yes'], ['no', 'No']];
const TRAITS: [keyof Traits, string, [string, string][] | null][] = [
  ['gender', 'Gender', [['man', 'Man'], ['woman', 'Woman'], ['nonbinary', 'Non-binary']]],
  ['race', 'Race or ethnicity', [['asian', 'Asian'], ['south asian', 'South Asian'], ['east asian', 'East Asian'], ['black', 'Black'], ['white', 'White'], ['hispanic', 'Hispanic or Latino'], ['middle eastern', 'Middle Eastern'], ['two or more', 'Two or more']]],
  ['hispanic', 'Hispanic or Latino?', YES_NO],
  ['disability', 'Do you have a disability?', YES_NO],
  ['veteran', 'US military veteran?', [['no', 'No']]],
  ['transgender', 'Transgender?', YES_NO],
  ['orientation', 'Sexual orientation', null],
  ['pronouns', 'Pronouns', null],
];
const COMMON_TRAITS: Traits = { hispanic: 'no', disability: 'no', veteran: 'no' };

const toYesNo = (v?: boolean | null): YesNo => (v === undefined || v === null ? '' : v ? 'yes' : 'no');

function YesNoSelect({ id, value, onChange }: { id: string; value: YesNo; onChange: (v: YesNo) => void }) {
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value as YesNo)}>
      <option value="">Not answered</option>
      <option value="yes">Yes</option>
      <option value="no">No</option>
    </Select>
  );
}

interface Row { country: string; authorized: YesNo; sponsorship: YesNo }

function WorkRow({ id, name, row, onChange, onRemove }: { id: string; name: React.ReactNode; row: Omit<Row, 'country'>; onChange: (r: Partial<Row>) => void; onRemove?: () => void }) {
  return (
    <div className="grid items-end gap-3 border-b border-border py-3 last:border-0 sm:grid-cols-[1fr_1fr_1fr_2.5rem]">
      <div className="self-center text-sm font-medium">{name}</div>
      <Field label="Allowed to work there now?" htmlFor={`${id}-a`}><YesNoSelect id={`${id}-a`} value={row.authorized} onChange={(authorized) => onChange({ authorized })} /></Field>
      <Field label="Need visa sponsorship?" htmlFor={`${id}-s`}><YesNoSelect id={`${id}-s`} value={row.sponsorship} onChange={(sponsorship) => onChange({ sponsorship })} /></Field>
      {onRemove ? <Button variant="ghost" size="sm" aria-label="Remove this country" onClick={onRemove}><Trash2 className="size-4" aria-hidden /></Button> : <span />}
    </div>
  );
}

const complete = (r: Omit<Row, 'country'>) => r.authorized !== '' && r.sponsorship !== '';
const right = (r: Omit<Row, 'country'>) => ({ authorized: r.authorized === 'yes', sponsorship: r.sponsorship === 'yes' });

type Said = Pick<PersonalAnswers, 'elsewhere' | 'facts'> & { work: { country: string; authorized: boolean; sponsorship: boolean }[] };
const yesNoWord = (v: boolean) => (v ? 'yes' : 'no');

/** Work permit and legal answers that now say the opposite of the saved ones, as sentences. A slip here reaches real employers. */
export function changedAnswers(before: Said, now: Said): string[] {
  const out: string[] = [];
  const compare = (what: string, was?: boolean | null, is?: boolean | null) => {
    if (typeof was === 'boolean' && typeof is === 'boolean' && was !== is) out.push(`${what}: ${yesNoWord(was)} before, ${yesNoWord(is)} now.`);
  };
  for (const w of now.work) {
    const was = before.work.find((b) => b.country.toLowerCase() === w.country.toLowerCase());
    compare(`Allowed to work in ${w.country}`, was?.authorized, w.authorized);
    compare(`Sponsorship needed in ${w.country}`, was?.sponsorship, w.sponsorship);
  }
  compare('Allowed to work in every other country', before.elsewhere?.authorized, now.elsewhere?.authorized);
  compare('Sponsorship needed in every other country', before.elsewhere?.sponsorship, now.elsewhere?.sponsorship);
  for (const [key, label] of FACTS) compare(label.replace(/\?$/, ''), before.facts[key], now.facts[key]);
  return out;
}

export function PersonalAnswersForm({ saved }: { saved: PersonalAnswers }) {
  const qc = useQueryClient();
  const [use, setUse] = useState(saved.use);
  const [work, setWork] = useState<Row[]>(
    saved.work.length ? saved.work.map((w) => ({ country: title(w.country), authorized: toYesNo(w.authorized), sponsorship: toYesNo(w.sponsorship) })) : [{ country: 'India', authorized: '', sponsorship: '' }],
  );
  const [elsewhere, setElsewhere] = useState({ authorized: toYesNo(saved.elsewhere?.authorized), sponsorship: toYesNo(saved.elsewhere?.sponsorship) });
  const [facts, setFacts] = useState<Facts>(saved.facts);
  const [traits, setTraits] = useState<Traits>(saved.traits);
  const [asking, setAsking] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  const refresh = () => { for (const queryKey of [keys.personalAnswers, keys.inbox, keys.applications, keys.stats]) void qc.invalidateQueries({ queryKey }); };
  const save = useMutation({
    mutationFn: () => api.personalAnswers.save({
      use,
      work: work.filter((r) => r.country && complete(r)).map((r) => ({ country: r.country, ...right(r) })),
      elsewhere: complete(elsewhere) ? right(elsewhere) : null,
      facts,
      traits,
    }),
    onSuccess: (r) => {
      toast.success(r.resumed ? `Saved. ${r.resumed} waiting ${r.resumed === 1 ? 'application goes' : 'applications go'} back to autopilot.` : 'Saved.');
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const forget = useMutation({
    mutationFn: api.personalAnswers.forget,
    onSuccess: () => { toast.success('Wiped.'); setAsking(false); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const forgetExact = useMutation({ mutationFn: api.personalAnswers.forgetExact, onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });

  const half = work.some((r) => (r.authorized !== '') !== (r.sponsorship !== '')) || (elsewhere.authorized !== '') !== (elsewhere.sponsorship !== '');
  const changes = changedAnswers(saved, { work: work.filter((r) => r.country && complete(r)).map((r) => ({ country: r.country, ...right(r) })), elsewhere: complete(elsewhere) ? right(elsewhere) : null, facts });
  const setTrait = (k: keyof Traits, v: string) => setTraits({ ...traits, [k]: v || undefined });

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (changes.length) setReviewing(true); else save.mutate(); }}>
      <Card className="p-4">
        <SwitchRow title="Answer, agree and sign for me" description="Autopilot finishes forms without asking you first." checked={use.handsFree} onCheckedChange={(handsFree) => setUse({ ...use, handsFree })} />
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>It agrees to employers’ terms, policies and notices. You have to keep to them, such as not using AI in an interview.</li>
          <li>It types your name from your profile, and the date, where a form wants a signature.</li>
          <li>It writes answers from your resume and saved answers. It asks you only for facts it doesn’t have, once for all jobs.</li>
          <li>It skips jobs that want an NDA, arbitration, a non-compete, money or rights to your work, or a statement that isn’t true. You find them under Applications, as skipped.</li>
        </ul>
        <p className="mt-2 text-sm text-muted-foreground">Each application lists what was agreed, signed and written for you. CAPTCHAs still come to you.</p>
      </Card>

      <Card className="p-4">
        <h2 className="text-base font-semibold">What autopilot may use</h2>
        <div className="mt-2 divide-y divide-border">
          <SwitchRow title="Work permit and sponsorship answers" checked={use.eligibility} onCheckedChange={(eligibility) => setUse({ ...use, eligibility })} />
          <SwitchRow title="Legal answers" checked={use.legal} onCheckedChange={(legal) => setUse({ ...use, legal })} />
          <SwitchRow title="Personal answers" checked={use.traits} onCheckedChange={(v) => setUse({ ...use, traits: v })} />
          {!use.handsFree && <>
          <SwitchRow title="Agree to employers’ privacy notices for me" description="Only notices on how they use your data. NDAs, arbitration and other terms still come to you." checked={use.privacyNotices} onCheckedChange={(privacyNotices) => setUse({ ...use, privacyNotices })} />
          <SwitchRow title="Let employers store my survey answers" description="Some forms can’t be sent until you tick a box that lets the employer keep and use your gender and race answers." checked={use.surveyConsent} onCheckedChange={(surveyConsent) => setUse({ ...use, surveyConsent })} />
          <SwitchRow title="Let employers contact me about jobs" description="Agrees that an employer may keep your details and contact you about jobs, for up to about two years." checked={use.jobContact} onCheckedChange={(jobContact) => setUse({ ...use, jobContact })} />
          <SwitchRow title="Promise no AI in live interviews" description="Agrees for you, so you have to keep to it. Wider rules, such as for take-home work, still come to you." checked={use.noAiInterviews} onCheckedChange={(noAiInterviews) => setUse({ ...use, noAiInterviews })} />
          <SwitchRow title="Confirm that my details are true" description="Employers may withdraw an offer over false details, so keep your profile and saved answers correct." checked={use.truthful} onCheckedChange={(truthful) => setUse({ ...use, truthful })} />
          <SwitchRow title="Ask me about employers’ terms in the Inbox" description="NDAs, arbitration, AI rules and similar. You read each one there and agree or not, and autopilot passes on exactly that. Without this you do it on the employer’s page. Typed signatures always stay there." checked={use.askTerms} onCheckedChange={(askTerms) => setUse({ ...use, askTerms })} />
          </>}
        </div>
      </Card>

      <Card className="p-4">
        <h2 className="text-base font-semibold">Work permit and sponsorship</h2>
        <p className="mt-1 text-sm text-muted-foreground">If you need sponsorship somewhere, autopilot applies there only when the post or an official list shows that the company sponsors visas.</p>
        <div className="mt-2">
          {work.map((r, i) => (
            <WorkRow
              key={i}
              id={`w${i}`}
              row={r}
              name={<Select aria-label="Country" value={r.country} onChange={(e) => setWork(work.map((x, j) => (j === i ? { ...x, country: e.target.value } : x)))}>
                <option value="">Choose a country</option>
                {[...new Set([...COUNTRIES, r.country].filter(Boolean))].map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>}
              onChange={(p) => setWork(work.map((x, j) => (j === i ? { ...x, ...p } : x)))}
              onRemove={() => setWork(work.filter((_, j) => j !== i))}
            />
          ))}
          <WorkRow id="we" name="Every other country" row={elsewhere} onChange={(p) => setElsewhere({ ...elsewhere, ...p })} />
        </div>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => setWork([...work, { country: '', authorized: '', sponsorship: '' }])}>Add a country</Button>
        {elsewhere.authorized === 'yes' && elsewhere.sponsorship === 'yes' && (
          <p role="alert" className="mt-2 text-xs text-danger">You say you may already work in every other country and also need a sponsor there. If you would need a visa first, choose No for “Allowed to work there now?”.</p>
        )}
        {half && <p role="alert" className="mt-2 text-xs text-danger">Answer both questions for a country, or it is not saved.</p>}
      </Card>

      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="text-base font-semibold">Legal</h2>
          <Button variant="outline" size="sm" onClick={() => setFacts({ ...COMMON, ...facts })}>I’m over 18 and none of these apply</Button>
        </div>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {FACTS.map(([k, label]) => (
            <Field key={k} label={label} htmlFor={`f-${k}`}>
              <YesNoSelect id={`f-${k}`} value={toYesNo(facts[k])} onChange={(v) => setFacts({ ...facts, [k]: v === '' ? undefined : v === 'yes' })} />
            </Field>
          ))}
        </div>
      </Card>

      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="text-base font-semibold">Personal</h2>
          <Button variant="outline" size="sm" onClick={() => setTraits({ ...COMMON_TRAITS, ...traits })}>Not Hispanic, no disability, not a veteran</Button>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">Employers ask these for equality reports, and you can always choose not to say.</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {TRAITS.map(([k, label, choices]) => (
            <Field key={k} label={label} htmlFor={`t-${k}`}>
              {choices ? (
                <Select id={`t-${k}`} value={traits[k] ?? ''} onChange={(e) => setTrait(k, e.target.value)}>
                  <option value="">Not answered</option>
                  {choices.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  <option value="decline">Prefer not to say</option>
                </Select>
              ) : (
                <Input id={`t-${k}`} maxLength={60} autoComplete="off" value={traits[k] === 'decline' ? '' : traits[k] ?? ''} onChange={(e) => setTrait(k, e.target.value)} />
              )}
            </Field>
          ))}
        </div>
      </Card>

      {saved.exact.length > 0 && (
        <Card className="p-4">
          <h2 className="text-base font-semibold">Answered in your Inbox</h2>
          <ul className="mt-2 divide-y divide-border">
            {saved.exact.map((e) => (
              <li key={e.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                <div className="min-w-0"><p className="font-medium">{e.question}</p><p className="text-muted-foreground">{e.answer}{e.country ? ` (for ${title(e.country)})` : ''}</p></div>
                <Button variant="ghost" size="sm" aria-label={`Remove the answer to ${e.question}`} onClick={() => forgetExact.mutate(e.id)}><Trash2 className="size-4" aria-hidden /></Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={save.isPending} disabled={half}>Save my answers</Button>
        {saved.savedAt && <Button variant="outline" onClick={() => setAsking(true)}>Wipe everything</Button>}
      </div>
      <ConfirmDialog
        open={reviewing}
        onOpenChange={setReviewing}
        title="Change what you said before?"
        description={`${changes.join(' ')} Forms already sent keep the old answer.`}
        confirmLabel="Yes, change it"
        loading={save.isPending}
        onConfirm={() => save.mutate(undefined, { onSettled: () => setReviewing(false) })}
      />
      <ConfirmDialog open={asking} onOpenChange={setAsking} title="Wipe these answers?" description="All your work permit, legal and personal answers are deleted, and autopilot stops using them." confirmLabel="Wipe them" loading={forget.isPending} onConfirm={() => forget.mutate()} />
    </form>
  );
}
