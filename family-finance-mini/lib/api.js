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

function exportFile(name) {
  const session = token();
  if (!session) return toast('请登录家庭账本后导出');
  wx.downloadFile({
    url: base + '/export/' + name,
    header: session ? { Authorization: 'Bearer ' + session } : {},
    success(result) {
      if (result.statusCode === 401) return handleUnauthorized(session);
      if (result.statusCode !== 200) return toast('导出失败');
      if (!wx.shareFileMessage) return toast('请更新微信后再导出');
      wx.shareFileMessage({ filePath: result.tempFilePath, fileName: name });
    },
    fail: () => toast('导出失败'),
  });
}

function toast(title) {
  wx.showToast({ title, icon: 'none' });
}

function confirm(content) {
  return new Promise(resolve => wx.showModal({
    title: '请确认', content, success: ({ confirm }) => resolve(confirm), fail: () => resolve(false),
  }));
}

module.exports = { request, isLoggedIn: () => Boolean(token()), login, logout, exportFile, toast, confirm };
