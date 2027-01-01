const { today } = require('./resources');

const storageKey = 'family-finance-local-demo-v2';
const sum = (rows, key) => rows.reduce((total, row) => total + Number(row[key] || 0), 0);
const byId = (rows, id) => rows.find(row => row.id === id);

function seed() {
  const owners = ['示例家庭', '示例成员甲', '示例成员乙'].map((name, index) => ({ id: String(index + 1), name, enabled: true }));
  const types = [
    { id: '1', name: '现金', code: 'CASH', direction: 'ASSET', riskLevel: 'LOW' },
    { id: '2', name: '基金', code: 'FUND', direction: 'ASSET', riskLevel: 'HIGH' },
    { id: '3', name: '贷款', code: 'DEBT', direction: 'DEBT', riskLevel: 'NONE' },
  ].map(type => ({ ...type, enabled: true, includeInTotal: true, includeInChart: true }));
  const accounts = [
    ['家庭储蓄', '1', '1', 'BANK'],
    ['支付宝', '2', '1', 'ALIPAY'],
    ['证券账户', '2', '2', 'SECURITY'],
    ['储蓄卡', '3', '1', 'BANK'],
    ['房贷', '3', '3', 'LOAN'],
  ].map(([name, ownerId, defaultAssetTypeId, accountCategory], index) => ({
    id: String(index + 1), name, ownerId, defaultAssetTypeId, accountCategory, enabled: true, includeInTotal: true,
  }));
  const [year, month] = today().split('-').map(Number);
  const snapshots = Array.from({ length: 12 }, (_, index) => {
    const snapshotDate = new Date(Date.UTC(year, month - 12 + index, 1)).toISOString().slice(0, 10);
    return accounts.map((account, i) => ({
      id: String(index * accounts.length + i + 1), snapshotDate,
      ownerId: account.ownerId, accountId: account.id, assetTypeId: account.defaultAssetTypeId,
      amount: [162000 + index * 3200, 42000 + index * 900, 32000 + index * 600 + (index % 3) * 1500,
        75000 + index * 1800, 100000 - index * 1800][i],
    }));
  }).flat().reverse();
  return {
    nextId: 1000, owners, accounts, 'asset-types': types, snapshots,
    'year-goals': owners.map(owner => ({
      id: owner.id, ownerId: owner.id, year, startAmount: 0, targetAmount: 40000,
    })),
    golds: [{ id: '1', purchaseDate: today(), channel: '银行积存金', weightGrams: 10, purchaseAmount: 6200 }],
  };
}

function list(db, type) {
  return db[type].map(row => {
    const owner = byId(db.owners, row.ownerId);
    if (type === 'accounts') return { ...row, owner, defaultAssetType: byId(db['asset-types'], row.defaultAssetTypeId) };
    if (type === 'year-goals') return { ...row, owner };
    if (type === 'golds') return { ...row, pricePerGram: Number(row.purchaseAmount) / Number(row.weightGrams) };
    if (type !== 'snapshots') return row;
    const assetType = byId(db['asset-types'], row.assetTypeId);
    return {
      ...row, owner, assetType, account: byId(db.accounts, row.accountId),
      calculatedAmount: Math.abs(Number(row.amount)) * (assetType?.direction === 'DEBT' ? -1 : 1),
    };
  });
}

function latestSnapshots(rows) {
  const sorted = [...rows].sort((left, right) => right.snapshotDate.localeCompare(left.snapshotDate));
  const latest = new Map();
  for (const row of sorted) {
    const key = row.accountId + '/' + row.assetTypeId;
    if (!latest.has(key)) latest.set(key, row);
  }
  return [...latest.values()];
}

function goldSummary(rows) {
  const totalWeight = sum(rows, 'weightGrams');
  const totalAmount = sum(rows, 'purchaseAmount');
  const currentPrice = 680;
  const marketValue = currentPrice * totalWeight;
  return { count: rows.length, totalWeight, totalAmount, avgPrice: totalWeight ? totalAmount / totalWeight : 0,
    currentPrice, marketValue, profit: marketValue - totalAmount };
}

function dashboard(db, { ownerId, year }) {
  const rows = list(db, 'snapshots').filter(row =>
    (!ownerId || row.ownerId === ownerId) && row.account?.includeInTotal && row.assetType?.includeInTotal);
  const months = [...new Set(rows.map(row => row.snapshotDate.slice(0, 7)))].sort().slice(-12);
  const byMonth = months.map(month => latestSnapshots(rows.filter(row => row.snapshotDate.startsWith(month))));
  const current = latestSnapshots(rows.filter(row => row.snapshotDate.slice(0, 4) <= String(year)));
  const assets = current.filter(row => row.calculatedAmount >= 0);
  const distribution = (items, key) => items.map(item => ({
    name: item.name, amount: sum(assets.filter(row => row[key] === item.id), 'calculatedAmount'),
  }));
  const accounts = [...new Set(rows.map(row => row.accountId))].map(id => {
    const account = byId(db.accounts, id);
    const owner = byId(db.owners, account.ownerId);
    const ownerName = owner?.displayName || owner?.name || '';
    return { id, ownerId: account.ownerId, ownerName, name: ownerName ? ownerName + ' - ' + account.name : account.name,
      data: byMonth.map(month => sum(month.filter(row => row.accountId === id), 'calculatedAmount')) };
  });
  const goals = db['year-goals'].filter(goal => Number(goal.year) === Number(year) && (!ownerId || goal.ownerId === ownerId));
  const netAssetAmount = sum(current, 'calculatedAmount');
  const yearIncreaseAmount = netAssetAmount - sum(goals, 'startAmount');
  const targetAmount = sum(goals, 'targetAmount');
  return {
    netAssetAmount, yearIncreaseAmount, targetAmount, remainingAmount: Math.max(0, targetAmount - yearIncreaseAmount),
    completionRate: targetAmount ? yearIncreaseAmount / targetAmount * 100 : 0,
    assetAmount: sum(assets, 'calculatedAmount'), debtAmount: -sum(current.filter(row => row.calculatedAmount < 0), 'calculatedAmount'),
    latestSnapshotDate: current[0]?.snapshotDate,
    gold: goldSummary(ownerId ? [] : db.golds),
    accountDistribution: distribution(db.accounts, 'accountId'),
    assetTypeDistribution: distribution(db['asset-types'], 'assetTypeId'),
    ownerDistribution: distribution(db.owners, 'ownerId'),
    riskDistribution: ['LOW', 'MEDIUM', 'HIGH', 'NONE'].map(riskLevel => ({
      riskLevel, amount: sum(assets.filter(row => row.assetType.riskLevel === riskLevel), 'calculatedAmount'),
    })),
    trend: months.map((month, index) => ({ snapshotDate: month + '-01', amount: sum(byMonth[index], 'calculatedAmount') })),
    accountTrend: { dates: months.map(month => month + '-01'), accounts },
  };
}

function getDb() {
  const stored = wx.getStorageSync(storageKey);
  if (stored) return stored;
  const db = seed();
  wx.setStorageSync(storageKey, db);
  return db;
}

function requestDemo(path, method, data = {}) {
  const db = getDb();
  if (path === '/session' && method === 'GET') return { demo: true, canManageFamily: false };
  if (path === '/dashboard' && method === 'GET') return dashboard(db, data);
  if (path === '/options/owners' && method === 'GET') return db.owners.filter(row => row.enabled);
  if (path === '/golds/summary' && method === 'GET') return goldSummary(db.golds);

  const [, type, id, action] = path.split('/');
  if (!Array.isArray(db[type])) throw new Error('此功能需要登录家庭账本');
  if (method === 'GET' && !id) {
    const filters = Object.entries(data).filter(([key, value]) => key !== 'latest' && value !== '');
    const rows = list(db, type).filter(row => filters.every(([key, value]) => String(row[key]) === String(value)));
    if (type === 'snapshots') return data.latest === 'true' ? latestSnapshots(rows) : rows;
    return rows;
  }

  const index = db[type].findIndex(row => row.id === id);
  if (method === 'POST' && !id) db[type].unshift({ enabled: true, ...data, id: String(db.nextId++) });
  else if (method === 'PUT' && index >= 0) {
    if (action === 'enable' || action === 'disable') db[type][index].enabled = action === 'enable';
    else if (!action) Object.assign(db[type][index], data);
    else throw new Error('此功能在演示账本中不可用');
  } else if (method === 'DELETE' && index >= 0) {
    const references = { owners: 'ownerId', accounts: 'accountId', 'asset-types': 'assetTypeId' };
    const key = references[type];
    const inUse = key && [...db.snapshots, ...db.accounts, ...db['year-goals']].some(row =>
      row[key] === id || (type === 'asset-types' && row.defaultAssetTypeId === id));
    if (inUse) throw new Error('该记录正在被使用，无法删除');
    db[type].splice(index, 1);
  } else throw new Error('此功能在演示账本中不可用');
  wx.setStorageSync(storageKey, db);
  return null;
}

module.exports = { requestDemo };
