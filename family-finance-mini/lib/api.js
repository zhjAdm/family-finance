const { requestDemo } = require('./demo');

const base = 'https://finance.zhjadm.top';
const storageKey = 'family-finance-session';
const loginPage = '/pages/login/index';
let redirecting = false;

function token() {
  return wx.getStorageSync(storageKey);
}

function openLogin() {
  if (!redirecting) {
    redirecting = true;
    wx.reLaunch({ url: loginPage, complete: () => { redirecting = false; } });
  }
}

function logout() {
  wx.removeStorageSync(storageKey);
  wx.reLaunch({ url: '/pages/home/index' });
}

function handleUnauthorized(session) {
  if (token() !== session) return;
  if (session) logout();
  else openLogin();
}

function request(path, method = 'GET', data, timeout) {
  const session = token();
  if (!session) return Promise.resolve().then(() => requestDemo(path, method, data));
  return requestRemote(path, method, data, session, timeout);
}

function requestRemote(path, method, data, session, timeout = 15000) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: base + path, method, data, timeout,
      header: session ? { Authorization: 'Bearer ' + session } : {},
      success({ statusCode, data: body }) {
        if (statusCode >= 200 && statusCode < 300 && body && body.code === 0) {
          resolve(body.data);
          return;
        }
        if (statusCode === 401 && (path !== '/session' || method !== 'POST')) handleUnauthorized(session);
        reject(Object.assign(new Error((body && body.message) || '请求失败'), { data: body && body.data, statusCode }));
      },
      fail() { reject(new Error('无法连接家庭财务服务')); },
    });
  });
}

async function login() {
  const code = await new Promise((resolve, reject) => {
    wx.login({
      success: result => result.code ? resolve(result.code) : reject(new Error('微信登录失败')),
      fail: () => reject(new Error('微信登录失败')),
    });
  });
  const { token: session, demo } = await requestRemote('/session', 'POST', { code });
  if (demo) throw new Error('已提交加入申请，请等待家庭成员管理者批准');
  wx.setStorageSync(storageKey, session);
}

const snapshotCloudEnv = 'hogan-d4gvx1tg7fd1d310d';
let snapshotCloudInitialized = false;

async function requestCloudDrafts(text, month, scope, catalog) {
  const session = token();
  if (!session) throw Object.assign(new Error('请先登录家庭账本'), { statusCode: 401 });
  let response;
  try {
    if (!wx.cloud?.callFunction) throw new Error('CloudBase unsupported');
    if (!snapshotCloudInitialized) {
      wx.cloud.init({ env: snapshotCloudEnv });
      snapshotCloudInitialized = true;
    }
    response = await wx.cloud.callFunction({
      name: 'parseAssetSnapshot', config: { env: snapshotCloudEnv },
      data: { text, month, session, scope, ...(scope === 'monthly' ? { catalog } : {}) },
    });
  } catch {
    throw Object.assign(new Error('微信云解析暂时不可用，可以重试或手动添加'), { statusCode: 503 });
  }
  const { result } = response;
  if (result?.code === 0 && Array.isArray(result.data)) return result.data;
  if (result?.code === 401) handleUnauthorized(session);
  throw Object.assign(new Error(result?.message || '云开发模型返回了无效结果'), { statusCode: result?.code || 502 });
}

async function parseFinanceText(text, month, { scope, catalog, fallbackEnabled }) {
  try {
    return { rows: await requestCloudDrafts(text, month, scope, catalog), provider: 'cloud' };
  } catch (error) {
    if (!fallbackEnabled || !(error.statusCode >= 500)) throw error;
    const rows = await request('/savings/parse', 'POST', { text, month }, 32000);
    return { rows, provider: 'fallback' };
  }
}

function toast(title) {
  wx.showToast({ title, icon: 'none' });
}

function confirm(content) {
  return new Promise(resolve => wx.showModal({
    title: '请确认', content, success: ({ confirm }) => resolve(confirm), fail: () => resolve(false),
  }));
}

module.exports = { request, parseFinanceText, isLoggedIn: () => Boolean(token()), login, logout, toast, confirm };
