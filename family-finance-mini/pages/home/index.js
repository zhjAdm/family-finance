const { tabs } = require('../../lib/navigation');

Page({
  data: {
    tabs, selected: 'dashboard', mounted: {}, refreshing: {}, scrollTarget: {},
  },
  onLoad({ tab }) {
    if (tabs.some(item => item.name === tab)) this.setData({ selected: tab });
  },
  onShow() {
    const { selected } = this.data;
    if (this.data.mounted[selected]) this.refresh(selected);
    else this.mountTab(selected);
  },
  selectTab(e) {
    const { name, annualYear, onlyEnrolled } = e.detail;
    if (name === this.data.selected || !tabs.some(tab => tab.name === name)) return;
    this.mountTab(name, annualYear, onlyEnrolled);
  },
  mountTab(name, annualYear, onlyEnrolled) {
    this.setData({ selected: name, ['mounted.' + name]: true }, () => {
      if (name !== this.data.selected) return;
      if (name === 'savings' && annualYear !== undefined) this.selectComponent('#tab-savings')?.showAnnualPlans(annualYear, onlyEnrolled);
      this.refresh(name);
    });
  },
  refresh(name) {
    return this.selectComponent('#tab-' + name)?.refresh();
  },
  async pullRefresh(e) {
    const { name } = e.currentTarget.dataset;
    if (this.data.refreshing[name]) return;
    this.setData({ ['refreshing.' + name]: true });
    try {
      await this.refresh(name);
    } finally {
      this.setData({ ['refreshing.' + name]: false });
    }
  },
  scrollSavingsTop() {
    this.setData({ 'scrollTarget.savings': '' }, () => {
      this.setData({ 'scrollTarget.savings': 'savings-start' });
    });
  },
  reachBottom(e) {
    const { name } = e.currentTarget.dataset;
    if (name === this.data.selected) this.selectComponent('#tab-' + name)?.onReachBottom?.();
  },
});
