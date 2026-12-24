import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { isUserOnly } from '../../common/form-rules/user-only';
import { AuditAction, AuditService } from '../audit/audit.service';
import { checkLink } from '../gov-jobs/official-sites';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { openFile, sealFile } from './document-cipher';
import type { GovDocumentDto, GovFormDto, GovFormFileDto, GovFormHelpDto, GovPersonalDto, SaveGovPersonalDto, UploadGovDocumentDto } from './dto/gov-document.dto';
import { inspectFile } from './file-check';
import { DETAIL_KEYS, Details, detailFor, Personal, personalAnswer } from './gov-details';

export const MAX_FILE = 5 * 1024 * 1024;
const MAX_FILES = 40;
const IMAGE_KINDS = ['photo', 'signature', 'thumb', 'declaration'];
/** What the extension may attach. An identity card or a declaration is always the user's to add. */
const ATTACHABLE = ['photo', 'signature', 'thumb', 'class10', 'class12', 'degree', 'marksheet', 'category_certificate', 'disability_certificate'];
/** These say as much as the answers themselves, so they need the same opt-in and go with it. */
const PERSONAL_KINDS = ['category_certificate', 'disability_certificate'];
/** The file names UPSC's upload instructions ask for. */
const UPSC_NAMES: Record<string, string> = { photo: 'photo', signature: 'signature', class10: 'board_certificate', degree: 'bachelor_certificate', marksheet: 'bachelor_marksheet', category_certificate: 'caste_certificate', disability_certificate: 'disability_certificate' };

const PUBLIC = { id: true, kind: true, name: true, preset: true, mimeType: true, size: true, width: true, height: true, createdAt: true } as const;
const about = (userId: string, id: string) => `gov-document:${userId}:${id}`;

/**
 * Documents and details for government forms. Files are encrypted before they reach storage and only ever leave through
 * here, to their owner. Nothing in this module calls an AI service, and nothing here may be passed to one.
 */
@Injectable()
export class GovDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
  ) {}

  list(userId: string): Promise<GovDocumentDto[]> {
    return this.prisma.govDocument.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, select: PUBLIC });
  }

  async upload(userId: string, dto: UploadGovDocumentDto, file: Buffer | undefined): Promise<GovDocumentDto> {
    const facts = file?.length ? inspectFile(file) : null;
    if (!file || !facts) throw new BadRequestException('Choose a JPG or PDF file.');
    if (file.length > MAX_FILE) throw new BadRequestException('Files can be up to 5 MB.');
    if (IMAGE_KINDS.includes(dto.kind) && facts.mimeType !== 'image/jpeg') throw new BadRequestException('This one has to be a JPG picture.');
    if (PERSONAL_KINDS.includes(dto.kind) && !(await this.personal(userId))) {
      throw new ForbiddenException('Turn on saving category, disability and birth date first.');
    }
    if ((await this.prisma.govDocument.count({ where: { userId } })) >= MAX_FILES) throw new BadRequestException(`You can keep up to ${MAX_FILES} files. Delete one first.`);

    const id = randomUUID();
    const objectKey = `gov-documents/${userId}/${id}`;
    const { key, sealed } = sealFile(file, about(userId, id));
    await this.storage.uploadBuffer(objectKey, sealed, 'application/octet-stream');
    try {
      const row = await this.prisma.govDocument.create({
        data: { id, userId, kind: dto.kind, name: dto.name.trim(), preset: dto.preset ?? null, ...facts, size: file.length, objectKey, wrappedKey: this.encryption.encrypt(key.toString('base64')) },
        select: PUBLIC,
      });
      await this.audit.record({ userId, actor: userId, action: AuditAction.GovDocumentAdded, target: id, meta: { kind: dto.kind } });
      return row;
    } catch (err) {
      await this.storage.deleteObjects([objectKey]);
      throw err;
    }
  }

  async read(userId: string, id: string): Promise<{ data: Buffer; mimeType: string; kind: string; name: string }> {
    const row = await this.prisma.govDocument.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('Document not found');
    const tmp = await this.storage.downloadToTempFile(row.objectKey); // still encrypted on disk
    try {
      const data = openFile(await fs.promises.readFile(tmp.path), Buffer.from(this.encryption.decrypt(row.wrappedKey), 'base64'), about(userId, id));
      return { data, mimeType: row.mimeType, kind: row.kind, name: row.name };
    } finally {
      await tmp.cleanup();
    }
  }

  /** The key goes first: from then on the stored file cannot be opened, even if removing it fails. */
  async remove(userId: string, id: string): Promise<void> {
    const row = await this.prisma.govDocument.findFirst({ where: { id, userId }, select: { objectKey: true, kind: true } });
    if (!row) throw new NotFoundException('Document not found');
    await this.prisma.govDocument.deleteMany({ where: { id, userId } });
    await this.storage.deleteObjects([row.objectKey]);
    await this.audit.record({ userId, actor: userId, action: AuditAction.GovDocumentDeleted, target: id, meta: { kind: row.kind } });
  }

  // ---------------------------------------------------------------- details

  async details(userId: string): Promise<Details> {
    const row = await this.prisma.govDetails.findUnique({ where: { userId } });
    return row?.data ? this.encryption.decryptJson<Details>(row.data) : {};
  }

  async saveDetails(userId: string, input: Record<string, unknown>): Promise<Details> {
    const unknown = Object.keys(input).filter((k) => !(DETAIL_KEYS as readonly string[]).includes(k));
    if (unknown.length) throw new BadRequestException(`These can’t be saved: ${unknown.slice(0, 5).join(', ')}`);
    const clean: Details = {};
    for (const k of DETAIL_KEYS) {
      const v = input[k];
      if (v === undefined || v === null) continue;
      if (typeof v !== 'string' || v.length > 300) throw new BadRequestException(`Check the value of ${k}`);
      if (v.trim()) clean[k] = v.trim();
    }
    const data = Object.keys(clean).length ? this.encryption.encryptJson(clean) : null;
    await this.prisma.govDetails.upsert({ where: { userId }, create: { userId, data }, update: { data } });
    return clean;
  }

  // ---------------------------------------------------------------- birth date, category, disability (opt-in)

  /** Null unless the user opted in. */
  private async personal(userId: string): Promise<Personal | null> {
    const row = await this.prisma.govDetails.findUnique({ where: { userId } });
    if (!row?.personalConsentAt) return null;
    return row.personal ? this.encryption.decryptJson<Personal>(row.personal) : {};
  }

  async personalSettings(userId: string): Promise<GovPersonalDto> {
    const p = await this.personal(userId);
    return { allowed: !!p, birthDate: p?.birthDate ?? null, category: p?.category ?? null, benchmarkDisability: p?.benchmarkDisability ?? null };
  }

  async savePersonal(userId: string, dto: SaveGovPersonalDto): Promise<GovPersonalDto> {
    if (dto.consent !== true) throw new BadRequestException('Tick the box to save these.');
    const born = dto.birthDate ? new Date(`${dto.birthDate}T00:00:00Z`) : null;
    if (born && (Number.isNaN(born.getTime()) || born.toISOString().slice(0, 10) !== dto.birthDate || born > new Date() || born.getUTCFullYear() < 1920)) {
      throw new BadRequestException('Check the birth date.');
    }
    const personal = this.encryption.encryptJson({ birthDate: dto.birthDate, category: dto.category, benchmarkDisability: dto.benchmarkDisability } satisfies Personal);
    const before = await this.personal(userId);
    const consent = before ? {} : { personalConsentAt: new Date() };
    await this.prisma.govDetails.upsert({ where: { userId }, create: { userId, personal, personalConsentAt: new Date() }, update: { personal, ...consent } });
    if (!before) await this.audit.record({ userId, actor: userId, action: AuditAction.GovPersonalAllowed });
    return this.personalSettings(userId);
  }

  /** Opting out wipes the answers and the certificates that would show the same thing. */
  async forgetPersonal(userId: string): Promise<void> {
    await this.prisma.govDetails.updateMany({ where: { userId }, data: { personal: null, personalConsentAt: null } });
    const where = { userId, kind: { in: PERSONAL_KINDS } };
    const files = await this.prisma.govDocument.findMany({ where, select: { objectKey: true } });
    await this.prisma.govDocument.deleteMany({ where });
    if (files.length) await this.storage.deleteObjects(files.map((f) => f.objectKey));
    await this.audit.record({ userId, actor: userId, action: AuditAction.GovPersonalForgotten, meta: { files: files.length } });
  }

  // ---------------------------------------------------------------- filling an official form

  /** Answers and files for the form the user has open. Refused anywhere but on an official recruiter's site. */
  async helpWithForm(userId: string, dto: GovFormDto): Promise<GovFormHelpDto> {
    const host = officialHost(dto.url);
    const details = await this.details(userId);
    const personal = await this.personal(userId);
    const answers = dto.fields.map((f) => {
      const detail = detailFor(f.label, f.key);
      return { key: f.key, value: (detail && details[detail]) || (personal && personalAnswer(f.label, personal)) || null, userOnly: isUserOnly(f.label, f.key) };
    });
    const family = siteFamily(host);
    const files: GovFormFileDto[] = [];
    for (const doc of await this.list(userId)) {
      if (!ATTACHABLE.includes(doc.kind)) continue;
      const fits = !!family && !!doc.preset?.startsWith(`${family}-`);
      // Where the site's own size rules are known, a picture made for another site would only be rejected.
      if (family && !fits && ['photo', 'signature', 'thumb'].includes(doc.kind)) continue;
      const base = (family === 'upsc' && UPSC_NAMES[doc.kind]) || doc.kind;
      const entry = { id: doc.id, kind: doc.kind, fileName: `${base}.${doc.mimeType === 'image/jpeg' ? 'jpg' : 'pdf'}`, mimeType: doc.mimeType, fits };
      if (!files.some((f) => f.kind === doc.kind)) files.push(entry); // the list is newest first
    }
    return { answers, files };
  }

  async fileForForm(userId: string, id: string, url: string) {
    const host = officialHost(url);
    const doc = await this.read(userId, id);
    if (!ATTACHABLE.includes(doc.kind)) throw new ForbiddenException('Add this file on the site yourself.');
    await this.audit.record({ userId, actor: userId, action: AuditAction.GovDocumentUsed, target: id, meta: { kind: doc.kind, site: host } });
    return doc;
  }
}

export function officialHost(url: string): string {
  const check = checkLink(url);
  if (!check.official || !/^https:/i.test(url)) throw new ForbiddenException('This only works on official recruitment sites.');
  return check.host;
}

/** Whose photo and signature rules a site follows, where we have read them. */
function siteFamily(host: string): 'upsc' | 'ibps' | null {
  if (/(^|\.)(upsc|upsconline)\.(gov|nic)\.in$/.test(host)) return 'upsc';
  return /(^|\.)ibps\.in$/.test(host) ? 'ibps' : null;
}
