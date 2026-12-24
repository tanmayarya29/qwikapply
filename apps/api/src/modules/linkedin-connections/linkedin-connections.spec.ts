import { describe, expect, it, vi } from 'vitest';
import { companyKeys } from './company-names';
import { NotAConnectionsFile, parseCsv, readConnections } from './connections-file';
import { LinkedInConnectionsService } from './linkedin-connections.service';

const FILE = `\uFEFFNotes:\r
"When exporting your connection data, you may notice that some of the email addresses are missing, for example ""private"" ones."\r
\r
First Name,Last Name,URL,Email Address,Company,Position,Connected On\r
Priya,Shah,https://www.linkedin.com/in/priya-shah-1,priya@home.example,"Acme, Inc.","Engineer, Payments",05 Mar 2024\r
Ravi,Kumar,https://www.linkedin.com/in/ravi?trk=x,,Acme India Pvt. Ltd.,Manager,1 Jan 2025\r
,,,,,,02 Feb 2023\r
Mei,Lin,https://www.linkedin.com/in/mei,,,,03 Apr 2022\r
Evil,Link,https://linkedin.com.evil.example/in/x,,Acme,CEO,03 Apr 2022\r
`;

describe('LinkedIn’s connections file', () => {
  it('reads the table under the notes and leaves email addresses out', () => {
    const people = readConnections(FILE);
    expect(people.map((p) => p.name)).toEqual(['Priya Shah', 'Ravi Kumar', 'Mei Lin']);
    expect(people[0]).toEqual({
      name: 'Priya Shah', profileUrl: 'https://www.linkedin.com/in/priya-shah-1', company: 'Acme, Inc.', position: 'Engineer, Payments',
      connectedOn: new Date('2024-03-05T00:00:00Z'), companyKey: 'acme', companyCore: 'acme',
    });
    expect(people[1].profileUrl).toBe('https://www.linkedin.com/in/ravi');
    expect(JSON.stringify(people)).not.toContain('priya@');
  });
  it('refuses another file', () => {
    expect(() => readConnections('a,b\n1,2')).toThrow(NotAConnectionsFile);
    expect(() => readConnections('')).toThrow(NotAConnectionsFile);
  });
  it('handles line breaks inside quotes', () => {
    expect(parseCsv('a,"b\nc"\n"d ""e""",f')).toEqual([['a', 'b\nc'], ['d "e"', 'f']]);
  });
});

describe('company names', () => {
  const level = (a: string, b: string) => {
    const [x, y] = [companyKeys(a)!, companyKeys(b)!];
    return x.key === y.key ? 'same' : x.core === y.core ? 'possible' : 'different';
  };
  it.each([
    ['Acme', 'Acme, Inc.', 'same'],
    ['Zeta', 'Zeta Pvt. Ltd.', 'same'],
    ['Nestlé S.A.', 'Nestle', 'same'],
    ['The Browser Company', 'Browser Company', 'same'],
    ['Block (Square)', 'Block', 'same'],
    ['Google', 'Google India', 'possible'],
    ['Razorpay', 'Razorpay Software Private Limited', 'possible'],
    ['Booking.com', 'Booking', 'possible'],
    ['Apple', 'Apple Bank', 'different'],
    ['Ramp', 'Rampart', 'different'],
    ['Amazon', 'ex-Amazon', 'different'],
  ])('%s and %s: %s', (a, b, expected) => expect(level(a, b)).toBe(expected));
  it('has nothing to compare in an empty name', () => {
    expect(companyKeys(' - ')).toBeNull();
    expect(companyKeys(null)).toBeNull();
    expect(companyKeys('Global Solutions')!.core).toBe('global');
  });
});

describe('who the user knows', () => {
  function world() {
    const people = readConnections(FILE).filter((p) => p.companyCore).map((p, i) => ({ id: `p${i}`, ...p }));
    const prisma: any = {
      linkedInConnection: {
        groupBy: vi.fn(async () => [{ companyKey: 'acme', companyCore: 'acme', _count: { _all: 1 } }, { companyKey: 'acme india', companyCore: 'acme', _count: { _all: 1 } }]),
        findMany: vi.fn(async () => people),
        deleteMany: vi.fn(async () => ({ count: 0 })),
        createMany: vi.fn(async () => ({ count: 0 })),
        aggregate: vi.fn(async () => ({ _count: { _all: 3 }, _max: { importedAt: new Date() } })),
      },
      connectionAsk: { findMany: vi.fn(async () => []), upsert: vi.fn(), deleteMany: vi.fn() },
      applicationTimeline: { create: vi.fn() },
      jobListing: { findMany: vi.fn(async () => [{ company: { name: 'Acme' } }, { company: { name: 'Other' } }]) },
      $transaction: vi.fn(async (x: any) => (typeof x === 'function' ? x(prisma) : Promise.all(x))),
    };
    const facts = { name: 'Asha Rao', jobTitle: 'Backend Engineer', company: 'Acme', jobUrl: 'https://example.com/job', sharedSkills: ['Go'], applied: true };
    const outreach: any = { factsFor: vi.fn(async () => facts) };
    return { prisma, service: new LinkedInConnectionsService(prisma, outreach, { record: vi.fn() } as any) };
  }
  it('counts people per company, keeping similar names apart', async () => {
    expect(await world().service.companies('u1')).toEqual([{ company: 'Acme', people: 1, possible: 1 }]);
  });
  it('writes to each person by name, and says they work there only when the company is the same', async () => {
    const [same, similar] = await world().service.forApplication('u1', 'a1');
    expect(same).toMatchObject({ name: 'Priya Shah', sameCompany: true, askedAt: null });
    expect(same.message).toMatch(/^Hi Priya,\n\nI’ve applied for the Backend Engineer role at Acme and saw that you work there\. My experience/);
    expect(similar.sameCompany).toBe(false);
    expect(similar.message).toContain('I saw that you’re at Acme India Pvt. Ltd., so I thought you might know the team.');
    expect(similar.message).not.toContain('work there');
  });
  it('records that the user asked, for people of this job only', async () => {
    const w = world();
    expect((await w.service.setAsked('u1', 'a1', 'p0', true)).askedAt).toBeInstanceOf(Date);
    expect(w.prisma.applicationTimeline.create).toHaveBeenCalledTimes(1);
    await expect(w.service.setAsked('u1', 'a1', 'someone', true)).rejects.toThrow('not found');
  });
  it('a wrong file leaves the last upload alone', async () => {
    const w = world();
    await expect(w.service.upload('u1', Buffer.from('nope'))).rejects.toThrow('Connections.csv');
    expect(w.prisma.linkedInConnection.deleteMany).not.toHaveBeenCalled();
    expect(await w.service.upload('u1', Buffer.from(FILE))).toMatchObject({ people: 3 });
  });
});
