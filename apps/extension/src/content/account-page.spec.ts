import { describe, expect, it } from 'vitest';
import { findSwitch, readAccountPage, readReply } from './account-page';

const read = (html: string) => {
  document.body.innerHTML = html;
  return readAccountPage(document);
};
const IN = '<form><input type="email" name="email"><input type="password" name="pw"><button>Sign in</button></form>';
const UP = '<form><input type="email" name="email"><input type="password" name="pw"><input type="password" name="pw2"><button>Create Account</button></form>';

describe('which form is which', () => {
  it('tells sign-in from sign-up, also when both are there', () => {
    expect(read(IN)).toMatchObject({ signIn: { passwords: [{}] }, signUp: null });
    expect(read(UP)).toMatchObject({ signIn: null, signUp: { passwords: [{}, {}] } });
    const both = read(IN + UP);
    expect(both.signIn!.button!.textContent).toBe('Sign in');
    expect(both.signUp!.button!.textContent).toBe('Create Account');
  });
  it('reads the email-first step of a sign-in page', () => {
    const p = read('<h1>Sign in</h1><form><input type="email" name="email"><button>Continue</button></form>');
    expect(p.signIn).toMatchObject({ passwords: [], button: { textContent: 'Continue' } });
  });
  it.each([
    ['a password change', '<form><input type="password"><input type="password"><input type="password"><button>Save</button></form>'],
    ['a password reset', '<form><input type="password" autocomplete="new-password"><input type="password"><button>Submit</button></form>'],
    ['a newsletter', '<form><input type="email" name="email"><button>Subscribe</button></form>'],
    ['a form that sends elsewhere', IN.replace('<form', '<form action="https://evil.example/x"')],
    ['a form with only other companies’ sign-in', '<form><input type="email"><input type="password"><button>Sign in with Google</button></form>'],
    ['an application that also makes an account', UP.replace('<button', '<input type="file"><button')],
    ['a hidden form', `<div style="display:none">${IN}</div>`],
  ])('leaves %s alone', (_n, html) => {
    expect(read(html)).toEqual({ signIn: null, signUp: null });
  });
});

it('finds the link to the sign-up page only when it stays on the site', () => {
  document.body.innerHTML = '<a href="https://evil.example/">Create account</a>';
  expect(findSwitch(document, 'signUp')).toBeNull();
  document.body.innerHTML = '<a href="/register">Create an account</a>';
  expect(findSwitch(document, 'signUp')).not.toBeNull();
});

describe('what the site answered', () => {
  it.each([
    ['Incorrect email or password.', 'failed'],
    ['Invalid credentials', 'failed'],
    ['Your account is locked.', 'failed'],
    ["We couldn't find an account with that email or password.", 'failed'],
    ["We couldn't find an account with that email address.", 'no_account'],
    ['No account found for asha@example.com', 'no_account'],
    ['This email address does not exist', 'no_account'],
    ['An account with this email already exists.', 'exists'],
    ['This email is already registered', 'exists'],
    ['We use cookies.', null],
  ])('%s -> %s', (text, reply) => expect(readReply([text])).toBe(reply));
});
