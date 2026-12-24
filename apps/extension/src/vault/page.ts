import type { BgResponse } from '../shared/types';
import { newPassword } from './crypto';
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
  if (status !== 'open') return;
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
