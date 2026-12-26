import type { BgResponse } from '../shared/types';
import { newPassword } from './crypto';
import { preTicked, readLogins, type ImportedLogin } from './import';
import type { VaultRequest } from './messages';
import { REAL_LOGINS } from './sites';
import type { Login, LoginInfo, LoginState } from './vault';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);

async function ask<T = unknown>(req: VaultRequest): Promise<T> {
  const res: BgResponse<T> = await chrome.runtime.sendMessage(req);
  if (!res?.ok) throw new Error(res && 'error' in res ? res.error : 'No response');
  return res.data;
}
function msg(text: string, err = false) {
  $('msg').textContent = text;
  $('msg').className = err ? 'err' : '';
}
const guard = (fn: () => Promise<void>) => (e?: Event) => {
  e?.preventDefault();
  fn().catch(async (err: Error) => {
    msg(err.message, true);
    await render().catch(() => undefined);
  });
};

/** A second press on the same button does it; anything irreversible asks this way. */
function sure(b: HTMLButtonElement, question: string, fn: () => Promise<void>) {
  const label = b.textContent!;
  let armed = false;
  b.onclick = guard(async () => {
    if (armed) return fn();
    armed = true;
    b.textContent = question;
    setTimeout(() => {
      armed = false;
      b.textContent = label;
    }, 6000);
  });
}

const STATES: Record<LoginState, string> = {
  draft: 'Made for a sign-up that is not finished',
  new: 'Not used yet',
  works: 'Works',
  trying: 'Last sign-in was not confirmed',
  failed: 'The site did not accept it. Save the right password to use it again.',
  absent: 'The site says there is no such account',
};

function row(l: LoginInfo): HTMLLIElement {
  const li = document.createElement('li');
  const b = document.createElement('b');
  b.textContent = l.origin;
  const who = document.createElement('span');
  who.textContent = l.username;
  const state = document.createElement('span');
  state.className = 'mut';
  state.textContent = STATES[l.state];
  const code = document.createElement('code');
  const acts = document.createElement('div');
  acts.className = 'row';
  const button = (label: string) => {
    const x = document.createElement('button');
    x.type = 'button';
    x.textContent = label;
    acts.append(x);
    return x;
  };
  const reveal = button('Show password');
  reveal.onclick = guard(async () => {
    const on = !code.textContent;
    code.textContent = on ? ((await ask<string | null>({ type: 'vaultReveal', origin: l.origin })) ?? '') : '';
    reveal.textContent = on ? 'Hide password' : 'Show password';
  });
  const del = button('Delete');
  del.className = 'bad';
  sure(del, 'Delete this login?', async () => {
    await ask({ type: 'vaultDelete', origin: l.origin });
    msg('Deleted.');
    await render();
  });
  li.append(b, who, state, code, acts);
  return li;
}

async function render() {
  const status = await ask<'none' | 'locked' | 'open'>({ type: 'vaultStatus' });
  for (const id of ['none', 'locked', 'open']) $(id).classList.toggle('hidden', id !== status);
  $('testOnly').classList.toggle('hidden', REAL_LOGINS);
  $('list').textContent = '';
  if (status !== 'open') return dropPicks();
  const logins = await ask<LoginInfo[]>({ type: 'vaultList' });
  $('list').append(...logins.map(row));
  if (!logins.length) $('list').textContent = 'No logins yet.';
}

const destroy = async () => {
  await ask({ type: 'vaultDestroy' });
  msg('All logins in this browser are deleted.');
  await render();
};

$('none').onsubmit = guard(async () => {
  if (input('p1').value !== input('p2').value) throw new Error('The two passphrases are not the same.');
  await ask({ type: 'vaultCreate', passphrase: input('p1').value });
  input('p1').value = input('p2').value = '';
  msg('Your logins are ready.');
  await render();
});
$('locked').onsubmit = guard(async () => {
  const passphrase = input('pass').value;
  input('pass').value = '';
  await ask({ type: 'vaultUnlock', passphrase });
  msg('');
  await render();
});
sure($<HTMLButtonElement>('forgot'), 'Delete all logins and start again?', destroy);
sure($<HTMLButtonElement>('wipe'), 'Delete every login here?', destroy);
$('lock').onclick = guard(async () => {
  await ask({ type: 'vaultLock' });
  msg('Locked.');
  await render();
});
$('make').onclick = () => {
  input('pw').type = 'text';
  input('pw').value = newPassword();
};
$('add').onsubmit = guard(async () => {
  await ask({ type: 'vaultSave', url: input('url').value.trim(), username: input('user').value, password: input('pw').value });
  $<HTMLFormElement>('add').reset();
  input('pw').type = 'password';
  msg('Saved.');
  await render();
});

let picks: { login: ImportedLogin; box: HTMLInputElement }[] = [];

/** Forgets the file's passwords. */
function dropPicks() {
  picks = [];
  $('pickList').textContent = '';
  input('file').value = input('find').value = '';
  $('picks').classList.add('hidden');
}
const countPicks = () => {
  const n = picks.filter((p) => p.box.checked).length;
  $('take').textContent = `Save ${n} ${n === 1 ? 'login' : 'logins'}`;
  $<HTMLButtonElement>('take').disabled = !n;
};

function pickRow(login: ImportedLogin, checked: boolean, note: string): HTMLLIElement {
  const li = document.createElement('li');
  const label = document.createElement('label');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = checked;
  // One login per site, so ticking one unticks the other.
  box.onchange = () => {
    if (box.checked) for (const p of picks) if (p.box !== box && p.login.origin === login.origin) p.box.checked = false;
    countPicks();
  };
  const text = document.createElement('div');
  const lines: [keyof HTMLElementTagNameMap, string][] = [['b', login.origin], ['span', login.username], ['span', note]];
  for (const [tag, s] of lines) {
    const x = document.createElement(tag);
    x.textContent = s;
    text.append(x);
  }
  text.lastElementChild!.className = 'mut';
  label.append(box, text);
  li.append(label);
  picks.push({ login, box });
  return li;
}

$('file').onchange = guard(async () => {
  const file = input('file').files?.[0];
  if (!file) return;
  const text = await file.text();
  dropPicks();
  const { logins, skipped } = readLogins(text);
  if (!logins.length) throw new Error('There are no logins in this file that can be used here.');
  const saved = (await ask<LoginInfo[]>({ type: 'vaultList' })).map((l) => l.origin);
  const ticked = preTicked(logins, saved);
  const several = (l: ImportedLogin) => logins.filter((x) => x.origin === l.origin).length > 1;
  $('pickList').append(
    ...logins.map((l, i) => pickRow(l, ticked[i]!, [several(l) && 'More than one login for this site: choose one.', saved.includes(l.origin) && 'Replaces the login saved here.'].filter(Boolean).join(' '))),
  );
  $('pickNote').textContent =
    `${logins.length} found. Sites that look like careers sites are ticked; tick any others you want.` + (skipped ? ` ${skipped} can’t be used here (apps, unsafe addresses, or no username).` : '');
  $('picks').classList.remove('hidden');
  countPicks();
  msg('');
});
input('find').oninput = () => {
  const q = input('find').value.trim().toLowerCase();
  for (const p of picks) p.box.closest('li')!.classList.toggle('hidden', !`${p.login.origin} ${p.login.username}`.toLowerCase().includes(q));
};
$('cancel').onclick = dropPicks;
$('picks').onsubmit = guard(async () => {
  const chosen = picks.filter((p) => p.box.checked).map(({ login: { origin, username, password } }) => ({ url: origin, username, password }));
  await ask({ type: 'vaultImport', logins: chosen });
  dropPicks();
  msg(`Saved ${chosen.length}. Now delete the password file from your computer and empty the Trash: anyone can read it.`);
  await render();
});

/** The file is readable by anyone who opens it, so it takes a second press. */
sure($<HTMLButtonElement>('export'), 'Save a file with readable passwords?', async () => {
  const cell = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const rows = (await ask<Login[]>({ type: 'vaultExport' })).map((l) => [l.origin, l.origin, l.username, l.password].map(cell).join(','));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([['name,url,username,password', ...rows].join('\n')], { type: 'text/csv' }));
  a.download = 'qwikapply-logins.csv';
  a.click();
  URL.revokeObjectURL(a.href);
  msg('Exported. Delete the file once you have imported it elsewhere: it is not encrypted.');
});

render().catch((e: Error) => msg(e.message, true));
