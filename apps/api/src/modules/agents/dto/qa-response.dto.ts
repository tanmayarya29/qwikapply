export class QAEntryDto {
  id: string;
  userId: string;
  question: string;
  answer: string;
  category: string;
  /** user (you typed it), ai, resume, or pending_review (needs your check). */
  source: string;
  usageCount: number;
  lastUsedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class DeletedDto {
  deleted: boolean;
}
