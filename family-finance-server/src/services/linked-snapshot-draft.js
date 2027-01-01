const Decimal = require('decimal.js');
const { amount } = require('./savings-validation');

function monthEnd(month) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

async function deriveBalance(db, { accountId, assetTypeId, month, delta }) {
  const start = new Date(month + '-01T00:00:00Z');
  const openingDate = new Date(start.getTime() - 86400000);
  const [opening, recorded] = await Promise.all([
    db.financeAssetSnapshot.findMany({
      where: { accountId, assetTypeId, snapshotDate: openingDate },
      take: 2,
      select: { id: true, calculatedAmount: true, updatedAt: true },
    }),
    db.financeAssetSnapshot.findFirst({
      where: { accountId, assetTypeId, snapshotDate: { gte: start, lte: new Date(monthEnd(month)) } },
      select: { id: true },
    }),
  ]);
  if (recorded) return { reason: '本月已有余额快照，请填写实际余额' };
  if (opening.length !== 1) return { reason: '缺少可用的上月末余额快照，请填写实际余额' };
  const base = opening[0];
  const balance = new Decimal(base.calculatedAmount).plus(delta);
  if (balance.lt(0) || balance.gte('10000000000000000')) return { reason: '推算余额超出有效范围，请填写实际余额' };
  return {
    amount: balance.toFixed(2),
    baselineId: String(base.id),
    baselineUpdatedAt: base.updatedAt.toISOString(),
    note: openingDate.toISOString().slice(0, 10) + ' 余额 ¥' + base.calculatedAmount +
      (delta.startsWith('-') ? ' − ¥' + delta.slice(1) : ' + ¥' + delta) + '，请核对实际余额',
  };
}

async function fillMonthlyDrafts(db, rows, month, plans) {
  const bindings = new Map(plans.filter(plan => plan.linkedAccountId).map(plan => [String(plan.id), plan]));
  const normalized = rows.map(row => {
    const binding = bindings.get(row.planId);
    const draft = { ...row, date: row.date || monthEnd(month), defaultedDate: !row.date };
    if (!binding || row.kind === 'TRANSFER') return draft;

    const accountId = String(binding.linkedAccountId);
    if (row.accountId && row.accountId !== accountId) return draft;
    return {
      ...draft, kind: 'SNAPSHOT', accountId, contributorId: '', assetTypeId: String(binding.linkedAssetTypeId),
      amount: row.kind === 'SNAPSHOT' ? row.amount : '',
      ...(row.kind === 'DEPOSIT' || row.kind === 'WITHDRAW' ? { movement: row } : {}),
    };
  });
  const snapshotCounts = new Map();
  const unspecified = new Set();
  const snapshotKey = row => [row.accountId, row.assetTypeId].join('/');
  for (const row of normalized) {
    if (row.kind !== 'SNAPSHOT') continue;
    if (!row.assetTypeId) unspecified.add(row.accountId);
    const key = snapshotKey(row);
    snapshotCounts.set(key, (snapshotCounts.get(key) || 0) + 1);
  }
  return Promise.all(normalized.map(async ({ movement, ...draft }) => {
    if (!movement) return draft;
    if (unspecified.has(draft.accountId) || snapshotCounts.get(snapshotKey(draft)) > 1) {
      return { ...draft, note: '同一账户有重复或未分类的变动，请核对并填写该用途的实际余额。' };
    }
    let delta;
    try {
      delta = (movement.kind === 'WITHDRAW' ? '-' : '') + amount(movement.amount);
    } catch {
      return { ...draft, note: '变动金额不明确，请填写实际余额。' };
    }
    const result = await deriveBalance(db, {
      accountId: BigInt(draft.accountId), assetTypeId: BigInt(draft.assetTypeId), month, delta,
    });
    if (!result.amount) return { ...draft, note: result.reason + '。' };
    return {
      ...draft, amount: result.amount, calculationNote: result.note,
      derivation: { delta, baselineId: result.baselineId, baselineUpdatedAt: result.baselineUpdatedAt },
    };
  }));
}

module.exports = { deriveBalance, fillMonthlyDrafts };
