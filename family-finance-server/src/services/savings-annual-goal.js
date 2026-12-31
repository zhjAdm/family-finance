const Decimal = require('decimal.js');
const { amount, fail, id } = require('./savings-validation');

function validateYear(value) {
  if (!Number.isInteger(value) || value < 1900 || value > 9998) fail('请选择有效的目标年份');
  return value;
}

function annualGoalInput(goal) {
  if (!goal || typeof goal.enabled !== 'boolean') fail('请选择是否计入年度目标');
  const year = validateYear(goal.year);
  if (!goal.enabled) return { enabled: false, year };
  return {
    enabled: true, year, targetAmount: amount(goal.targetAmount),
    zeroBaseline: goal.zeroBaseline === true,
  };
}

async function savingsCategoryId(db, value, currentId) {
  if (value === '' || value == null) return null;
  const categoryId = id(value, '存款计划分类');
  const category = await db.financeSavingsCategory.findUnique({ where: { id: categoryId } });
  if (!category || (!category.enabled && categoryId !== currentId)) fail('请选择已启用的存款计划分类');
  return categoryId;
}

async function changeAnnualGoals(db, plan, { annualGoal, annualGoals }) {
  if (annualGoals === undefined && annualGoal === undefined) return;
  const input = annualGoals === undefined ? [annualGoal] : annualGoals;
  if ((annualGoal !== undefined && annualGoals !== undefined) || !Array.isArray(input) || input.length > 100) {
    fail('请选择有效的年度目标设置');
  }
  const goals = input.map(annualGoalInput);
  if (new Set(goals.map(goal => goal.year)).size !== goals.length) fail('每个年份只能提交一次');
  for (const goal of goals) {
    await changeAnnualGoal(db, plan, goal);
  }
}

async function changeAnnualGoal(db, plan, goal) {
  const where = { planId: plan.id, year: goal.year };
  if (!goal.enabled) {
    await db.financeSavingsAnnualGoal.deleteMany({ where });
    return;
  }
  const data = { targetAmount: goal.targetAmount, zeroBaseline: Boolean(plan.linkedAccountId) && goal.zeroBaseline };
  await db.financeSavingsAnnualGoal.upsert({
    where: { planId_year: where },
    update: data,
    create: { ...where, ...data },
  });
}

async function annualSavingsSummary(db, year) {
  if (!Number.isInteger(year) || year < 1900 || year > 9998) return null;
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year + 1, 0, 1));
  const goals = await db.financeSavingsAnnualGoal.findMany({
    where: { year }, include: { plan: true }, orderBy: { planId: 'asc' },
  });
  const details = await Promise.all(goals.map(async goal => {
    const { plan } = goal;
    const value = plan.linkedAccountId
      ? await linkedIncrease(db, goal, start, end)
      : await manualIncrease(db, plan.id, start, end);
    return { planId: String(plan.id), name: plan.name, targetAmount: new Decimal(goal.targetAmount).toFixed(2), ...value };
  }));
  const target = total(details, 'targetAmount');
  const increase = total(details, 'increase');
  return {
    year, plans: details,
    targetAmount: target.toFixed(2),
    increase: increase.toFixed(2),
    remainingAmount: Decimal.max(0, target.minus(increase)).toFixed(2),
    completionRate: target.gt(0) ? increase.div(target).times(100).toFixed(1) : null,
    pendingCount: details.filter(plan => plan.pending).length,
  };
}

function total(rows, key) {
  return rows.reduce((sum, row) => sum.plus(row[key] ?? 0), new Decimal(0));
}

async function manualIncrease(db, planId, start, end) {
  const rows = await db.financeSavingsEntry.groupBy({
    by: ['kind'],
    where: { planId, entryDate: { gte: start, lt: end }, kind: { in: ['DEPOSIT', 'WITHDRAW'] } },
    _sum: { amount: true },
  });
  const value = rows.reduce((sum, row) => row.kind === 'DEPOSIT'
    ? sum.plus(row._sum.amount) : sum.minus(row._sum.amount), new Decimal(0));
  return { increase: value.toFixed(2), pending: null };
}

async function linkedIncrease(db, goal, start, end) {
  const { linkedAccountId: accountId, linkedAssetTypeId: assetTypeId } = goal.plan;
  const load = snapshotDate => db.financeAssetSnapshot.findFirst({
    where: { accountId, assetTypeId, snapshotDate },
    orderBy: [{ snapshotDate: 'desc' }, { id: 'desc' }],
    select: { calculatedAmount: true },
  });
  const [baseline, latest] = await Promise.all([load({ lt: start }), load({ gte: start, lt: end })]);
  if (!baseline && !goal.zeroBaseline) return { increase: null, pending: '待确认年初余额' };
  if (!latest) return { increase: null, pending: '待录入年度余额快照' };
  const initial = baseline ? Decimal.max(0, baseline.calculatedAmount) : new Decimal(0);
  return {
    increase: Decimal.max(0, latest.calculatedAmount).minus(initial).toFixed(2),
    pending: null,
  };
}

module.exports = { savingsCategoryId, changeAnnualGoals, annualSavingsSummary };
