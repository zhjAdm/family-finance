const { Router } = require('express');
const { success, error } = require('../utils/response');
const { loadModelConfig, modelConfigStatus, saveModelConfig } = require('../services/monthly-model-config');

const router = Router();

router.use((req, res, next) => {
  if (!req.wechat?.canManageFamily) return res.status(403).json(error('仅家庭管理员可管理模型配置', 403));
  next();
});

router.get('/', async (_req, res, next) => {
  try {
    res.json(success(modelConfigStatus(await loadModelConfig())));
  } catch (error) { next(error); }
});

router.put('/', async (req, res, next) => {
  try {
    res.json(success(await saveModelConfig(req.body)));
  } catch (err) {
    if (err.statusCode) return next(err);
    next(new Error('模型配置保存失败'));
  }
});

module.exports = router;
