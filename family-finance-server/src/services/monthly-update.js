const Decimal = require('decimal.js');
const { createHash } = require('node:crypto');
const { fail, date, amount, id } = require('./savings-validation');
const { deriveBalance } = require('./linked-snapshot-draft');

function day(value) {
  return value.toISOString().slice(0, 10);
}

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value, (_key, field) =>
    typeof field === 'bigint' ? String(field) : field,
  )).digest('hex');
}

function movements(entry) {
  const value = new Decimal(entry.amount);
  if (entry.kind === 'TRANSFER') {
    return [[entry.accountId, value.negated()], [entry.destinationAccountId, value]];
  }
  return [[entry.accountId, entry.kind === 'DEPOSIT' ? value : value.negated()]];
}

function balanceByAccount(entries) {
  const balances = new Map();
  for (const entry of entries) {
    for (const [accountId, delta] of movements(entry)) {
      balances.set(accountId, (balances.get(accountId) || new Decimal(0)).plus(delta));
    }
  }
  return balances;
}

function netContributions(entries) {
  if (!entries.some(entry => entry.contributorId != null || entry.jointContribution)) return [];
  const totals = new Map();
  for (const entry of entries) {
    if (entry.kind !== 'DEPOSIT' && entry.kind !== 'WITHDRAW') continue;
    const contributorId = entry.jointContribution ? 'shared' : entry.contributorId ?? null;
    const amount = new Decimal(entry.amount);
    const change = entry.kind === 'DEPOSIT' ? amount : amount.negated();
    totals.set(contributorId, (totals.get(contributorId) || new Decimal(0)).plus(change));
  }
  return [...totals].map(([contributorId, value]) => ({ contributorId, amount: value.toFixed(2) }));
}

async function catalog(db) {
  const [plans, accounts, assetTypes, contributors] = await Promise.all([
    db.financeSavingsPlan.findMany({
      orderBy: { id: 'asc' },
      include: { linkedAssetType: { select: { name: true } } },
    }),
    db.financeAccount.findMany({
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
      select: {
        id: true, name: true, enabled: true, ownerId: true, defaultAssetTypeId: true,
        owner: { select: { name: true, displayName: true } },
      },
    }),
    db.financeAssetType.findMany({
      where: { enabled: true }, orderBy: [{ sort: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, direction: true },
    }),
    db.financeOwner.findMany({
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, displayName: true, enabled: true },
    }),
  ]);
  return { plans, accounts, assetTypes, contributors };
}

async function prepare(db, input, month) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail('请选择月份');
  if (!Array.isArray(input) || input.length < 1 || input.length > 30) fail('请添加 1 到 30 条记录');
  const { plans, accounts, assetTypes, contributors } = await catalog(db);
  const accountMap = new Map(accounts.map(account => [account.id, account]));
  const typeMap = new Map(assetTypes.map(type => [type.id, type]));
  const planMap = new Map(plans.map(plan => [plan.id, plan]));
  const enabledContributors = new Set(contributors.filter(owner => owner.enabled).map(owner => owner.id));
  const linkedAccounts = new Set(plans.map(plan => plan.linkedAccountId).filter(Boolean));
  const warnings = [];
  const entries = [];
  const snapshots = [];
  const snapshotKeys = new Set();
  const snapshotCounts = new Map();
  for (const row of input) {
    if (row?.kind !== 'SNAPSHOT') continue;
    const key = [row.accountId, row.assetTypeId].join('/');
    snapshotCounts.set(key, (snapshotCounts.get(key) || 0) + 1);
  }
  const affected = new Set();

  for (const [index, row] of input.entries()) {
    const prefix = '第 ' + (index + 1) + ' 条：';
    try {
      if (!row || !['SNAPSHOT', 'DEPOSIT', 'WITHDRAW', 'TRANSFER'].includes(row.kind)) fail('请选择记录类型');
      const entryDate = date(row.date);
      if (!row.date.startsWith(month + '-')) fail('日期必须在所选月份内');
      const accountId = id(row.accountId, '账户');
      const account = accountMap.get(accountId);
      if (!account) fail('账户不存在');
      const value = amount(row.amount, row.kind === 'SNAPSHOT');
      affected.add(accountId);

      if (row.kind === 'SNAPSHOT') {
        const assetTypeId = id(row.assetTypeId, '资产类型');
        const assetType = typeMap.get(assetTypeId);
        if (!account.enabled || !assetType) fail('请选择已启用的账户和资产类型');

        if (row.derivation) {
          const linkedPlan = plans.find(plan => plan.linkedAccountId === accountId && plan.linkedAssetTypeId === assetTypeId);
          if (!linkedPlan || assetType.direction !== 'ASSET') fail('请选择绑定计划的资产类型，或填写实际余额');
          if (snapshotCounts.get([accountId, assetTypeId].join('/')) > 1) {
            fail('同一账户的推算余额只能提交一条，请核对实际余额');
          }
          const delta = amount(row.derivation.delta, true);
          if (new Decimal(delta).isZero()) fail('推算的变动金额必须大于或小于 0');
          const derived = await deriveBalance(db, { accountId, assetTypeId, month, delta });
          if (!derived.amount || derived.amount !== value || derived.baselineId !== row.derivation.baselineId ||
              derived.baselineUpdatedAt !== row.derivation.baselineUpdatedAt) {
            fail('推算依据已变动，请重新解析或填写实际余额', 409);
          }
          warnings.push(prefix + account.name + ' · ' + derived.note);
        }

        const key = [row.date, accountId, assetTypeId].join('/');
        if (snapshotKeys.has(key)) fail('本批次已有同日同账户同类型快照');
        snapshotKeys.add(key);
        const data = { snapshotDate: entryDate, ownerId: account.ownerId, accountId, assetTypeId };
        const matches = await db.financeAssetSnapshot.findMany({ where: data, take: 2 });
        if (matches.length > 1) fail('该组合已有多条快照，请先在资产记录中处理');
        const existing = matches[0];
        if (existing) {
          warnings.push(prefix + account.name + ' · ' + assetType.name + ' · ' + row.date +
            ' 的余额将从 ¥' + existing.amount + ' 更新到 ¥' + value + '，原备注保留');
        }
        const magnitude = new Decimal(value).abs();
        const calculatedAmount = assetType.direction === 'DEBT' ? magnitude.negated() : magnitude;
        snapshots.push({
          data: { ...data, amount: value, calculatedAmount: calculatedAmount.toFixed(2) },
          existing: existing ? { id: existing.id, updatedAt: existing.updatedAt, amount: existing.amount } : null,
        });
        continue;
      }

      const planId = id(row.planId, '存款计划');
      if (!planMap.has(planId)) fail('存款计划不存在');
      if (planMap.get(planId).linkedAccountId) fail('此计划跟随资产快照，请录入账户余额');
      if (linkedAccounts.has(accountId)) fail('该账户已绑定专用计划，请使用其他账户');
      if (row.kind === 'DEPOSIT' && !account.enabled) fail('请选择已启用的账户');
      let destinationAccountId = null;
      if (row.kind === 'TRANSFER') {
        destinationAccountId = id(row.destinationAccountId, '转入账户');
        if (destinationAccountId === accountId || !accountMap.get(destinationAccountId)?.enabled) {
          fail('转入账户须已启用且与转出账户不同');
        }
        if (linkedAccounts.has(destinationAccountId)) fail('转入账户已绑定专用计划，请使用其他账户');
        affected.add(destinationAccountId);
      }
      const entry = { planId, accountId, destinationAccountId, entryDate, kind: row.kind, amount: value };
      if (row.kind !== 'TRANSFER') {
        if (row.contributorId === 'shared') {
          entry.jointContribution = true;
        } else {
          if (!row.contributorId) fail('请选择出资人或家庭共同');
          const contributorId = id(row.contributorId, '出资人');
          if (!enabledContributors.has(contributorId)) fail('请选择已启用的出资人');
          entry.contributorId = contributorId;
        }
      } else if (row.contributorId) {
        fail('更换存放账户无需指定出资人');
      }
      entries.push(entry);
    } catch (error) {
      if (error.statusCode === 400) fail(prefix + error.message);
      throw error;
    }
  }

  if (entries.length) {
    const planIds = [...new Set(entries.map(entry => entry.planId))];
    const history = await db.financeSavingsEntry.findMany({ where: { planId: { in: planIds } }, orderBy: { id: 'asc' } });
    const seen = new Set(history.map(entryKey));
    for (const entry of entries) {
      const key = entryKey(entry);
      if (seen.has(key)) {
        warnings.push(planMap.get(entry.planId).name + ' · ' + day(entry.entryDate) + ' · ¥' + entry.amount + ' 存在相同计划明细，请核对');
      }
      seen.add(key);
    }
    validateBalances([...history, ...entries], planMap, accountMap);
  }

  await appendSharedSnapshotWarnings(db, plans, snapshots, accountMap, warnings);
  await appendAllocationWarnings(db, affected, entries, snapshots, accountMap, warnings);
  return { entries, snapshots, warnings, signature: digest({ entries, snapshots, warnings }) };
}

function entryKey(entry) {
  return [entry.planId, entry.accountId, entry.destinationAccountId, day(entry.entryDate),
    entry.kind, new Decimal(entry.amount).toFixed(2), entry.jointContribution ? 'shared' : entry.contributorId].join('/');
}

function validateBalances(entries, plans, accounts) {
  const daily = new Map();
  for (const entry of entries) {
    for (const [accountId, delta] of movements(entry)) {
      const key = [day(entry.entryDate), entry.planId, accountId].join('/');
      daily.set(key, (daily.get(key) || new Decimal(0)).plus(delta));
    }
  }
  const running = new Map();
  for (const key of [...daily.keys()].sort()) {
    const [dateText, planId, accountId] = key.split('/');
    const bucket = planId + '/' + accountId;
    const total = (running.get(bucket) || new Decimal(0)).plus(daily.get(key));
    if (total.isNegative() && !total.isZero()) {
      fail(plans.get(BigInt(planId)).name + '在' + accounts.get(BigInt(accountId)).name + '截至 ' + dateText + ' 的计划金额不足');
    }
    running.set(bucket, total);
  }
}

async function appendSharedSnapshotWarnings(db, plans, snapshots, accounts, warnings) {
  const bindings = new Map();
  for (const plan of plans) {
    if (!plan.linkedAccountId) continue;
    if (!bindings.has(plan.linkedAccountId)) bindings.set(plan.linkedAccountId, []);
    bindings.get(plan.linkedAccountId).push(plan);
  }
  const byAccountDate = new Map();
  for (const { data } of snapshots) {
    if ((bindings.get(data.accountId)?.length || 0) < 2) continue;
    const key = [data.accountId, day(data.snapshotDate)].join('/');
    if (!byAccountDate.has(key)) byAccountDate.set(key, []);
    byAccountDate.get(key).push(data);
  }
  for (const group of byAccountDate.values()) {
    const { accountId, snapshotDate } = group[0];
    const existing = await db.financeAssetSnapshot.findMany({
      where: { accountId, snapshotDate }, select: { assetTypeId: true },
    });
    const present = new Set([...existing, ...group].map(row => row.assetTypeId));
    const plansForAccount = bindings.get(accountId);
    const missing = plansForAccount.filter(plan => !present.has(plan.linkedAssetTypeId));
    const label = accounts.get(accountId).name + ' · ' + day(snapshotDate);
    if (missing.length) {
      warnings.push(label + ' 缺少「' + missing.map(plan => plan.name).join('、') +
        '」的同日余额。建议录齐各分项，账户总览按最新日期汇总。');
    }
    if (present.size > plansForAccount.length - missing.length) {
      warnings.push(label + ' 还有未绑定的资产类型，请核对是否与各分项余额重叠。');
    }
  }
}

async function appendAllocationWarnings(db, affected, entries, snapshots, accounts, warnings) {
  if (!affected.size) return;
  const ids = [...affected];
  const history = await db.financeSavingsEntry.findMany({
    where: {
      plan: { linkedAccountId: null },
      OR: [{ accountId: { in: ids } }, { destinationAccountId: { in: ids } }],
    },
  });
  const allocated = balanceByAccount([...history, ...entries]);
  for (const accountId of ids) {
    const total = allocated.get(accountId);
    if (!total?.gt(0)) continue;
    const latest = await db.financeAssetSnapshot.findFirst({
      where: { accountId }, orderBy: { snapshotDate: 'desc' }, select: { snapshotDate: true },
    });
    const pending = snapshots.filter(snapshot => snapshot.data.accountId === accountId);
    const dates = [latest?.snapshotDate, ...pending.map(snapshot => snapshot.data.snapshotDate)].filter(Boolean);
    if (!dates.length) {
      warnings.push(accounts.get(accountId).name + '暂无余额快照，无法核对计划分配');
      continue;
    }
    const latestDate = new Date(Math.max(...dates.map(value => value.getTime())));
    const existing = await db.financeAssetSnapshot.findMany({ where: { accountId, snapshotDate: latestDate } });
    const replacements = pending.filter(snapshot => snapshot.data.snapshotDate.getTime() === latestDate.getTime());
    const replacedIds = new Set(replacements.map(snapshot => snapshot.existing?.id));
    const balance = [...existing.filter(row => !replacedIds.has(row.id)), ...replacements.map(snapshot => snapshot.data)]
      .reduce((sum, row) => sum.plus(row.calculatedAmount), new Decimal(0));
    if (total.gt(balance)) {
      warnings.push(accounts.get(accountId).name + '按 ' + day(latestDate) + ' 快照，计划分配比余额多 ¥' + total.minus(balance).toFixed(2));
    }
  }
}

module.exports = { catalog, prepare, balanceByAccount, netContributions, digest };
