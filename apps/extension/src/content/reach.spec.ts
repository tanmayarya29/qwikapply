import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buttonsShown, choose, composeUrl, inviteUrl, nobodyFound, profileUrl, readPeople, sendInvitation, sendMessage, worksAt } from './reach';

/** Same shape as LinkedIn's people search in December 2026, with made-up people. */
const person = (name: string, degree: string, headline: string, current = '', button = degree === '1st' ? 'Message' : 'Connect') => {
  const id = name.toLowerCase().replace(/\W+/g, '-');
  return `<div role="listitem"><div><a tabindex="0" href="https://www.linkedin.com/in/${id}/"><div><p><span role="link">${name}<span> </span></span><span><span> • ${degree}</span></span></p>
    <p><span>${headline}</span></p><p><span>Bengaluru, India</span></p>
    <button type="button" aria-label="${button === 'Connect' ? `Invite ${name} to connect` : `${button} ${name}`}"><span>${button}</span></button></div></a>
    ${current ? `<p><span>Current: ${current}</span></p>` : ''}</div></div>`;
};
const page = (...people: string[]) => (document.body.innerHTML = `<main><div role="list">${people.join('')}</div></main>`);
const sleep = () => Promise.resolve();
beforeEach(() => (document.body.innerHTML = ''));

describe('whom to write to', () => {
  it('reads connections for messages, and people one step away for requests', () => {
    page(person('Asha Rao', '1st', 'Engineer at Acme'), person('Ravi K.', '2nd', 'SDE at Acme'), person('Mei Lin', '2nd', 'SDE at Acme', '', 'Pending'), person('Far Away', '3rd', 'SDE at Acme'), '<div role="listitem">Try Premium</div>');
    expect(readPeople(document, 'message').map((p) => p.name)).toEqual(['Asha Rao']);
    expect(readPeople(document, 'request')).toMatchObject([{ name: 'Ravi K.', profileUrl: 'https://www.linkedin.com/in/ravi-k-/' }]);
  });
  it.each([
    [['SDE at Acme'], true],
    [['Hiring @ Acme India | Coffee'], true],
    [['Talks about AI', 'Pune', 'Current: SDE at Acme - Payments team'], true],
    [['Engineer at Acme Capital'], false],
    [['Engineer at Beta | Ex-SDE at Acme'], false],
    [['Engineer at Acme', 'Pune', 'Current: Engineer at Beta'], false],
    [['Acme fan'], false],
    [['Software Engineer | Acme'], true],
    [['Current: Engineer - Acme'], true],
    [['Former Engineer | Acme'], false],
  ])('%j works at Acme: %s', (lines, yes) => expect(worksAt(lines, 'Acme Inc.')).toBe(yes));
  it('falls back to entity-result subtitle markup when <p> lines are absent', () => {
    document.body.innerHTML = `<main><div role="list"><div role="listitem">
      <a href="https://www.linkedin.com/in/dev-one/"><span aria-hidden="true">Dev One</span> • 2nd</a>
      <div class="entity-result__primary-subtitle">Senior Engineer | Acme</div>
      <div class="entity-result__secondary-subtitle">Bengaluru, India</div>
      <button type="button" aria-label="Connect with Dev One">Connect</button>
    </div></div></main>`;
    const people = readPeople(document, 'request');
    expect(people).toMatchObject([{ name: 'Dev One', profileUrl: 'https://www.linkedin.com/in/dev-one/' }]);
    expect(worksAt(people[0].works, 'Acme')).toBe(true);
  });
  it('leaves out people written to before, and prefers those who build or hire', () => {
    page(person('Asha Rao', '1st', 'Engineer at Acme'), person('Cy Ode', '1st', 'Cook at Acme'), person('Mei Lin', '1st', 'Recruiter at Acme'));
    const all = readPeople(document, 'message');
    expect(choose(all, 'Acme', ['https://www.linkedin.com/in/asha-rao/'])?.name).toBe('Mei Lin');
    expect(choose(all, 'Beta', [])).toBeNull();
  });
  it('takes people whose button LinkedIn has not drawn, and leaves out those who can only be followed', () => {
    const late = person('Mei Lin', '2nd', 'SDE at Acme').replace(/<button.*<\/button>/, '');
    page(late, person('Ravi K.', '2nd', 'SDE at Acme', '', 'Follow'));
    expect(buttonsShown(document)).toBe(false);
    expect(readPeople(document, 'request').map((p) => p.name)).toEqual(['Mei Lin']);
    page(person('Ravi K.', '2nd', 'SDE at Acme'), person('Far Away', '3rd', 'SDE at Acme', '', 'Follow'));
    expect(buttonsShown(document)).toBe(true);
  });
  it('opens a message only on LinkedIn’s own page for it', () => {
    const link = (href: string) => (document.body.innerHTML = `<nav><a href="/messaging/compose/?to=menu">Messaging</a></nav><main><a href="${href}">Message</a></main>`);
    link('/messaging/compose/?recipient=asha');
    expect(composeUrl(document)).toBe('https://www.linkedin.com/messaging/compose/?recipient=asha');
    link('https://evil.example/messaging/compose/');
    expect(composeUrl(document)).toBeNull();
  });
  it('knows an empty search and a plain profile address', () => {
    document.body.innerHTML = '<main><h2>No results found</h2></main>';
    expect(nobodyFound(document)).toBe(true);
    expect(profileUrl('/in/asha-1/?trk=x')).toBe('https://www.linkedin.com/in/asha-1/');
    expect(profileUrl('https://evil.example/in/asha/')).toBeNull();
    expect(inviteUrl('https://www.linkedin.com/in/asha-1/')).toBe('https://www.linkedin.com/preload/custom-invite/?vanityName=asha-1');
    expect(inviteUrl('https://www.linkedin.com/feed/')).toBeNull();
  });
});

describe('a message', () => {
  const TEXT = 'Hi Asha,\n\nThe role: https://jobs.example/1';
  /** LinkedIn's page for writing a message. */
  function chat(o: { to?: string; draft?: string; sends?: boolean; pills?: string[] } = {}) {
    const root = document.body;
    const sent: string[] = [];
    root.innerHTML = `<div class="msg-convo-wrapper"><header><h2>${o.to ?? 'New message'}</h2></header>${(o.pills ?? (o.to ? [] : ['Asha Rao'])).map((p) => `<span class="artdeco-pill__text">${p}</span>`).join('')}
        <div contenteditable="true"><p>${o.draft ?? '<br>'}</p></div><button class="msg-form__send-button" disabled>Send</button></div>`;
      const box = root.querySelector<HTMLElement>('[contenteditable]')!;
      const send = root.querySelector('button')!;
      box.addEventListener('input', () => (send.disabled = !box.textContent));
      send.addEventListener('click', () => {
        sent.push([...box.children].map((p) => p.textContent).join('\n'));
        if (o.sends !== false) box.innerHTML = '<p><br></p>';
      });
    return { sent };
  }
  it('goes once to the person the window names', async () => {
    const c = chat();
    expect(await sendMessage(document, 'Asha Rao', async () => TEXT, sleep)).toBe('sent');
    expect(c.sent).toEqual([TEXT]);
    chat({ to: 'Asha Rao' });
    expect(await sendMessage(document, 'Asha Rao', async () => TEXT, sleep)).toBe('sent');
  });
  it.each([['someone else’s window', { to: 'Ravi K.' }], ['a group', { pills: ['Asha Rao', 'Ravi K.'] }], ['an unsent draft of the user', { draft: 'Hey, about dinner' }]])('leaves %s alone', async (_n, o) => {
    const c = chat(o);
    const text = vi.fn(async () => TEXT);
    expect(await sendMessage(document, 'Asha Rao', text, sleep)).toBe('skipped');
    expect(text).not.toHaveBeenCalled();
    expect(c.sent).toEqual([]);
  });
  it('says so when LinkedIn does not show that it went, and does not press again', async () => {
    const c = chat({ sends: false });
    expect(await sendMessage(document, 'Asha Rao', async () => TEXT, sleep)).toBe('unconfirmed');
    expect(c.sent).toHaveLength(1);
  });
});

describe('a connection request', () => {
  function invitation(o: { name?: string; left?: number; closes?: boolean } = {}) {
    const sent: string[] = [];
    document.body.innerHTML = `<div role="dialog"><h2>Add a note to your invitation?</h2><p>Personalize your invitation to <strong>${o.name ?? 'Ravi K.'}</strong></p><button>Add a note</button><button>Send without a note</button></div>`;
    const modal = document.querySelector<HTMLElement>('[role=dialog]')!;
    const done = (note: string) => {
      sent.push(note);
      if (o.closes !== false) modal.remove();
    };
    const [add, plain] = modal.querySelectorAll('button');
    plain.addEventListener('click', () => done(''));
    add.addEventListener('click', () => {
      modal.innerHTML = `<h2>Add a note to your invitation</h2><p>${o.left ?? 3} personalized invitations remaining for this month.</p><textarea name="message"></textarea><button>Cancel</button><button disabled aria-label="Send invitation">Send</button>`;
      const area = modal.querySelector('textarea')!;
      const send = modal.querySelectorAll('button')[1];
      area.addEventListener('input', () => (send.disabled = !area.value));
      send.addEventListener('click', () => done(area.value));
    });
    return sent;
  }
  it('goes with the note while there are notes left, and without one after', async () => {
    let sent = invitation();
    expect(await sendInvitation(document, 'Ravi K.', 'Hello', sleep)).toBe('sent');
    expect(sent).toEqual(['Hello']);
    sent = invitation({ left: 0 });
    expect(await sendInvitation(document, 'Ravi K.', 'Hello', sleep)).toBe('no_note');
    expect(sent).toEqual([]);
    sent = invitation();
    expect(await sendInvitation(document, 'Ravi K.', null, sleep)).toBe('sent');
    expect(sent).toEqual(['']);
  });
  it('stops when the window names someone else, or nothing opens', async () => {
    const sent = invitation({ name: 'Mei Lin' });
    expect(await sendInvitation(document, 'Ravi K.', 'Hello', sleep)).toBe('skipped');
    document.body.innerHTML = '';
    expect(await sendInvitation(document, 'Ravi K.', 'Hello', sleep)).toBe('skipped');
    expect(sent).toEqual([]);
  });
  it('does not claim more than LinkedIn shows', async () => {
    const sent = invitation({ closes: false });
    expect(await sendInvitation(document, 'Ravi K.', null, sleep)).toBe('unconfirmed');
    expect(sent).toHaveLength(1);
  });
});
