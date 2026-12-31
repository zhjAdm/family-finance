async function boundOwnerId(db, openid) {
  if (!openid) return null;
  const binding = await db.financeWechatOwnerBinding.findUnique({
    where: { openid },
    select: { owner: { select: { id: true, enabled: true } } },
  });
  return binding?.owner.enabled ? binding.owner.id : null;
}

module.exports = { boundOwnerId };
