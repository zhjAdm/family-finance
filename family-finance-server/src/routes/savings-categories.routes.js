const { Router } = require('express');
const prisma = require('../prisma');
const { success, error } = require('../utils/response');
const { fail, id } = require('../services/savings-validation');

const router = Router();

function categoryName(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 50) fail('分类名称须为 1 到 50 个字符');
  return value.trim();
}

router.get('/savings-categories', async (_req, res, next) => {
  try {
    res.json(success(await prisma.financeSavingsCategory.findMany({ orderBy: { id: 'asc' } })));
  } catch (exception) { next(exception); }
});

async function saveCategory(req, res, next) {
  try {
    const data = { name: categoryName(req.body.name) };
    const category = req.params.id
      ? await prisma.financeSavingsCategory.update({ where: { id: id(req.params.id, '分类') }, data })
      : await prisma.financeSavingsCategory.create({ data });
    res.status(req.params.id ? 200 : 201).json(success(category));
  } catch (exception) {
    if (exception.code === 'P2002') return res.status(409).json(error('已有同名存款计划分类', 409));
    next(exception);
  }
}

router.post('/savings-categories', saveCategory);
router.put('/savings-categories/:id', saveCategory);
router.put('/savings-categories/:id/:action', async (req, res, next) => {
  try {
    const { action } = req.params;
    if (!['enable', 'disable'].includes(action)) fail('请选择启用或停用');
    const category = await prisma.financeSavingsCategory.update({
      where: { id: id(req.params.id, '分类') }, data: { enabled: action === 'enable' },
    });
    res.json(success(category));
  } catch (exception) { next(exception); }
});

module.exports = router;
