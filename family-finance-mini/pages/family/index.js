const { request, confirm } = require('../../lib/api');

function formatTime(value) {
  const date = new Date(value);
  const pad = number => String(number).padStart(2, '0');
  return (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

Page({
  data: { ready: false, busy: false, error: '', configured: [], pending: [], members: [] },
  onShow() { this.load(); },
  async load() {
    try {
      const { configured, pending, members } = await request('/family/members');
      this.setData({
        ready: true,
        error: '',
        configured,
        pending: pending.map(item => ({ ...item, requestedAt: formatTime(item.joinedAt) })),
        members,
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
