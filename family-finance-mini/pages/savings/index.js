const { request, parseFinanceText, isLoggedIn, toast, confirm } = require('../../lib/api');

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

function annualForm(year, goal) {
  return {
    year, enabled: Boolean(goal), targetAmount: goal?.targetAmount || '',
    zeroBaseline: goal?.zeroBaseline || false,
  };
}

function monthEnd(month) {
  const [year, number] = month.split('-').map(Number);
  return month + '-' + new Date(year, number, 0).getDate();
}

function snapshotDraft(row) {
  if (row.kind === 'SNAPSHOT') return row;
  const { accountId, date, defaultedDate, note } = row;
  return {
    kind: 'SNAPSHOT', accountId, date, defaultedDate, amount: '',
    note: [note, '请填写账户实际余额'].filter(Boolean).join('。'),
  };
}

Component({
  properties: { snapshotOnly: Boolean },
  options: { styleIsolation: 'apply-shared' },
  data: {
    loggedIn: false, loaded: false, busy: '', error: '', month: '', source: '', parseProvider: '',
    mode: 'plans', plans: [], visiblePlans: [], categories: [], filterCategories: [], filterCategory: '', annualYear: 0, preferenceYear: 0, accounts: [], assetTypes: [], kinds, rows: [],
    progressModes, newPlan: null, editingPlan: null, switchingPlan: null, linkReview: null, review: null, commitPending: false, expanded: '',
  },

  methods: {
    async refresh() {
      const loggedIn = isLoggedIn();
      this.setData({ loggedIn, month: this.data.month || localDate().slice(0, 7) });
      if (loggedIn && !this.data.commitPending) await this.load();
    },

    login() {
      const destination = this.data.snapshotOnly ? 'returnTo=snapshot-text' : 'tab=savings';
      wx.navigateTo({ url: '/pages/login/index?' + destination });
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
      this.cloudCatalog = {
        plans: data.plans.map(({ id, name, linkedAccountId, linkedAssetTypeId }) => ({ id, name, linkedAccountId, linkedAssetTypeId })),
        accounts: data.accounts.map(({ id, name, enabled, owner }) => ({
          id, name, enabled, owner: { name: owner?.displayName || owner?.name },
        })),
        contributors: (data.contributors || []).map(({ id, name, displayName, enabled }) => ({ id, name, displayName, enabled })),
      };
      const categories = (data.categories || []).map(category => ({
        ...category, label: category.name + (category.enabled ? '' : '（停用）'),
      }));
      const categoryById = new Map(categories.map(category => [category.id, category]));
      const contributors = (data.contributors || []).map(owner => ({
        ...owner, label: owner.displayName || owner.name,
      }));
      const contributorNames = new Map(contributors.map(owner => [owner.id, owner.label]));
      const sharedContributor = { id: 'shared', label: '家庭共同' };
      contributorNames.set(sharedContributor.id, sharedContributor.label);
      const accounts = data.accounts.map(account => ({
        ...account,
        label: account.name + ' · ' + (account.owner.displayName || account.owner.name) + (account.enabled ? '' : '（停用）'),
      }));
      const accountById = new Map(accounts.map(account => [account.id, account]));
      const accountName = id => accountById.get(id)?.label || '账户';
      const bindings = {};
      for (const plan of data.plans) {
        if (!plan.linkedAccountId) continue;
        if (!bindings[plan.linkedAccountId]) bindings[plan.linkedAccountId] = [];
        bindings[plan.linkedAccountId].push(plan.linkedAssetTypeId);
      }
      const assetChoices = data.assetTypes.filter(type => type.direction === 'ASSET')
        .map(({ id, name }) => ({ id, label: name }));
      const plans = data.plans.map(plan => ({
        ...plan,
        label: plan.name,
        categoryLabel: categoryById.get(plan.categoryId)?.label || '未分类',
        ownerLabel: contributorNames.get(plan.ownerId) || '',
        annualGoals: plan.annualGoals || [],
        contributions: (plan.contributions || []).map(contribution => ({
          key: contribution.contributorId || 'unassigned',
          label: contributorNames.get(contribution.contributorId) || '未标记',
          amount: contribution.amount,
        })),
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
          contributorLabel: ['DEPOSIT', 'WITHDRAW'].includes(entry.kind)
            ? contributorNames.get(entry.jointContribution ? 'shared' : entry.contributorId) || '未标记'
            : '',
        })),
      }));
      this.setData({
        plans, categories, bindings, planOwners: contributors, availableLinkAssetTypes: assetChoices,
        loaded: true, modelEnabled: data.modelEnabled,
        currentContributorId: data.currentContributorId || '',
        contributors: optionsWithPrompt([sharedContributor, ...contributors.filter(owner => owner.enabled)], '请选择出资人'),
        linkAccounts: optionsWithPrompt(accounts.filter(account => account.enabled), '请选择专用账户'),
        accounts: optionsWithPrompt(accounts, '请选择账户'),
        manualAccounts: optionsWithPrompt(accounts.filter(account => !bindings[account.id]), '请选择账户'),
        planChoices: optionsWithPrompt(plans.filter(plan => !plan.linkedAccountId)
          .map(({ id, label }) => ({ id, label })), '请选择手动计划'),
        assetTypes: optionsWithPrompt(data.assetTypes.map(({ id, name }) => ({ id, label: name })), '请选择资产类型'),
      });
      this.applyPlanFilter();
      if (this.data.newPlan && !this.data.switchingPlan) this.setPlanChoices();
      if (this.data.newPlan?.mode === 'linked') {
        this.setLinkChoices(this.data.newPlan.linkedAccountId, this.data.newPlan.linkedAssetTypeId);
      }
    },

    applyPlanFilter() {
      const { categories, filterCategory, annualYear, plans } = this.data;
      this.setData({
        filterCategories: optionsWithPrompt([...categories, { id: 'uncategorized', label: '未分类' }], '所有分类'),
        filterCategoryIndex: filterCategory === 'uncategorized' ? categories.length + 1
          : Math.max(0, categories.findIndex(category => category.id === filterCategory) + 1),
        visiblePlans: plans.filter(plan => (!filterCategory || (plan.categoryId || 'uncategorized') === filterCategory) &&
          (!annualYear || plan.annualGoals.some(goal => goal.year === annualYear))),
      });
    },

    filterByCategory(event) {
      const choice = this.data.filterCategories[Number(event.detail.value)];
      this.setData({ filterCategory: choice.id });
      this.applyPlanFilter();
    },

    showAnnualPlans(year, onlyEnrolled) {
      if (this.data.commitPending) return;
      this.setData({ mode: 'plans', annualYear: onlyEnrolled ? year : 0, preferenceYear: year, filterCategory: '' });
      this.applyPlanFilter();
      this.triggerEvent('scrolltop');
    },

    clearAnnualFilter() {
      this.setData({ annualYear: 0 });
      this.applyPlanFilter();
    },

    setPlanChoices() {
      const { categoryId, ownerId } = this.data.newPlan;
      const categoryChoices = optionsWithPrompt(
        this.data.categories.filter(category => category.enabled || category.id === categoryId), '未分类',
      );
      const ownerChoices = optionsWithPrompt(
        this.data.planOwners.filter(owner => owner.enabled || owner.id === ownerId), '不指定',
      );
      this.setData({
        categoryChoices, categoryIndex: Math.max(0, categoryChoices.findIndex(category => category.id === categoryId)),
        ownerChoices, ownerIndex: Math.max(0, ownerChoices.findIndex(owner => owner.id === ownerId)),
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

    async deletePlan(event) {
      if (this.data.busy || this.data.commitPending) return;
      const plan = this.data.plans.find(item => item.id === event.currentTarget.dataset.id);
      if (!plan) return;
      this.setData({ busy: 'delete', error: '' });
      try {
        if (!(await confirm('删除「' + plan.name + '」及其全部存款明细？账户和资产快照会保留。'))) return;
        await request('/savings/plans/' + plan.id, 'DELETE');
        this.setData({
          plans: this.data.plans.filter(item => item.id !== plan.id),
          expanded: this.data.expanded === plan.id ? '' : this.data.expanded,
        });
        this.applyPlanFilter();
        toast('计划已删除');
        await this.loadPlans();
      } catch (error) {
        this.setData({ error: error.message });
      } finally {
        this.setData({ busy: '' });
      }
    },

    openPlan() {
      this.annualDrafts = new Map();
      this.setData({
        newPlan: {
          name: '', targetAmount: '', targetDate: '', mode: 'manual', linkedAccountId: '', linkedAssetTypeId: '',
          categoryId: '', ownerId: '', annualGoal: annualForm(this.data.preferenceYear || Number(localDate().slice(0, 4))),
        },
        linkAccountIndex: 0, linkAssetTypeIndex: 0, error: '',
      });
      this.setPlanChoices();
      this.setLinkChoices('', '');
    },

    editPreferences(event) {
      if (this.data.busy || this.data.commitPending) return;
      const plan = this.data.plans.find(item => item.id === event.currentTarget.dataset.id);
      if (!plan) return;
      const year = this.data.preferenceYear || Number(localDate().slice(0, 4));
      this.annualDrafts = new Map();
      this.setData({
        editingPlan: plan,
        newPlan: {
          categoryId: plan.categoryId || '', ownerId: plan.ownerId || '',
          annualGoal: annualForm(year, plan.annualGoals.find(goal => goal.year === year)),
        },
        error: '',
      });
      this.setPlanChoices();
      this.triggerEvent('scrolltop');
    },

    pickCategory(event) {
      const categoryIndex = Number(event.detail.value);
      this.setData({ categoryIndex, 'newPlan.categoryId': this.data.categoryChoices[categoryIndex].id });
    },

    pickPlanOwner(event) {
      const ownerIndex = Number(event.detail.value);
      this.setData({ ownerIndex, 'newPlan.ownerId': this.data.ownerChoices[ownerIndex].id });
    },

    pickAnnualYear(event) {
      const year = Number(event.detail.value.slice(0, 4));
      const existing = this.data.editingPlan?.annualGoals.find(goal => goal.year === year);
      const draft = this.annualDrafts.get(year);
      this.setData({ 'newPlan.annualGoal': draft ? { ...draft } : annualForm(year, existing) });
    },

    annualInput(event) {
      const key = event.currentTarget.dataset.key;
      const draft = { ...this.data.newPlan.annualGoal, [key]: event.detail.value };
      this.annualDrafts.set(draft.year, draft);
      this.setData({ 'newPlan.annualGoal': { ...draft } });
    },

    changedAnnualGoals(plan) {
      return [...this.annualDrafts.values()].filter(draft => {
        const original = plan?.annualGoals.find(goal => goal.year === draft.year);
        if (Boolean(original) !== draft.enabled) return true;
        return draft.enabled && (draft.targetAmount.trim() !== original.targetAmount || draft.zeroBaseline !== original.zeroBaseline);
      }).map(draft => ({ ...draft, targetAmount: draft.targetAmount.trim() }));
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
      this.setLinkChoices('', '');
      this.triggerEvent('scrolltop');
    },

    closePlan() {
      this.annualDrafts = null;
      this.setData({ newPlan: null, editingPlan: null, switchingPlan: null, linkReview: null, error: '' });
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

    setLinkChoices(accountId, assetTypeId) {
      const { linkAccounts, bindings, availableLinkAssetTypes } = this.data;
      const linkAccountIndex = Math.max(0, linkAccounts.findIndex(account => account.id === accountId));
      const account = linkAccounts[linkAccountIndex];
      const used = bindings[account.id] || [];
      const linkAssetTypes = optionsWithPrompt(account.id
        ? availableLinkAssetTypes.filter(type => !used.includes(type.id))
        : [], '请选择资产类型');
      const selected = assetTypeId ?? account.defaultAssetTypeId;
      const linkAssetTypeIndex = Math.max(0, linkAssetTypes.findIndex(type => type.id === selected));
      this.setData({
        linkAccountIndex, linkAssetTypes, linkAssetTypeIndex,
        'newPlan.linkedAccountId': account.id,
        'newPlan.linkedAssetTypeId': linkAssetTypes[linkAssetTypeIndex].id,
      });
    },

    pickLinkedAccount(event) {
      const accountId = this.data.linkAccounts[Number(event.detail.value)].id;
      this.setData({ linkReview: null, error: '' });
      this.setLinkChoices(accountId);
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
        const { editingPlan, newPlan } = this.data;
        const { annualGoal, ...fields } = newPlan;
        const annualGoals = this.changedAnnualGoals(editingPlan);
        if (editingPlan) {
          const changes = {};
          if (fields.categoryId !== (editingPlan.categoryId || '')) changes.categoryId = fields.categoryId;
          if (fields.ownerId !== (editingPlan.ownerId || '')) changes.ownerId = fields.ownerId;
          if (annualGoals.length) changes.annualGoals = annualGoals;
          if (Object.keys(changes).length) {
            await request('/savings/plans/' + editingPlan.id + '/preferences', 'PUT', changes);
          }
        } else {
          await request('/savings/plans', 'POST', { ...fields, ...(annualGoals.length ? { annualGoals } : {}) });
        }
        this.closePlan();
        await this.loadPlans();
        toast(editingPlan ? '计划设置已保存' : '计划已创建');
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
      const { accounts, manualAccounts, planChoices, assetTypes, contributors } = this.data;
      const account = accounts.find(item => item.id === row.accountId);
      const linkedTypes = this.data.bindings[row.accountId] || [];
      const defaultType = linkedTypes.length > 1 ? '' : linkedTypes[0] || account?.defaultAssetTypeId;
      const assetTypeId = row.assetTypeId === undefined && row.kind === 'SNAPSHOT'
        ? assetTypes.find(type => type.id === defaultType)?.id || ''
        : row.assetTypeId || '';
      const indexOf = (items, value) => Math.max(0, items.findIndex(item => item.id === value));
      return {
        ...row,
        draftId: row.draftId || (this.nextDraftId = (this.nextDraftId || 0) + 1),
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
        contributorIndex: indexOf(contributors, row.contributorId),
      };
    },

    async parse() {
      if (this.data.busy || this.data.commitPending) return;
      const { source, month, rows } = this.data;
      if (!source.trim()) return toast('请先输入本月变动');
      if (rows.length >= 30) return toast('每次最多提交 30 条记录');
      this.setData({ busy: 'parse', error: '', parseProvider: '' });
      try {
        const { rows: parsed, provider } = await parseFinanceText(source, month, {
          scope: this.data.snapshotOnly ? 'snapshot' : 'monthly',
          catalog: this.cloudCatalog,
          fallbackEnabled: this.data.modelEnabled,
        });
        if (!parsed.length) throw new Error('没有识别到记录，可以手动添加');
        if (rows.length + parsed.length > 30) throw new Error('本次记录超过 30 条，请分批解析');
        const drafts = this.data.snapshotOnly ? parsed.map(snapshotDraft) : parsed;
        this.setData({
          rows: [...rows, ...drafts.map(row => this.decorate(row))],
          source: '', review: null, parseProvider: provider,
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
      const kind = this.data.snapshotOnly ? 'SNAPSHOT' : '';
      this.setData({ rows: [...rows, this.decorate({ kind, amount: '', date: '', note: '' })], review: null });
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
      if (key === 'kind') {
        if (['DEPOSIT', 'WITHDRAW'].includes(row.kind)) {
          row.contributorId = row.contributorId || this.data.currentContributorId || '';
        } else {
          delete row.contributorId;
        }
      }
      if (key === 'accountId' || key === 'kind') delete row.assetTypeId;
      this.setData({ ['rows[' + index + ']']: this.decorate(row), review: null, error: '' });
    },

    async reviewRows() {
      if (this.data.busy || this.data.commitPending) return;
      const { month } = this.data;
      const missingContributor = this.data.rows.findIndex(row =>
        ['DEPOSIT', 'WITHDRAW'].includes(row.kind) && !row.contributorId);
      if (missingContributor >= 0) {
        this.setData({ error: '第 ' + (missingContributor + 1) + ' 条：请选择出资人或家庭共同' });
        return;
      }
      const rows = this.data.rows.map(({ kind, planId, accountId, destinationAccountId, assetTypeId, date, amount, derivation, contributorId }) => ({
        kind, planId: planId || '', accountId: accountId || '', destinationAccountId: destinationAccountId || '',
        assetTypeId: assetTypeId || '', date, amount: amount.trim(),
        ...(derivation ? { derivation } : {}),
        ...(contributorId && ['DEPOSIT', 'WITHDRAW'].includes(kind) ? { contributorId } : {}),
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
      this.setData({ rows: [], source: '', parseProvider: '', review: null, mode: 'plans', commitPending: false, busy: '' });
      if (this.data.snapshotOnly) {
        toast('资产快照已保存');
        this.triggerEvent('snapshotsaved');
        return;
      }
      toast('月度更新已保存');
      await this.load();
    },
  },
});
