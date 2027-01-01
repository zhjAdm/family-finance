const { Router } = require('express');
const { randomUUID } = require('node:crypto');
const prisma = require('../prisma');
const { success } = require('../utils/response');
const { fail, date, amount, id } = require('../services/savings-validation');
const { catalog, prepare, balanceByAccount, netContributions, digest } = require('../services/monthly-update');
const { modelEnabled, parseMonthlyUpdate } = require('../services/monthly-update-model');
const Decimal = require('decimal.js');
const { savingsCategoryId, changeAnnualGoals } = require('../services/savings-annual-goal');
const { boundOwnerId } = require('../services/wechat-owner');
const { fillMonthlyDrafts } = require('../services/linked-snapshot-draft');
const { bindingData, latestSnapshot, progress, snapshotAmount, reviewSwitch } = require('../services/savings-link');

const router = Router();

async function savingsPlanOwnerId(db, value, currentId) {
  if (value === '' || value == null) return null;
  const ownerId = id(value, '计划所有人');
  const owner = await db.financeOwner.findUnique({ where: { id: ownerId }, select: { enabled: true } });
  if (!owner || (!owner.enabled && ownerId !== currentId)) fail('请选择已启用的计划所有人');
  return ownerId;
}

router.get('/savings', async (req, res, next) => {
  try {
    const [options, entries, categories, annualGoals, currentContributorId] = await Promise.all([
      catalog(prisma),
      prisma.financeSavingsEntry.findMany({ orderBy: [{ entryDate: 'desc' }, { id: 'desc' }] }),
      prisma.financeSavingsCategory.findMany({ orderBy: { id: 'asc' } }),
      prisma.financeSavingsAnnualGoal.findMany({ orderBy: { year: 'desc' } }),
      boundOwnerId(prisma, req.wechat?.openid),
    ]);
    const goalsByPlan = new Map();
    for (const goal of annualGoals) {
      if (!goalsByPlan.has(goal.planId)) goalsByPlan.set(goal.planId, []);
      goalsByPlan.get(goal.planId).push(goal);
    }
    const grouped = new Map();
    for (const entry of entries) {
      if (!grouped.has(entry.planId)) grouped.set(entry.planId, []);
      grouped.get(entry.planId).push(entry);
    }
    const plans = await Promise.all(options.plans.map(async plan => {
      const history = grouped.get(plan.id) || [];
      const balances = plan.linkedAccountId ? [] : [...balanceByAccount(history)];
      const snapshot = plan.linkedAccountId
        ? await latestSnapshot(prisma, plan.linkedAccountId, plan.linkedAssetTypeId)
        : null;
      const saved = plan.linkedAccountId ? snapshotAmount(snapshot)
        : balances.reduce((sum, [, value]) => sum.plus(value), new Decimal(0));
      return {
        ...plan,
        ...progress(saved, plan.targetAmount),
        annualGoals: goalsByPlan.get(plan.id) || [],
        contributions: plan.linkedAccountId ? [] : netContributions(history),
        snapshotDate: snapshot?.snapshotDate ?? null,
        balances: balances.filter(([, value]) => !value.isZero())
          .map(([accountId, value]) => ({ accountId, amount: value.toFixed(2) })),
        history,
      };
    }));
    res.json(success({ ...options, plans, categories, currentContributorId, modelEnabled: await modelEnabled() }));
  } catch (error) { next(error); }
});

router.post('/savings/plans', async (req, res, next) => {
  try {
    const { name, targetAmount, targetDate, mode = 'manual', linkedAccountId, linkedAssetTypeId } = req.body;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) fail('计划名称须为 1 到 80 个字符');
    if (!['manual', 'linked'].includes(mode)) fail('请选择计划进度方式');
    const data = { name: name.trim(), targetAmount: amount(targetAmount), targetDate: date(targetDate) };
    const plan = await prisma.$transaction(async db => {
      const [categoryId, ownerId] = await Promise.all([
        savingsCategoryId(db, req.body.categoryId), savingsPlanOwnerId(db, req.body.ownerId),
      ]);
      const binding = mode === 'linked' ? await bindingData(db, { linkedAccountId, linkedAssetTypeId }) : {};
      const created = await db.financeSavingsPlan.create({ data: { ...data, ...binding, categoryId, ownerId } });
      await changeAnnualGoals(db, created, req.body);
      return created;
    }, { isolationLevel: 'Serializable' });
    res.status(201).json(success(plan));
  } catch (error) {
    if (error.code === 'P2002') {
      const message = error.meta?.target?.includes('linked_account_id') ? '该账户的这一资产类型已绑定其他计划' : '已有同名存款计划';
      return next(Object.assign(new Error(message), { statusCode: 409 }));
    }
    if (error.code === 'P2034') {
      return next(Object.assign(new Error('账户分配刚有变动，请重试创建计划'), { statusCode: 409 }));
    }
    next(error);
  }
});

router.put('/savings/plans/:id/preferences', async (req, res, next) => {
  try {
    const planId = id(req.params.id, '计划');
    await prisma.$transaction(async db => {
      const plan = await db.financeSavingsPlan.findUnique({ where: { id: planId } });
      if (!plan) fail('存款计划不存在', 404);
      const data = {};
      if (req.body.categoryId !== undefined) data.categoryId = await savingsCategoryId(db, req.body.categoryId, plan.categoryId);
      if (req.body.ownerId !== undefined) data.ownerId = await savingsPlanOwnerId(db, req.body.ownerId, plan.ownerId);
      if (Object.keys(data).length) await db.financeSavingsPlan.update({ where: { id: planId }, data });
      await changeAnnualGoals(db, plan, req.body);
    }, { isolationLevel: 'Serializable' });
    res.json(success(null, '计划设置已保存'));
  } catch (exception) {
    if (['P2002', 'P2034'].includes(exception.code)) {
      return res.status(409).json({ code: 409, message: '计划设置刚有变动，请重试', data: null });
    }
    next(exception);
  }
});

router.delete('/savings/plans/:id', async (req, res, next) => {
  try {
    const planId = id(req.params.id, '计划');
    await prisma.$transaction(async db => {
      await db.financeSavingsEntry.deleteMany({ where: { planId } });
      await db.financeSavingsPlan.deleteMany({ where: { id: planId } });
    }, { isolationLevel: 'Serializable' });
    res.json(success(null, '计划已删除'));
  } catch (error) {
    if (['P2003', 'P2034'].includes(error.code)) {
      return res.status(409).json({ code: 409, message: '计划明细正在更新，请刷新后重试删除', data: null });
    }
    next(error);
  }
});

router.post('/savings/plans/:id/link-review', async (req, res, next) => {
  try {
    const planId = id(req.params.id, '计划');
    const review = await prisma.$transaction(async db => {
      const plan = await db.financeSavingsPlan.findUnique({ where: { id: planId } });
      if (!plan) fail('存款计划不存在', 404);
      if (plan.linkedAccountId) fail('该计划已绑定专用账户', 409);
      return reviewSwitch(db, plan, req.body);
    }, { isolationLevel: 'RepeatableRead' });
    res.json(success(review));
  } catch (error) { next(error); }
});

router.post('/savings/plans/:id/link', async (req, res, next) => {
  try {
    const planId = id(req.params.id, '计划');
    const { signature } = req.body;
    if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/.test(signature)) fail('请先预览切换后的进度');
    const plan = await prisma.$transaction(async db => {
      const current = await db.financeSavingsPlan.findUnique({ where: { id: planId } });
      if (!current) fail('存款计划不存在', 404);
      if (current.linkedAccountId) {
        if (String(current.linkedAccountId) === req.body.linkedAccountId &&
            String(current.linkedAssetTypeId) === req.body.linkedAssetTypeId) return current;
        fail('该计划已绑定专用账户', 409);
      }
      const review = await reviewSwitch(db, current, req.body);
      if (review.signature !== signature) fail('计划明细或余额快照已变动，请重新预览', 409);
      return db.financeSavingsPlan.update({ where: { id: planId }, data: review.binding });
    }, { isolationLevel: 'Serializable' });
    res.json(success(plan));
  } catch (error) {
    if (['P2002', 'P2034'].includes(error.code)) {
      return next(Object.assign(new Error('计划或账户刚有变动，请重新预览'), { statusCode: 409 }));
    }
    next(error);
  }
});

router.post('/savings/parse', async (req, res, next) => {
  try {
    const { text, month } = req.body;
    if (typeof text !== 'string' || !text.trim() || text.length > 2000) fail('请输入 1 到 2000 字的月度变动');
    date(month + '-01');
    const [options, currentContributorId] = await Promise.all([
      catalog(prisma), boundOwnerId(prisma, req.wechat?.openid),
    ]);
    const rows = await parseMonthlyUpdate(text.trim(), month, options, currentContributorId);
    res.json(success(await fillMonthlyDrafts(prisma, rows, month, options.plans)));
  } catch (error) { next(error); }
});

router.post('/savings/review', async (req, res, next) => {
  try {
    const { rows, month } = req.body;
    const { warnings, signature } = await prisma.$transaction(
      db => prepare(db, rows, month), { isolationLevel: 'RepeatableRead', timeout: 10000 },
    );
    res.json(success({ batchId: randomUUID(), warnings, signature }));
  } catch (error) { next(error); }
});

router.post('/savings/commit', async (req, res, next) => {
  const { batchId, rows, month, signature } = req.body;
  try {
    if (typeof batchId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(batchId) ||
        typeof signature !== 'string' || !/^[0-9a-f]{64}$/.test(signature)) fail('请先检查待保存记录');

    const requestSignature = digest({ rows, month, signature });
    await prisma.$transaction(async db => {
      const existing = await db.financeSavingsBatch.findUnique({ where: { id: batchId } });
      if (existing) {
        if (existing.signature !== requestSignature) fail('这份确认单已保存，请重新生成确认单', 409);
        return;
      }
      await db.financeSavingsBatch.create({ data: { id: batchId, signature: requestSignature } });
      const prepared = await prepare(db, rows, month);
      if (prepared.signature !== signature) fail('相关记录已变化，请重新检查后提交', 409);
      if (prepared.entries.length) await db.financeSavingsEntry.createMany({ data: prepared.entries });
      for (const snapshot of prepared.snapshots) {
        if (snapshot.existing) {
          const { amount: value, calculatedAmount } = snapshot.data;
          await db.financeAssetSnapshot.update({
            where: { id: snapshot.existing.id },
            data: { amount: value, calculatedAmount },
          });
        } else {
          await db.financeAssetSnapshot.create({ data: snapshot.data });
        }
      }
    }, { isolationLevel: 'Serializable', timeout: 10000 });
    res.json(success(null, '月度更新已保存'));
  } catch (error) {
    if (['P2002', 'P2034'].includes(error.code)) {
      return res.status(409).json({ code: 409, message: '有记录正在保存，请重试这份确认单', data: { retrySameBatch: true } });
    }
    next(error);
  }
});

module.exports = router;
