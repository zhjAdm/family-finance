const { login } = require('../../lib/api');

Page({
  data: { loading: false, error: '' },
  onLoad({ tab }) {
    this.returnToSavings = tab === 'savings';
  },
  async signIn() {
    if (this.data.loading) return;
    this.setData({ loading: true, error: '' });
    try {
      await login();
      wx.reLaunch({ url: '/pages/home/index' + (this.returnToSavings ? '?tab=savings' : '') });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },
});
