const Decimal = require('decimal.js');
const { fail, id } = require('./savings-validation');
const { balanceByAccount, digest } = require('./monthly-update');

function latestSnapshot(db, accountId, assetTypeId) {
  return db.financeAssetSnapshot.findFirst({
    where: { accountId, assetTypeId },
    orderBy: [{ snapshotDate: 'desc' }, { id: 'desc' }],
    select: { id: true, snapshotDate: true, calculatedAmount: true, updatedAt: true },
  });
}

function progress(saved, target) {
  return {
    saved: saved?.toFixed(2) ?? null,
    remaining: saved ? Decimal.max(new Decimal(target).minus(saved), 0).toFixed(2) : null,
    percent: saved ? saved.div(target).times(100).toFixed(1) : null,
  };
}

function snapshotAmount(snapshot) {
  return snapshot && Decimal.max(new Decimal(snapshot.calculatedAmount), 0);
}

async function bindingData(db, input, switchingPlanId) {
  const accountId = id(input.linkedAccountId, '专用账户');
  const assetTypeId = id(input.linkedAssetTypeId, '资产类型');
  const [account, type, existing, allocations] = await Promise.all([
    db.financeAccount.findUnique({ where: { id: accountId } }),
    db.financeAssetType.findUnique({ where: { id: assetTypeId } }),
    db.financeSavingsPlan.findUnique({
      where: { linkedAccountId_linkedAssetTypeId: { linkedAccountId: accountId, linkedAssetTypeId: assetTypeId } },
    }),
    db.financeSavingsEntry.findMany({
      where: {
        plan: { linkedAccountId: null },
        ...(switchingPlanId ? { planId: { not: switchingPlanId } } : {}),
        OR: [{ accountId }, { destinationAccountId: accountId }],
      },
    }),
  ]);
  if (!account?.enabled) fail('请选择已启用的专用账户');
  if (!type?.enabled || type.direction !== 'ASSET') fail('请选择已启用的资产类目');
  if (existing) fail('该账户的这一资产类型已绑定其他计划，请选不同的资产类型', 409);
  if (balanceByAccount(allocations).get(accountId)?.gt(0)) {
    fail('该账户仍有其他手动计划的分配金额，请先处理后再绑定', 409);
  }
  return { linkedAccountId: accountId, linkedAssetTypeId: assetTypeId };
}

async function reviewSwitch(db, plan, input) {
  const binding = await bindingData(db, input, plan.id);
  const [history, snapshot] = await Promise.all([
    db.financeSavingsEntry.findMany({ where: { planId: plan.id }, orderBy: { id: 'asc' } }),
    latestSnapshot(db, binding.linkedAccountId, binding.linkedAssetTypeId),
  ]);
  const manualSaved = [...balanceByAccount(history).values()]
    .reduce((sum, value) => sum.plus(value), new Decimal(0));
  return {
    binding,
    original: progress(manualSaved, plan.targetAmount),
    linked: progress(snapshotAmount(snapshot), plan.targetAmount),
    snapshotDate: snapshot?.snapshotDate ?? null,
    signature: digest({ plan, binding, history, snapshot }),
  };
}

module.exports = { bindingData, latestSnapshot, progress, snapshotAmount, reviewSwitch };
