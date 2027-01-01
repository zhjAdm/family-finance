const { request, confirm } = require('../../lib/api');

function formatTime(value) {
  const date = new Date(value);
  const pad = number => String(number).padStart(2, '0');
  return (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

Page({
  data: {
    ready: false, busy: false, error: '', configured: [], pending: [], members: [],
    bindingSupported: false, hasEnabledOwners: false,
  },
  onShow() { this.load(); },
  async load() {
    try {
      const { configured, pending, members, owners } = await request('/family/members');
      const bindingSupported = Array.isArray(owners);
      const availableOwners = bindingSupported ? owners : [];
      const assigned = new Set([...configured, ...members].map(member => member.ownerId).filter(Boolean));
      const withOwnerChoices = member => {
        const choices = [{ id: '', label: '未绑定' }, ...availableOwners.filter(owner =>
          owner.id === member.ownerId || (owner.enabled && !assigned.has(owner.id)),
        ).map(owner => ({
          id: owner.id, label: (owner.displayName || owner.name) + (owner.enabled ? '' : '（已停用）'),
        }))];
        const index = Math.max(0, choices.findIndex(choice => choice.id === member.ownerId));
        return {
          ...member, ownerChoices: choices, ownerIndex: index, ownerLabel: choices[index].label,
          canPickOwner: choices.length > 1,
        };
      };
      this.setData({
        ready: true,
        error: '',
        bindingSupported,
        hasEnabledOwners: availableOwners.some(owner => owner.enabled),
        configured: configured.map(withOwnerChoices),
        pending: pending.map(item => ({ ...item, requestedAt: formatTime(item.joinedAt) })),
        members: members.map(withOwnerChoices),
      });
    } catch (error) {
      this.setData({ error: error.message });
    }
  },
  async perform(action) {
    if (!this.data.ready || this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      await action();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  pickOwner(e) {
    if (!this.data.bindingSupported) return;
    const { openid } = e.currentTarget.dataset;
    const member = [...this.data.configured, ...this.data.members].find(item => item.openid === openid);
    if (!member?.canPickOwner) return;
    const choice = member.ownerChoices[Number(e.detail.value)];
    if (!choice || (choice.id || null) === member.ownerId) return;
    return this.perform(async () => {
      await request('/family/members/owner-binding', 'PUT', { openid, ownerId: choice.id || null });
      await this.load();
    });
  },
  approve(e) {
    const id = e.currentTarget.dataset.id;
    return this.perform(async () => {
      await request('/family/members/' + encodeURIComponent(id) + '/approve', 'POST');
      await this.load();
    });
  },
  reject(e) {
    const id = e.currentTarget.dataset.id;
    return this.perform(async () => {
      if (!(await confirm('拒绝该申请？对方再次登录时会重新出现在待批准列表。'))) return;
      await request('/family/members/' + encodeURIComponent(id), 'DELETE');
      await this.load();
    });
  },
  removeMember(e) {
    const id = e.currentTarget.dataset.id;
    return this.perform(async () => {
      if (!(await confirm('移除该成员？该成员将退出登录，再次登录后需要重新批准。'))) return;
      await request('/family/members/' + encodeURIComponent(id), 'DELETE');
      await this.load();
    });
  },
});
