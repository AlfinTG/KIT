import { badRequest } from '../../lib/errors.js';
import { prisma } from '../../db.js';
import { unvoidTransaction, updateTransaction, voidTransaction, type TxnSnapshot } from './service.js';

/** The subset of a ChangeLog row the finance undo path needs. */
export interface FinanceLogRow {
  action: string;
  beforeJson: string | null;
  afterJson: string | null;
}

function parse(json: string | null): TxnSnapshot | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as TxnSnapshot;
  } catch {
    return null;
  }
}

const label = (snapshot: TxnSnapshot): string => {
  const amount = (snapshot.amountMinor / 100).toFixed(2);
  const what = snapshot.merchant ?? snapshot.note ?? snapshot.type;
  return `${snapshot.type} of ${amount} ${snapshot.currency}${what ? ` (${what})` : ''}`;
};

/**
 * Reverts a finance ChangeLog entry. Each case uses the same inverse operation
 * the service exposes, so a reverted balance is identical to one that never had
 * the transaction at all.
 */
export async function undoFinanceChange(userId: string, log: FinanceLogRow): Promise<string> {
  const before = parse(log.beforeJson);
  const after = parse(log.afterJson);

  switch (log.action) {
    case 'finance.create': {
      if (!after) throw badRequest('That entry cannot be undone: the original transaction was not recorded');
      await voidTransaction(userId, after.id, { silent: true });
      return `Removed the ${label(after)}`;
    }
    case 'finance.void': {
      if (!after) throw badRequest('That entry cannot be undone: the transaction is missing');
      await unvoidTransaction(userId, after.id);
      return `Restored the ${label(after)}`;
    }
    case 'finance.update': {
      if (!before || !after) throw badRequest('That entry cannot be undone: the previous version is missing');
      await updateTransaction(userId, after.id, {
        accountId: before.accountId,
        amountMinor: before.amountMinor,
        categoryId: before.categoryId,
        merchant: before.merchant,
        note: before.note,
        occurredAtUtc: new Date(before.occurredAtUtc),
      }, { silent: true });
      return `Restored the ${label(after)} to ${label(before)}`;
    }
    case 'finance.balance': {
      if (!before) throw badRequest('That entry cannot be undone: the previous balance is missing');
      const snapshot = JSON.parse(JSON.stringify(before)) as {
        accountId?: string;
        balanceMinor: number;
        openingBalanceMinor: number;
      };
      if (!snapshot.accountId) throw badRequest('That entry cannot be undone: the account is unknown');
      await prisma.account.update({
        where: { id: snapshot.accountId },
        data: { balanceMinor: snapshot.balanceMinor, openingBalanceMinor: snapshot.openingBalanceMinor },
      });
      return `Restored the balance to ${(snapshot.balanceMinor / 100).toFixed(2)}`;
    }
    default:
      throw badRequest(`Unknown finance action: ${log.action}`);
  }
}
