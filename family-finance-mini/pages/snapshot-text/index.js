Page({
  onReady() {
    this.entryReady = true;
    return this.refreshEntry();
  },

  onShow() {
    if (this.entryReady) return this.refreshEntry();
  },

  refreshEntry() {
    return this.selectComponent('#snapshot-entry')?.refresh();
  },

  afterSave() {
    wx.navigateBack();
  },
});
