const { request, isLoggedIn, toast } = require('../../lib/api');

const kinds = [
  { id: '', label: '请选择记录类型' },
  { id: 'DEPOSIT', label: '计入计划' },
  { id: 'WITHDRAW', label: '从计划取出' },
  { id: 'TRANSFER', label: '更换存放账户' },
  { id: 'SNAPSHOT', label: '资产余额快照' },
];

const progressModes = [
  { id: 'manual', label: '手动分配' },
  { id: 'linked', label: '绑定专用账户' },
];

function localDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
}

function optionsWithPrompt(items, label) {
  return [{ id: '', label }, ...items];
}

function monthEnd(month) {
  const [year, number] = month.split('-').map(Number);
  return month + '-' + new Date(year, number, 0).getDate();
}

Component({
  options: { styleIsolation: 'apply-shared' },
  data: {
    loggedIn: false, loaded: false, busy: '', error: '', month: '', source: '',
    mode: 'plans', plans: [], accounts: [], assetTypes: [], kinds, rows: [],
    progressModes, newPlan: null, switchingPlan: null, linkReview: null, review: null, commitPending: false, expanded: '',
  },

  methods: {
    async refresh() {
      const loggedIn = isLoggedIn();
      this.setData({ loggedIn, month: this.data.month || localDate().slice(0, 7) });
      if (loggedIn && !this.data.commitPending) await this.load();
    },

    login() {
      wx.navigateTo({ url: '/pages/login/index?tab=savings' });
    },

    async load() {
      if (this.data.busy) return;
      this.setData({ busy: 'load', error: '' });
      try {
        await this.loadPlans();
      } catch (error) {
        this.setData({ error: error.message });
      } finally {
        this.setData({ busy: '' });
      }
    },

    async loadPlans() {
      const data = await request('/savings');
      const accounts = data.accounts.map(account => ({
        ...account,
        label: account.name + ' · ' + (account.owner.displayName || account.owner.name) + (account.enabled ? '' : '（停用）'),
      }));
      const accountById = new Map(accounts.map(account => [account.id, account]));
      const accountName = id => accountById.get(id)?.label || '账户';
      const bindings = Object.fromEntries(data.plans.filter(plan => plan.linkedAccountId)
        .map(plan => [plan.linkedAccountId, plan.linkedAssetTypeId]));
      const assetChoices = data.assetTypes.filter(type => type.direction === 'ASSET')
        .map(({ id, name }) => ({ id, label: name }));
      const plans = data.plans.map(plan => ({
        ...plan,
        label: plan.name,
        due: plan.targetDate.slice(0, 10),
        linkedAccountLabel: accountName(plan.linkedAccountId),
        balanceDate: plan.snapshotDate?.slice(0, 10),
        canUpdateBalance: Boolean(accountById.get(plan.linkedAccountId)?.enabled &&
          assetChoices.some(type => type.id === plan.linkedAssetTypeId)),
        rate: Math.min(100, Math.round(Number(plan.saved) / Number(plan.targetAmount) * 100)),
        state: plan.saved === null ? '待录入余额'
          : Number(plan.remaining) === 0 ? '已达标' : plan.targetDate.slice(0, 10) < localDate() ? '已到期' : '进行中',
        balances: plan.balances.map(balance => ({ ...balance, label: accountName(balance.accountId) })),
        history: plan.history.map(entry => ({
          ...entry,
          day: entry.entryDate.slice(0, 10),
          label: kinds.find(kind => kind.id === entry.kind)?.label,
          account: accountName(entry.accountId),
          destination: entry.destinationAccountId ? accountName(entry.destinationAccountId) : '',
        })),
      }));
      this.setData({
        plans, bindings, loaded: true, modelEnabled: data.modelEnabled,
        linkAccounts: optionsWithPrompt(accounts.filter(account => account.enabled && !bindings[account.id]), '请选择专用账户'),
        linkAssetTypes: optionsWithPrompt(assetChoices, '请选择资产类型'),
        accounts: optionsWithPrompt(accounts, '请选择账户'),
        manualAccounts: optionsWithPrompt(accounts.filter(account => !bindings[account.id]), '请选择账户'),
        planChoices: optionsWithPrompt(plans.filter(plan => !plan.linkedAccountId)
          .map(({ id, label }) => ({ id, label })), '请选择手动计划'),
        assetTypes: optionsWithPrompt(data.assetTypes.map(({ id, name }) => ({ id, label: name })), '请选择资产类型'),
      });
    },

    switchMode(event) {
      if (this.data.busy || this.data.commitPending) return;
      this.setData({ mode: event.currentTarget.dataset.mode, error: '' });
    },

    expand(event) {
      const id = event.currentTarget.dataset.id;
      this.setData({ expanded: this.data.expanded === id ? '' : id });
    },

    openPlan() {
      this.setData({
        newPlan: { name: '', targetAmount: '', targetDate: '', mode: 'manual', linkedAccountId: '', linkedAssetTypeId: '' },
        linkAccountIndex: 0, linkAssetTypeIndex: 0, error: '',
      });
    },

    startSwitch(event) {
      if (this.data.busy || this.data.commitPending) return;
      const plan = this.data.plans.find(item => item.id === event.currentTarget.dataset.id);
      if (!plan || plan.linkedAccountId) return;
      this.setData({
        switchingPlan: { id: plan.id, name: plan.name, targetAmount: plan.targetAmount },
        newPlan: { mode: 'linked', linkedAccountId: '', linkedAssetTypeId: '' },
        linkAccountIndex: 0, linkAssetTypeIndex: 0, linkReview: null, error: '',
      });
      this.triggerEvent('scrolltop');
    },

    closePlan() {
      this.setData({ newPlan: null, switchingPlan: null, linkReview: null, error: '' });
    },

    async previewSwitch() {
      if (this.data.busy || !this.data.switchingPlan) return;
      const { linkedAccountId, linkedAssetTypeId } = this.data.newPlan;
      this.setData({ busy: 'link-review', linkReview: null, error: '' });
      try {
        const review = await request('/savings/plans/' + this.data.switchingPlan.id + '/link-review', 'POST', {
          linkedAccountId, linkedAssetTypeId,
        });
        this.setData({ linkReview: { ...review, day: review.snapshotDate?.slice(0, 10) || '' } });
      } catch (error) {
        this.setData({ error: error.message });
      } finally {
        this.setData({ busy: '' });
      }
    },

    async confirmSwitch() {
      if (this.data.busy || !this.data.linkReview || !this.data.switchingPlan) return;
      const { binding, signature } = this.data.linkReview;
      this.setData({ busy: 'link', error: '' });
      try {
        await request('/savings/plans/' + this.data.switchingPlan.id + '/link', 'POST', { ...binding, signature });
        this.closePlan();
        await this.loadPlans();
        toast('已绑定专用账户');
      } catch (error) {
        this.setData({ error: error.message });
        if (error.statusCode >= 400 && error.statusCode < 500) this.setData({ linkReview: null });
      } finally {
        this.setData({ busy: '' });
      }
    },

    planInput(event) {
      this.setData({ ['newPlan.' + event.currentTarget.dataset.key]: event.detail.value });
    },

    pickPlanMode(event) {
      const mode = progressModes[Number(event.detail.value)].id;
      this.setData({ 'newPlan.mode': mode, error: '' });
    },

    pickLinkedAccount(event) {
      const linkAccountIndex = Number(event.detail.value);
      const account = this.data.linkAccounts[linkAccountIndex];
      const linkAssetTypeIndex = Math.max(0, this.data.linkAssetTypes.findIndex(type => type.id === account.defaultAssetTypeId));
      this.setData({
        linkAccountIndex, linkAssetTypeIndex, linkReview: null, error: '',
        'newPlan.linkedAccountId': account.id,
        'newPlan.linkedAssetTypeId': this.data.linkAssetTypes[linkAssetTypeIndex].id,
      });
    },

    pickLinkedAssetType(event) {
      const linkAssetTypeIndex = Number(event.detail.value);
      this.setData({ linkAssetTypeIndex, linkReview: null, error: '', 'newPlan.linkedAssetTypeId': this.data.linkAssetTypes[linkAssetTypeIndex].id });
    },

    updateBalance(event) {
      const plan = this.data.plans.find(item => item.id === event.currentTarget.dataset.id);
      if (!plan?.canUpdateBalance || this.data.busy || this.data.commitPending) return;
      wx.navigateTo({
        url: '/pages/edit/index?type=snapshots&accountId=' + encodeURIComponent(plan.linkedAccountId) +
          '&assetTypeId=' + encodeURIComponent(plan.linkedAssetTypeId),
      });
    },

    async savePlan() {
      if (this.data.busy) return;
      this.setData({ busy: 'plan', error: '' });
      try {
        await request('/savings/plans', 'POST', this.data.newPlan);
        this.setData({ newPlan: null });
        await this.loadPlans();
        toast('计划已创建');
      } catch (error) {
        this.setData({ error: error.message });
      } finally {
        this.setData({ busy: '' });
      }
    },

    changeMonth(event) {
      if (this.data.busy || this.data.commitPending) return;
      this.setData({ month: event.detail.value.slice(0, 7), review: null, error: '' });
    },

    sourceInput(event) {
      this.setData({ source: event.detail.value });
    },

    decorate(row) {
      const { accounts, manualAccounts, planChoices, assetTypes } = this.data;
      const account = accounts.find(item => item.id === row.accountId);
      const assetTypeId = row.assetTypeId === undefined && row.kind === 'SNAPSHOT'
        ? assetTypes.find(type => type.id === (this.data.bindings[row.accountId] || account?.defaultAssetTypeId))?.id || ''
        : row.assetTypeId || '';
      const indexOf = (items, value) => Math.max(0, items.findIndex(item => item.id === value));
      return {
        ...row,
        assetTypeId,
        kindLabel: kinds.find(item => item.id === row.kind)?.label || '请选择记录类型',
        accountLabel: account?.label || '请选择账户',
        destinationLabel: accounts.find(item => item.id === row.destinationAccountId)?.label || '请选择转入账户',
        planLabel: planChoices.find(item => item.id === row.planId)?.label || '请选择计划',
        assetTypeLabel: assetTypes.find(item => item.id === assetTypeId)?.label || '请选择资产类型',
        kindIndex: indexOf(kinds, row.kind),
        accountIndex: indexOf(row.kind === 'SNAPSHOT' ? accounts : manualAccounts, row.accountId),
        destinationIndex: indexOf(manualAccounts, row.destinationAccountId),
        planIndex: indexOf(planChoices, row.planId),
        assetTypeIndex: indexOf(assetTypes, assetTypeId),
      };
    },

    async parse() {
      if (this.data.busy || this.data.commitPending) return;
      const { source, month, rows } = this.data;
      if (!source.trim()) return toast('请先输入本月变动');
      if (rows.length >= 30) return toast('每次最多提交 30 条记录');
      this.setData({ busy: 'parse', error: '' });
      try {
        const parsed = await request('/savings/parse', 'POST', { text: source, month }, 32000);
        if (!parsed.length) throw new Error('没有识别到记录，可以手动添加');
        if (rows.length + parsed.length > 30) throw new Error('本次记录超过 30 条，请分批解析');
        this.setData({
          rows: [...rows, ...parsed.map(row => this.decorate(row))],
          source: '', review: null,
        });
      } catch (error) {
        this.setData({ error: error.message });
      } finally {
        this.setData({ busy: '' });
      }
    },

    addRow() {
      if (this.data.busy || this.data.commitPending) return;
      const { rows } = this.data;
      if (rows.length >= 30) return toast('每次最多提交 30 条记录');
      this.setData({ rows: [...rows, this.decorate({ kind: '', amount: '', date: '', note: '' })], review: null });
    },

    removeRow(event) {
      if (this.data.busy || this.data.commitPending) return;
      const index = event.currentTarget.dataset.index;
      this.setData({ rows: this.data.rows.filter((_row, i) => i !== index), review: null, error: '' });
    },

    updateRow(event) {
      if (this.data.busy || this.data.commitPending) return;
      const { index, key, options, end } = event.currentTarget.dataset;
      const value = end ? monthEnd(this.data.month)
        : options ? this.data[options][Number(event.detail.value)]?.id
          : event.detail.value;
      const row = { ...this.data.rows[index], [key]: value || '' };
      if (row.derivation && ['amount', 'kind', 'accountId', 'assetTypeId'].includes(key)) {
        delete row.derivation;
        delete row.calculationNote;
        if (key !== 'amount') row.amount = '';
      }
      if (key === 'date') row.defaultedDate = false;
      if (key === 'accountId' || key === 'kind') delete row.assetTypeId;
      this.setData({ ['rows[' + index + ']']: this.decorate(row), review: null, error: '' });
    },

    async reviewRows() {
      if (this.data.busy || this.data.commitPending) return;
      const { month } = this.data;
      const rows = this.data.rows.map(({ kind, planId, accountId, destinationAccountId, assetTypeId, date, amount, derivation }) => ({
        kind, planId: planId || '', accountId: accountId || '', destinationAccountId: destinationAccountId || '',
        assetTypeId: assetTypeId || '', date, amount: amount.trim(),
        ...(derivation ? { derivation } : {}),
      }));
      this.setData({ busy: 'review', error: '', review: null });
      try {
        const review = await request('/savings/review', 'POST', { rows, month });
        this.setData({ review: { ...review, rows, month } });
      } catch (error) {
        this.setData({ error: error.message });
      } finally {
        this.setData({ busy: '' });
      }
    },

    async commit() {
      if (this.data.busy || !this.data.review) return;
      const { warnings, ...payload } = this.data.review;
      this.setData({ busy: 'commit', commitPending: true, error: '' });
      try {
        await request('/savings/commit', 'POST', payload);
      } catch (error) {
        const canEdit = error.statusCode >= 400 && error.statusCode < 500 &&
          !error.data?.retrySameBatch;
        this.setData({
          error: error.message, busy: '', commitPending: !canEdit,
          review: canEdit ? null : this.data.review,
        });
        return;
      }
      this.setData({ rows: [], source: '', review: null, mode: 'plans', commitPending: false, busy: '' });
      toast('月度更新已保存');
      await this.load();
    },
  },
});
