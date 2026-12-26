// @vitest-environment node
import { expect, it } from 'vitest';
import { looksLikeJobSite, parseCsv, preTicked, readLogins } from './import';

const HEAD = 'name,url,username,password,note\n';

it('reads quotes, commas and line breaks inside a password', () => {
  expect(parseCsv('\uFEFFa,b\r\n"x,""y""\nz",2\r\n')).toEqual([
    ['a', 'b'],
    ['x,"y"\nz', '2'],
  ]);
});

it('reads Chrome’s file, joins repeats and counts what it cannot use', () => {
  const rows = [
    'a,http://localhost:1/login,asha,"p,1",',
    'a,http://localhost:1/careers,asha,"p,1",',
    'b,android://hash@com.app/,asha,p,',
    'c,http://shop.example.com/,asha,p,',
    'd,http://localhost:2/,,p,',
  ];
  const { logins, skipped } = readLogins(HEAD + rows.join('\n'));
  expect(logins).toEqual([{ origin: 'http://localhost:1', username: 'asha', password: 'p,1', job: true }]);
  expect(skipped).toBe(3);
});

it('says so when it is another kind of file', () => {
  expect(() => readLogins('hello,world\n1,2')).toThrow('not a password file');
  expect(() => readLogins('')).toThrow('not a password file');
});

it('knows careers sites from others', () => {
  const yes = ['https://acme.wd5.myworkdayjobs.com/en-US/x', 'https://careers.acme.com/', 'https://acme.com/careers/login', 'https://acme.taleo.net/'];
  const no = ['https://netbanking.example.com/', 'https://accounts.google.com/signin', 'https://jobsworth.example.com/', 'https://notworkable.com/'];
  for (const u of yes) expect(looksLikeJobSite(u)).toBe(true);
  for (const u of no) expect(looksLikeJobSite(u)).toBe(false);
});

it('ticks a careers site only when there is no choice to make', () => {
  const l = (origin: string, username: string, job = true) => ({ origin, username, password: 'p', job });
  const all = [l('https://a.test', 'x'), l('https://b.test', 'x'), l('https://b.test', 'y'), l('https://c.test', 'x'), l('https://bank.test', 'x', false)];
  expect(preTicked(all, ['https://c.test'])).toEqual([true, false, false, false, false]);
});
