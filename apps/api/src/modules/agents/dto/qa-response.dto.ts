export class QAEntryDto {
  id: string;
  userId: string;
  question: string;
  answer: string;
  category: string;
  /** user (you typed it), ai, resume, or pending_review (needs your check). */
  source: string;
  /** Says too little for what is asked, so no form uses it until it is longer. */
  tooShort: boolean;
  usageCount: number;
  lastUsedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class DeletedDto {
  deleted: boolean;
}
