import { describe, it, expect, vi } from 'vitest';
import { ScraperService } from './scraper.service';

const quote = vi.hoisted(() => vi.fn());
vi.mock('yahoo-finance2', () => ({ default: { quote } }));

function build(company: any) {
  const prisma: any = { company: { findUnique: vi.fn(async () => company), update: vi.fn(async () => ({})) } };
  const llm: any = { generateJSON: vi.fn() };
  return { svc: new ScraperService(prisma, llm, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any), prisma, llm };
}

describe('enrichCompany saves only facts that have a source', () => {
  it('saves nothing, and asks no AI, when there is no ticker on record', async () => {
    const t = build({ id: 'c1', name: 'Acme', stockTicker: null });
    expect(await t.svc.enrichCompany('c1')).toBe(false);
    expect(t.prisma.company.update).not.toHaveBeenCalled();
    expect(t.llm.generateJSON).not.toHaveBeenCalled();
  });

  it('saves the share price and nothing else', async () => {
    quote.mockResolvedValue({ regularMarketPrice: 12.5, marketCap: 9e12 });
    const t = build({ id: 'c1', name: 'Acme', stockTicker: 'ACME' });
    expect(await t.svc.enrichCompany('c1')).toBe(true);
    expect(t.prisma.company.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { stockPrice: 12.5 } });
  });
});
