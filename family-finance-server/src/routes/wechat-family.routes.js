const { Router } = require('express');
const prisma = require('../prisma');
const { success, error } = require('../utils/response');
const { isOpenid } = require('../wechat-family');
const { fail, id } = require('../services/savings-validation');

const router = Router();
const isMemberId = id => /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id);

router.use((req, res, next) => {
  if (!req.wechat.canManageFamily) return res.status(403).json(error('只有家庭成员管理者可以使用此功能', 403));
  return next();
});

router.get('/members', async (req, res, next) => {
  try {
    const rows = await prisma.wechatFamilyMember.findMany({
      where: { openid: { notIn: [...req.wechat.configuredMembers] } },
      orderBy: { joinedAt: 'asc' },
    });
    const approved = rows.filter(member => member.approvedAt);
    const openids = [...req.wechat.configuredMembers, ...approved.map(member => member.openid)];
    const [bindings, owners] = await Promise.all([
      prisma.financeWechatOwnerBinding.findMany({
        where: { openid: { in: openids } }, select: { openid: true, ownerId: true },
      }),
      prisma.financeOwner.findMany({
        orderBy: [{ sort: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, displayName: true, enabled: true },
      }),
    ]);
    const ownerIds = new Map(bindings.map(binding => [binding.openid, binding.ownerId]));
    const configured = [...req.wechat.configuredMembers].map(openid => ({
      openid, owner: openid === req.wechat.openid, ownerId: ownerIds.get(openid) ?? null,
    }));
    res.json(success({
      configured,
      pending: rows.filter(member => !member.approvedAt),
      members: approved.map(member => ({ ...member, ownerId: ownerIds.get(member.openid) ?? null })),
      owners,
    }));
  } catch (err) { next(err); }
});

router.put('/members/owner-binding', async (req, res, next) => {
  try {
    const { openid, ownerId } = req.body;
    if (!isOpenid(openid)) fail('请选择有效的微信成员');
    if (ownerId === undefined) fail('请选择要绑定的所有人');
    await prisma.$transaction(async db => {
      if (!req.wechat.configuredMembers.has(openid)) {
        const member = await db.wechatFamilyMember.findUnique({ where: { openid } });
        if (!member?.approvedAt) fail('只能为已加入家庭的成员绑定所有人', 404);
      }
      if (ownerId === null) {
        await db.financeWechatOwnerBinding.deleteMany({ where: { openid } });
        return;
      }
      const selectedId = id(ownerId, '所有人');
      const owner = await db.financeOwner.findUnique({ where: { id: selectedId } });
      if (!owner?.enabled) fail('请选择已启用的所有人');
      await db.financeWechatOwnerBinding.upsert({
        where: { openid },
        create: { openid, ownerId: selectedId },
        update: { ownerId: selectedId },
      });
    }, { isolationLevel: 'Serializable' });
    res.json(success(null, '已保存身份绑定'));
  } catch (exception) {
    if (exception.code === 'P2002') return res.status(409).json(error('该所有人已绑定其他微信成员，请先解除原绑定', 409));
    if (exception.code === 'P2034') return res.status(409).json(error('家庭成员刚有变动，请刷新后重试', 409));
    next(exception);
  }
});

router.post('/members/:id/approve', async (req, res, next) => {
  const { id } = req.params;
  if (!isMemberId(id)) return res.status(400).json(error('无效的成员编号', 400));
  try {
    const { count } = await prisma.wechatFamilyMember.updateMany({
      where: { id, approvedAt: null }, data: { approvedAt: new Date() },
    });
    if (!count) return res.status(404).json(error('该申请不存在或已处理', 404));
    return res.json(success(null, '已批准'));
  } catch (err) { return next(err); }
});

// Rejects a pending request or removes an approved member.
router.delete('/members/:id', async (req, res, next) => {
  const { id } = req.params;
  if (!isMemberId(id)) return res.status(400).json(error('无效的成员编号', 400));
  try {
    await prisma.$transaction(async db => {
      const member = await db.wechatFamilyMember.findUnique({ where: { id } });
      if (!member || req.wechat.configuredMembers.has(member.openid)) return;
      await db.wechatFamilyMember.deleteMany({ where: { id } });
      await db.financeWechatOwnerBinding.deleteMany({ where: { openid: member.openid } });
    }, { isolationLevel: 'Serializable' });
    return res.json(success(null, '成员已移除'));
  } catch (err) {
    if (err.code === 'P2034') return res.status(409).json(error('家庭成员刚有变动，请刷新后重试', 409));
    return next(err);
  }
});

module.exports = router;
