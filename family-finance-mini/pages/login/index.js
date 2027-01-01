const { login } = require('../../lib/api');

Page({
  data: { loading: false, error: '' },
  onLoad({ tab, returnTo }) {
    this.returnToSavings = tab === 'savings';
    this.returnToSnapshotText = returnTo === 'snapshot-text';
  },
  async signIn() {
    if (this.data.loading) return;
    this.setData({ loading: true, error: '' });
    try {
      await login();
      if (this.returnToSnapshotText && getCurrentPages().length > 1) {
        wx.navigateBack();
      } else {
        wx.reLaunch({ url: '/pages/home/index' + (this.returnToSavings ? '?tab=savings' : '') });
      }
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },
});
