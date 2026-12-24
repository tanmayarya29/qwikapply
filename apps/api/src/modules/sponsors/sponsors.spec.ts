import { afterEach, describe, expect, it, vi } from 'vitest';
import { employerKey, employerKeys } from './employer-name';
import { parseDutchRegister, parseUkRegister } from './sponsor-lists';
import { SponsorsService } from './sponsors.service';

const http = vi.hoisted(() => ({ atsFetchText: vi.fn(), atsFetchJson: vi.fn() }));
vi.mock('../ats/ats-http', () => http);
afterEach(() => vi.clearAllMocks());

const CSV_URL = 'https://assets.publishing.service.gov.uk/media/1/list.csv';
const filler = (n: number) => Array.from({ length: n }, (_, i) => `Filler ${i} Ltd,Leeds,,Worker (A rating),Skilled Worker`);
const ukCsv = (...rows: string[]) => ['Organisation Name,Town/City,County,Type & Rating,Route', ...rows, ...filler(5000)].join('\r\n');
const nlHtml = (...names: string[]) =>
  `<table><tr><th>Organisation</th><th>KVK</th></tr>${[...names, ...Array.from({ length: 5000 }, (_, i) => `Vuller ${i} B.V.`)].map((n) => `<tr><th>${n}</th><td>1</td></tr>`).join('')}</table>`;

describe('employer names', () => {
  it('drops legal words and branches, and nothing else', () => {
    expect(employerKey('Databricks UK Limited')).toBe(employerKey('DATABRICKS, INC.'));
    expect(employerKey('CONTENTFUL (UK) LIMITED')).toBe('contentful');
    expect(employerKey('Mollie B.V.')).toBe('mollie');
    expect(employerKey('Toast (Mail Order) Limited')).not.toBe('toast');
    expect(employerKey('Harvey & London Limited')).not.toBe('harvey');
    expect(employerKey('Linear Investments Limited')).not.toBe('linear');
    expect(employerKeys('Roofoods Ltd t/a Deliveroo')).toEqual(['roofoods', 'deliveroo']);
  });
});

describe('registers', () => {
  it('reads quoted names and only the Skilled Worker route', () => {
    const csv = 'Organisation Name,Town/City,County,Type & Rating,Route\n"Smith, Jones ""& Co""",Leeds,,Worker (A rating),Skilled Worker\nChoir,York,,Temporary Worker (A rating),Creative Worker';
    expect(parseUkRegister(csv)).toEqual(['Smith, Jones "& Co"']);
  });
  it('reads the Dutch table', () => {
    expect(parseDutchRegister(nlHtml('Adyen N.V.')).slice(0, 2)).toEqual(['Adyen N.V.', 'Vuller 0 B.V.']);
  });
});

function setup(companies: any[]) {
  const prisma: any = { company: { findMany: vi.fn(async () => companies), update: vi.fn(async () => ({})) } };
  return { prisma, svc: new SponsorsService(prisma, {} as any) };
}
const serve = (csv: string | Error, html = nlHtml('Adyen N.V.')) => {
  http.atsFetchJson.mockResolvedValue({ details: { attachments: [{ url: CSV_URL }] } });
  http.atsFetchText.mockImplementation(async (url: string) => {
    if (url !== CSV_URL) return html;
    if (csv instanceof Error) throw csv;
    return csv;
  });
};

describe('SponsorsService.checkAll', () => {
  it('stores the exact list entry, uses the checked longer name, and skips known namesakes', async () => {
    serve(ukCsv('Monzo Bank Ltd,London,,Worker (A rating),Skilled Worker', 'EMA Europe Limited,London,,Worker (A rating),Skilled Worker'));
    const { svc, prisma } = setup([
      { id: 'monzo', name: 'Monzo', sponsorRecords: [] },
      { id: 'ema', name: 'Ema', sponsorRecords: [] },
      { id: 'adyen', name: 'Adyen', sponsorRecords: [{ country: 'canada', employer: 'Old' }] },
    ]);
    await svc.checkAll();
    const saved = Object.fromEntries(prisma.company.update.mock.calls.map(([a]: any) => [a.where.id, a.data]));
    expect(saved.monzo).toEqual({ sponsorRecords: [{ country: 'united kingdom', employer: 'Monzo Bank Ltd' }], sponsorCountries: ['united kingdom'] });
    expect(saved.ema).toBeUndefined();
    expect(saved.adyen.sponsorCountries).toEqual(['netherlands', 'united states']);
  });

  it('keeps the last result of a list it cannot read, and reports the failure', async () => {
    serve(new Error('HTTP 503'));
    const old = [{ country: 'united kingdom', employer: 'Monzo Bank Ltd' }];
    const { svc, prisma } = setup([{ id: 'monzo', name: 'Monzo', sponsorRecords: old }]);
    await expect(svc.checkAll()).rejects.toThrow('united kingdom: HTTP 503');
    expect(prisma.company.update).not.toHaveBeenCalled();
  });

  it('treats a suddenly tiny list as a broken page', async () => {
    serve('Organisation Name,Town/City,County,Type & Rating,Route\n');
    const { svc } = setup([]);
    await expect(svc.checkAll()).rejects.toThrow('united kingdom: only 0 names');
  });
});
