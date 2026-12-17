const { login } = require('../../lib/api');

Page({
  data: { loading: false, error: '' },
  async signIn() {
    if (this.data.loading) return;
    this.setData({ loading: true, error: '' });
    try {
      await login();
      wx.reLaunch({ url: '/pages/home/index' });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },
});
