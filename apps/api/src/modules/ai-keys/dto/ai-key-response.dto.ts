export class AiKeyDto {
  provider: string;
  /** Last 4 characters of the key. The key itself is never returned. */
  hint: string;
  createdAt: Date;
  updatedAt: Date;
}

export class AiKeyDeletedDto {
  deleted: boolean;
}
