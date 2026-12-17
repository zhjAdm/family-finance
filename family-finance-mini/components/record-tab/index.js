const recordPage = require('../../lib/record-page');

const { data, onLoad, onShow, onPullDownRefresh, ...methods } = recordPage(true);

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { type: String },
  data,
  lifetimes: {
    attached() { onLoad.call(this, { type: this.data.type }); },
  },
  methods: { ...methods, refresh: onShow },
});
