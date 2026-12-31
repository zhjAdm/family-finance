const { createCipheriv, createDecipheriv, hkdfSync, randomBytes } = require('node:crypto');
const prisma = require('../prisma');
const { fail } = require('./savings-validation');

const MODEL_CONFIG_KEY = 'monthly_llm_private';

function encryptionKey() {
  const secret = process.env.WECHAT_SESSION_SECRET || '';
  if (Buffer.byteLength(secret) < 32) fail('服务端微信会话密钥尚未配置', 503);
  return hkdfSync('sha256', secret, '', MODEL_CONFIG_KEY, 32);
}

function encrypt(key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(value => value.toString('base64')).join('.');
}

function decrypt(value) {
  const [iv, tag, encrypted] = value.split('.').map(part => Buffer.from(part, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

async function loadModelConfig() {
  const setting = await prisma.systemConfig.findUnique({ where: { key: MODEL_CONFIG_KEY } });
  if (!setting) {
    return {
      source: 'environment',
      url: process.env.MONTHLY_LLM_URL || '',
      model: process.env.MONTHLY_LLM_MODEL || '',
      apiKey: process.env.MONTHLY_LLM_API_KEY || '',
    };
  }
  const { url, model, encryptedKey } = JSON.parse(setting.value);
  let apiKey = '';
  try {
    apiKey = decrypt(encryptedKey);
  } catch {
    // After a server secret rotation the owner can enter a new key.
  }
  return { source: 'page', url, model, apiKey };
}

function modelConfigStatus({ source, url, model, apiKey }) {
  return { source, url, model, hasKey: Boolean(apiKey), enabled: Boolean(url && model && apiKey) };
}

async function saveModelConfig(input) {
  const url = typeof input.url === 'string' ? input.url.trim() : '';
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  const suppliedKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  let endpoint;
  try { endpoint = new URL(url); } catch { fail('请输入完整的 HTTPS 接口地址'); }
  if (url.length > 500 || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || !endpoint.pathname.endsWith('/chat/completions')) {
    fail('请输入以 /chat/completions 结尾的 HTTPS 接口地址');
  }
  if (!model || model.length > 120) fail('请输入 1 至 120 个字符的模型名');
  if (suppliedKey.length > 2000 || /[\r\n]/.test(suppliedKey)) fail('请输入有效的 API 密钥');
  const current = suppliedKey ? null : await loadModelConfig();
  const apiKey = suppliedKey || (current.url === endpoint.href ? current.apiKey : '');
  if (!apiKey) fail('首次配置或更改接口地址时，请填写 API 密钥');

  const value = JSON.stringify({ url: endpoint.href, model, encryptedKey: encrypt(apiKey) });
  await prisma.systemConfig.upsert({
    where: { key: MODEL_CONFIG_KEY },
    update: { value },
    create: { key: MODEL_CONFIG_KEY, value },
  });
  return modelConfigStatus({ source: 'page', url: endpoint.href, model, apiKey });
}

module.exports = { MODEL_CONFIG_KEY, loadModelConfig, modelConfigStatus, saveModelConfig };
