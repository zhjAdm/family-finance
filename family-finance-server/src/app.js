const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const { timingSafeEqual } = require('node:crypto');
const errorHandler = require('./middleware/errorHandler');
const prisma = require('./prisma');
const { boundOwnerId } = require('./services/wechat-owner');
const { login, requireSession } = require('./wechat-auth');

const dashboardRoutes = require('./routes/dashboard.routes');
const yearGoalRoutes = require('./routes/yearGoal.routes');
const ownerRoutes = require('./routes/owner.routes');
const assetTypeRoutes = require('./routes/assetType.routes');
const accountRoutes = require('./routes/account.routes');
const snapshotRoutes = require('./routes/snapshot.routes');
const savingsRoutes = require('./routes/savings.routes');
const savingsCategoriesRoutes = require('./routes/savings-categories.routes');
const optionRoutes = require('./routes/option.routes');
const exportRoutes = require('./routes/export.routes');
const goldRoutes = require('./routes/gold.routes');
const configRoutes = require('./routes/config.routes');
const wechatFamilyRoutes = require('./routes/wechat-family.routes');
const monthlyModelRoutes = require('./routes/monthly-model.routes');
const { success, error } = require('./utils/response');

const app = express();

// 中间件
app.use(cors());
app.use(morgan('dev'));
app.use(express.json());

const financeApi = express.Router();
financeApi.use(
  dashboardRoutes, yearGoalRoutes, ownerRoutes, assetTypeRoutes, accountRoutes,
  snapshotRoutes, savingsRoutes, savingsCategoriesRoutes, optionRoutes, exportRoutes, goldRoutes, configRoutes,
);

app.use('/mini-api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.post('/mini-api/session', login);
app.use('/mini-api', requireSession);
app.get('/mini-api/session', async (req, res, next) => {
  try {
    const ownerId = await boundOwnerId(prisma, req.wechat.openid);
    res.json(success({ canManageFamily: req.wechat.canManageFamily, ownerId }));
  } catch (err) { next(err); }
});
app.use('/mini-api/family', wechatFamilyRoutes);
app.use('/mini-api/monthly-model', monthlyModelRoutes);
app.use('/mini-api', financeApi);
app.use('/api', (req, res, next) => {
  const secret = Buffer.from(process.env.WEB_API_PROXY_SECRET || '');
  const supplied = Buffer.from(req.get('X-Finance-Proxy-Secret') || '');
  if (secret.length >= 32 && secret.length === supplied.length && timingSafeEqual(secret, supplied)) {
    return next();
  }
  return res.status(401).json(error('请先登录网页版', 401));
}, financeApi);

// 健康检查
app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// 错误处理
app.use(errorHandler);

module.exports = app;
