const { request, isLoggedIn, toast, confirm } = require('../../lib/api');
const { resources, money } = require('../../lib/resources');

Page({
  data: { fields: [], ready: false, saving: false, error: '' },
  onLoad({ type, id, accountId, assetTypeId }) {
    if (!Object.prototype.hasOwnProperty.call(resources, type)) return wx.navigateBack();
    this.resource = resources[type];
    this.type = type;
    this.id = id;
    this.prefilledSnapshot = type === 'snapshots' && !id && accountId ? { accountId, assetTypeId } : null;
    wx.setNavigationBarTitle({ title: (id ? '编辑' : '新增') + this.resource.title });
    this.load();
  },
  async load() {
    this.setData({ error: '', ready: false });
    try {
      const sources = [...new Set(this.resource.fields.map(field => field.source).filter(source => typeof source === 'string'))];
      const useDefaultOwner = !this.id && !this.prefilledSnapshot &&
        ['snapshots', 'accounts'].includes(this.type) && isLoggedIn();
      const [record, lists, session] = await Promise.all([
        this.id ? request('/' + this.type).then(rows => rows.find(row => row.id === this.id)) : {},
        Promise.all(sources.map(source => request('/' + source))),
        useDefaultOwner ? request('/session').catch(() => null) : null,
      ]);
      if (!record) throw new Error('记录已删除');
      this.options = Object.fromEntries(sources.map((source, index) => [source, lists[index]]));
      this.values = { ...this.resource.defaults(), ...record };
      if (session?.ownerId && this.options.owners.some(owner => owner.id === session.ownerId && owner.enabled)) {
        this.values.ownerId = session.ownerId;
      }
      if (this.prefilledSnapshot) {
        const account = this.options.accounts.find(item => item.id === this.prefilledSnapshot.accountId && item.enabled);
        const type = this.options['asset-types'].find(item => item.id === this.prefilledSnapshot.assetTypeId && item.enabled);
        if (account && type) Object.assign(this.values, { ownerId: account.ownerId, accountId: account.id, assetTypeId: type.id });
      }
      this.renderFields();
      this.setData({ ready: true, golds: this.type === 'golds' });
      if (this.type === 'golds') this.updateGoldPrice();
    } catch (error) { this.setData({ error: error.message }); }
  },
  renderFields() {
    this.setData({ fields: this.resource.fields.map(field => {
      const { key, source, type, required, label } = field;
      let value = this.values[key];
      if (type === 'date') value = value?.slice(0, 10);
      if (type !== 'choice') {
        return { ...field, value: type === 'switch' ? Boolean(value) : String(value ?? '') };
      }
      let choices;
      if (typeof source === 'string') {
        choices = this.options[source].filter(item => {
          if (item.id === value) return true;
          if (item.enabled === false) return false;
          return source !== 'accounts' || this.type !== 'snapshots' || item.ownerId === this.values.ownerId;
        }).map(item => ({ value: item.id, label: item.displayName || item.name }));
      } else {
        choices = Object.entries(source).map(([value, label]) => ({ value, label }));
      }
      choices.unshift({ value: null, label: required ? '请选择' + label : '无' });
      const selected = Math.max(0, choices.findIndex(item => item.value === value));
      return { key, label, type, required, choices, selected, value: choices[selected].label };
    }) });
  },
  input(e) {
    this.values[e.currentTarget.dataset.key] = e.detail.value;
    if (this.type === 'golds') this.updateGoldPrice();
  },
  toggleSwitch(e) {
    const { key } = e.currentTarget.dataset;
    this.values[key] = !this.values[key];
    this.renderFields();
  },
  updateGoldPrice() {
    const { weightGrams, purchaseAmount } = this.values;
    const price = Number(weightGrams) > 0 && purchaseAmount ? Number(purchaseAmount) / Number(weightGrams) : null;
    this.setData({ goldPrice: money(price) });
  },
  cancel() { if (!this.data.saving) wx.navigateBack(); },
  pick(e) {
    const key = e.currentTarget.dataset.key;
    const field = this.data.fields.find(item => item.key === key);
    const selected = field.choices[Number(e.detail.value)];
    if (!selected) return;
    this.values[key] = selected.value;
    if (this.type === 'snapshots') {
      if (key === 'ownerId') {
        this.values.accountId = null;
        this.values.assetTypeId = null;
      }
      if (key === 'accountId') {
        const account = this.options.accounts.find(item => item.id === selected.value);
        const asset = this.options['asset-types'].find(item => item.id === account?.defaultAssetTypeId && item.enabled);
        this.values.assetTypeId = asset?.id || null;
      }
    }
    this.renderFields();
  },
  changeDate(e) {
    this.input(e);
    this.renderFields();
  },
  async save() {
    if (!this.data.ready || this.data.saving) return;
    const body = {};
    for (const { key, label, required, type } of this.resource.fields) {
      let value = this.values[key];
      if (typeof value === 'string') value = value.trim();
      if (required && (value == null || value === '')) return toast('请填写' + label);
      if (type === 'integer' || type === 'decimal') {
        if (value == null || value === '') value = '0';
        if (type === 'integer' && (!Number.isSafeInteger(Number(value)) || Number(value) < 0)) {
          return toast(label + '必须是非负整数');
        }
        if (type === 'decimal' && !/^-?\d+(?:\.\d+)?$/.test(String(value))) return toast('请输入有效的' + label);
        if (type === 'integer') value = Number(value);
      }
      if (type === 'date') value = value.slice(0, 10);
      body[key] = value ?? (type === 'choice' ? null : '');
      if (this.type === 'accounts' && key === 'code' && !value) body[key] = null;
    }
    this.setData({ saving: true, error: '' });
    try {
      let id = this.id;
      if (this.type === 'snapshots') {
        const matches = await request('/snapshots', 'GET', {
          snapshotDate: body.snapshotDate, ownerId: body.ownerId, accountId: body.accountId, assetTypeId: body.assetTypeId,
        });
        const duplicate = matches.find(record => record.id !== id);
        if (duplicate) {
          if (id) throw new Error('该日期、账户和资产类型已有快照，请编辑已有记录');
          if (!(await confirm('这个账户在所选日期已有同类型快照，覆盖已有金额和备注？'))) return;
          id = duplicate.id;
        }
      }
      const path = '/' + this.type + (id ? '/' + id : '');
      await request(path, id ? 'PUT' : 'POST', body);
      wx.navigateBack();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ saving: false });
    }
  },
});
