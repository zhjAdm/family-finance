const { request, toast } = require('../../lib/api');

Page({
  data: {
    loaded: false, busy: false, error: '', url: '', model: '', apiKey: '', hasKey: false, enabled: false,
  },

  onLoad() {
    this.load();
  },

  async load() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const status = await request('/monthly-model');
      this.setData({ ...status, loaded: true, apiKey: '' });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },

  input(event) {
    this.setData({ [event.currentTarget.dataset.key]: event.detail.value });
  },

  async save() {
    if (this.data.busy || !this.data.loaded) return;
    const { url, model, apiKey } = this.data;
    this.setData({ busy: true, error: '' });
    try {
      const status = await request('/monthly-model', 'PUT', { url, model, apiKey });
      this.setData({ ...status, apiKey: '' });
      toast('模型配置已保存');
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },
});
