import { readFileSync, mkdtempSync, copyFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';
import { ResumesService } from './resumes.service';

const PDF = join(__dirname, '__fixtures__', 'hidden-links.pdf');

function setup(row: any, ai: () => Promise<unknown> = async () => { throw new Error('no provider'); }) {
  let stored = row;
  const prisma: any = { resume: {
    findFirst: vi.fn(async ({ where }: any) => (stored && where.userId === stored.userId ? stored : null)),
    create: vi.fn(async ({ data }: any) => (stored = { id: 'r1', ...data })),
    update: vi.fn(async ({ data }: any) => (stored = { ...stored, ...data })),
  } };
  const path = join(mkdtempSync(join(tmpdir(), 'resume-')), 'original.pdf');
  copyFileSync(PDF, path);
  const storage: any = { uploadBuffer: vi.fn(), downloadToTempFile: vi.fn(async () => ({ path, cleanup: vi.fn() })) };
  const llm: any = { generateJSON: vi.fn(ai) };
  return { svc: new ResumesService(prisma, llm, storage, {} as any), storage, llm };
}
const upload = (buffer: Buffer, name = 'cv.pdf', mimetype = 'application/pdf') => ({ buffer, originalname: name, mimetype }) as any;

describe('ResumesService reading', () => {
  it('fills the resume by rules when no AI is available', async () => {
    const r: any = await setup(null).svc.uploadAndParse('u1', upload(readFileSync(PDF)));
    expect(r.contentJson._parseStatus).toBe('rules');
    expect(r.contentJson.personalInfo).toMatchObject({ name: 'Kiran Deshmukh', github: 'https://github.com/kiran-example' });
  });

  it('gives the AI the hidden link addresses', async () => {
    const { svc, llm } = setup(null, async () => ({ personalInfo: { name: 'Kiran Deshmukh' } }));
    const r: any = await svc.uploadAndParse('u1', upload(readFileSync(PDF)));
    expect(llm.generateJSON.mock.calls[0][2]).toContain('https://www.linkedin.com/in/kiran-example-1a2b3');
    expect(r.contentJson._parseStatus).toBe('completed');
    expect(r.contentJson.experience).toHaveLength(2);
  });

  it('says what is wrong with a broken or picture-only file', async () => {
    const { svc } = setup(null);
    await expect(svc.uploadAndParse('u1', upload(Buffer.from('not a pdf')))).rejects.toThrow(/could not open/);
    await expect(svc.uploadAndParse('u1', upload(Buffer.from(' '), 'cv.txt', 'text/plain'))).rejects.toThrow(/no text/);
  });

  it('reads the stored file again, not the old text, and keeps the user\'s edits', async () => {
    const row = { id: 'r1', userId: 'u1', type: 'master', fileUrl: 'resumes/u1/r1/original.pdf', rawText: 'KiranDeshmukh', contentJson: { personalInfo: { name: 'Kiran D.', linkedin: null }, _lastEdited: '2026-01-01' } };
    const r: any = await setup(row).svc.reread('u1', 'r1');
    expect(r.contentJson.personalInfo).toMatchObject({ name: 'Kiran D.', linkedin: 'https://www.linkedin.com/in/kiran-example-1a2b3' });
    expect(r.contentJson.experience).toHaveLength(2);
    await expect(setup(row).svc.reread('someone-else', 'r1')).rejects.toThrow(/not found/);
  });
});
