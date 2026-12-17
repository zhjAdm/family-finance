const { tabs } = require('../../lib/navigation');

Component({
  properties: { selected: String },
  data: { tabs, selectedIndex: 0 },
  observers: {
    selected(name) {
      const index = tabs.findIndex(tab => tab.name === name);
      if (index >= 0) this.setData({ selectedIndex: index });
    },
  },
  methods: {
    selectTab(e) {
      this.triggerEvent('select', { name: e.currentTarget.dataset.name });
    },
  },
});
