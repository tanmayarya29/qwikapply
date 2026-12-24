import 'reflect-metadata';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { openFile, sealFile } from './document-cipher';
import { SaveGovPersonalDto } from './dto/gov-document.dto';
import { inspectFile } from './file-check';
import { detailFor, personalAnswer } from './gov-details';
import { GovDocumentsService } from './gov-documents.service';

/** The smallest thing with a JPEG's markers and size. */
const jpeg = (w: number, h: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xd9]);
const PDF = Buffer.from('%PDF-1.4 made-up certificate');
const UPSC = 'https://upsconline.nic.in/form';

/** Small in-memory stand-ins for the two tables and the file store. */
function setup() {
  const docs: any[] = [];
  const details = new Map<string, any>();
  const files = new Map<string, Buffer>();
  const hit = (r: any, w: any) => Object.entries(w ?? {}).every(([k, v]: any) => (v?.in ? v.in.includes(r[k]) : r[k] === v));
  const prisma: any = {
    govDocument: {
      findMany: vi.fn(async ({ where }: any) => docs.filter((d) => hit(d, where)).reverse()),
      findFirst: vi.fn(async ({ where }: any) => docs.find((d) => hit(d, where)) ?? null),
      count: vi.fn(async ({ where }: any) => docs.filter((d) => hit(d, where)).length),
      create: vi.fn(async ({ data }: any) => (docs.push(data), data)),
      deleteMany: vi.fn(async ({ where }: any) => { for (let i = docs.length; i--; ) if (hit(docs[i], where)) docs.splice(i, 1); }),
    },
    govDetails: {
      findUnique: vi.fn(async ({ where }: any) => details.get(where.userId) ?? null),
      upsert: vi.fn(async ({ where, create, update }: any) => details.set(where.userId, details.has(where.userId) ? { ...details.get(where.userId), ...update } : create)),
      updateMany: vi.fn(async ({ where, data }: any) => { if (details.has(where.userId)) details.set(where.userId, { ...details.get(where.userId), ...data }); }),
    },
  };
  const storage: any = {
    uploadBuffer: vi.fn(async (k: string, b: Buffer) => files.set(k, b)),
    downloadToTempFile: vi.fn(async (k: string) => {
      const p = path.join(os.tmpdir(), `gov-${Math.random().toString(36).slice(2)}`);
      fs.writeFileSync(p, files.get(k)!);
      return { path: p, cleanup: async () => fs.unlinkSync(p) };
    }),
    deleteObjects: vi.fn(async (ks: string[]) => { ks.forEach((k) => files.delete(k)); return 0; }),
  };
  const audit: any = { record: vi.fn() };
  return { docs, details, files, prisma, storage, audit, service: new GovDocumentsService(prisma, storage, new EncryptionService({ get: () => 'ab'.repeat(32) } as any), audit) };
}


describe('file cipher', () => {
  it('opens only with the same owner and record, and only unchanged', () => {
    const { key, sealed } = sealFile(PDF, 'a:1');
    expect(openFile(sealed, key, 'a:1')).toEqual(PDF);
    expect(() => openFile(sealed, key, 'b:1')).toThrow();
    sealed[sealed.length - 1] ^= 1;
    expect(() => openFile(sealed, key, 'a:1')).toThrow();
  });
  it('knows a file by its bytes', () => {
    expect(inspectFile(jpeg(200, 230))).toEqual({ mimeType: 'image/jpeg', width: 200, height: 230 });
    expect(inspectFile(PDF)?.mimeType).toBe('application/pdf');
    expect(inspectFile(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(inspectFile(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBeNull();
  });
});

describe('documents', () => {
  it('stores only encrypted bytes and gives them back to the owner alone', async () => {
    const t = setup();
    const doc = await t.service.upload('u1', { kind: 'class10', name: 'Class 10' }, PDF);
    const [stored] = [...t.files.values()];
    expect(stored.includes(Buffer.from('made-up'))).toBe(false);
    expect((await t.service.read('u1', doc.id)).data).toEqual(PDF);
    await expect(t.service.read('u2', doc.id)).rejects.toThrow('Document not found');
    await expect(t.service.remove('u2', doc.id)).rejects.toThrow('Document not found');
    expect(await t.service.list('u2')).toEqual([]);
  });
  it('does not open a file that was swapped in storage', async () => {
    const t = setup();
    const a = await t.service.upload('u1', { kind: 'class10', name: 'a' }, PDF);
    await t.service.upload('u2', { kind: 'class10', name: 'b' }, PDF);
    const [ka, kb] = [...t.files.keys()];
    t.files.set(ka, t.files.get(kb)!);
    await expect(t.service.read('u1', a.id)).rejects.toThrow();
  });
  it('deletes the row and the file', async () => {
    const t = setup();
    const doc = await t.service.upload('u1', { kind: 'photo', name: 'p' }, jpeg(200, 230));
    await t.service.remove('u1', doc.id);
    expect([t.docs.length, t.files.size]).toEqual([0, 0]);
  });
  it('refuses other file types, and a PDF as a photo', async () => {
    const t = setup();
    await expect(t.service.upload('u1', { kind: 'degree', name: 'x' }, Buffer.from('MZ program'))).rejects.toThrow('JPG or PDF');
    await expect(t.service.upload('u1', { kind: 'photo', name: 'x' }, PDF)).rejects.toThrow('JPG picture');
  });
  it('leaves no file behind when the row cannot be written', async () => {
    const t = setup();
    t.prisma.govDocument.create.mockRejectedValueOnce(new Error('db'));
    await expect(t.service.upload('u1', { kind: 'degree', name: 'x' }, PDF)).rejects.toThrow('db');
    expect(t.files.size).toBe(0);
  });
});

describe('details', () => {
  it('refuses anything outside the list, and stores the rest encrypted', async () => {
    const t = setup();
    for (const k of ['birthDate', 'category', 'aadhaar', 'gender', 'password']) await expect(t.service.saveDetails('u1', { [k]: 'x' })).rejects.toThrow('can’t be saved');
    await t.service.saveDetails('u1', { fatherName: ' Ravi Example ' });
    expect(JSON.stringify(t.details.get('u1'))).not.toContain('Ravi');
    expect(await t.service.details('u1')).toEqual({ fatherName: 'Ravi Example' });
  });
  it.each([
    ["Father's Name (as in class 10 certificate)", 'fatherName'], ['Name of Mother', 'motherName'], ['PIN Code', 'pincode'], ['Class 10 Roll Number', 'class10RollNo'],
    ['Year of passing 12th', 'class12Year'], ['Name of the University', 'degreeUniversity'], ["Candidate's Name", 'fullName'], ['Mobile Number', 'mobile'],
  ])('%s → %s', (label, key) => expect(detailFor(label)).toBe(key));
  it.each(['Enter Captcha', 'Mobile OTP', 'E-mail OTP', 'Password', 'Aadhaar Number', "Father's Occupation", 'Date of Birth', 'Category', 'Gender', 'Class 10 / Class 12 year', 'State of your health', 'I declare that my name is correct', 'Bank name', ''])('never fills %s from details', (label) => expect(detailFor(label)).toBeNull());
});

describe('birth date, category and disability', () => {
  const answers = { consent: true, birthDate: '2001-02-03', category: 'OBC' as const, benchmarkDisability: false };

  it('needs consent, both in the request and in the service', async () => {
    expect(await validate(plainToInstance(SaveGovPersonalDto, { birthDate: '2001-02-03' }))).not.toHaveLength(0);
    expect(await validate(plainToInstance(SaveGovPersonalDto, answers))).toHaveLength(0);
    const t = setup();
    await expect(t.service.savePersonal('u1', { ...answers, consent: false })).rejects.toThrow('Tick the box');
    await expect(t.service.upload('u1', { kind: 'category_certificate', name: 'c' }, PDF)).rejects.toThrow('Turn on');
    expect(await t.service.personalSettings('u1')).toEqual({ allowed: false, birthDate: null, category: null, benchmarkDisability: null });
  });
  it('stores them encrypted, keeps them apart from the other details, and never logs the values', async () => {
    const t = setup();
    await t.service.savePersonal('u1', answers);
    await t.service.saveDetails('u1', {});
    expect(await t.service.personalSettings('u1')).toMatchObject({ allowed: true, category: 'OBC', benchmarkDisability: false });
    expect(JSON.stringify(t.details.get('u1'))).not.toMatch(/OBC|2001-02-03/);
    expect(JSON.stringify(t.audit.record.mock.calls)).not.toMatch(/OBC|2001/);
  });
  it('opting out wipes the answers and the certificates, and nothing else', async () => {
    const t = setup();
    await t.service.savePersonal('u1', answers);
    await t.service.saveDetails('u1', { city: 'Pune' });
    await t.service.upload('u1', { kind: 'disability_certificate', name: 'd' }, PDF);
    await t.service.upload('u1', { kind: 'degree', name: 'x' }, PDF);
    await t.service.forgetPersonal('u1');
    expect(t.details.get('u1')).toMatchObject({ personal: null, personalConsentAt: null });
    expect(t.docs.map((d) => d.kind)).toEqual(['degree']);
    expect(t.files.size).toBe(1);
    expect(await t.service.details('u1')).toEqual({ city: 'Pune' });
  });
  it('rejects an impossible date', async () => {
    await expect(setup().service.savePersonal('u1', { ...answers, birthDate: '2001-02-31' })).rejects.toThrow('birth date');
  });
  it('answers only the exact question', () => {
    const p = { birthDate: '2001-02-03', category: 'OBC' as const, benchmarkDisability: true };
    expect(personalAnswer('Date of Birth (DD/MM/YYYY)', p)).toBe('03/02/2001');
    expect(personalAnswer('Category', p)).toBe('OBC');
    expect(personalAnswer('Are you a person with benchmark disability?', p)).toBe('Yes');
    for (const other of ["Father's date of birth", 'Post category', 'Category of disability', 'Sub category', 'Do you need a scribe?', 'Gender']) expect(personalAnswer(other, p)).toBeNull();
  });
});

describe('helping with a form', () => {
  it('works only on official sites over https', async () => {
    const { service } = setup();
    for (const url of ['https://sarkari.example/form', 'https://upsconline.nic.in.evil.com/', 'http://upsconline.nic.in/', 'https://boards.greenhouse.io/x']) {
      await expect(service.helpWithForm('u1', { url, fields: [] })).rejects.toThrow('official');
      await expect(service.fileForForm('u1', 'x', url)).rejects.toThrow('official');
    }
  });
  it('gives personal answers only after the user opted in', async () => {
    const t = setup();
    const fields = [{ key: 'a', label: 'Category' }, { key: 'b', label: 'Father’s name' }, { key: 'c', label: 'Gender' }];
    await t.service.saveDetails('u1', { fatherName: 'Ravi Example' });
    const values = async () => (await t.service.helpWithForm('u1', { url: UPSC, fields })).answers.map((a) => a.value);
    expect(await values()).toEqual([null, 'Ravi Example', null]);
    await t.service.savePersonal('u1', { consent: true, category: 'SC' });
    expect(await values()).toEqual(['SC', 'Ravi Example', null]);
  });
  it('offers the photo made for this site, and never an identity card or declaration', async () => {
    const t = setup();
    const right = await t.service.upload('u1', { kind: 'photo', name: 'upsc', preset: 'upsc-photo' }, jpeg(400, 500));
    await t.service.upload('u1', { kind: 'photo', name: 'ibps', preset: 'ibps-photo' }, jpeg(200, 230));
    const id = await t.service.upload('u1', { kind: 'id_card', name: 'id' }, PDF);
    await t.service.upload('u1', { kind: 'declaration', name: 'd' }, jpeg(800, 400));
    const { files } = await t.service.helpWithForm('u1', { url: UPSC, fields: [] });
    expect(files).toEqual([{ id: right.id, kind: 'photo', fileName: 'photo.jpg', mimeType: 'image/jpeg', fits: true }]);
    await expect(t.service.fileForForm('u1', id.id, UPSC)).rejects.toThrow('yourself');
    await expect(t.service.fileForForm('u2', right.id, UPSC)).rejects.toThrow('not found');
  });
});
