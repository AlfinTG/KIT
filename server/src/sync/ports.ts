/**
 * Storage port for sync. Deliberately free of React, expo and Prisma so the
 * engine can be exercised in Node against a real database.
 */
export interface SyncItemRow {
  id: string;
  userId: string;
  title: string;
  startUtc: string | null;
  endUtc: string | null;
  status: string;
  /** Client-visible modification time, ISO 8601 UTC */
  updatedAt: string;
  /** Set instead of physically deleting, so a delete can lose or win LWW */
  deletedAt: string | null;
  /** Monotonic server sequence; null until the server has accepted the row */
  syncSeq: number | null;
}

export interface SyncStore {
  upsertItem(row: SyncItemRow): Promise<void>;
  getItem(id: string): Promise<SyncItemRow | null>;
  listItems(userId: string): Promise<SyncItemRow[]>;
  /** Rows with syncSeq strictly greater than `seq`, ordered by syncSeq. */
  itemsSince(userId: string, seq: number): Promise<SyncItemRow[]>;
  getCursor(userId: string): Promise<number>;
  setCursor(userId: string, seq: number): Promise<void>;
  /** Highest sequence the store has ever handed out or seen. */
  maxSeq(userId: string): Promise<number>;
  close(): Promise<void>;
}
