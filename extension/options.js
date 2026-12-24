'use strict';

const form = document.getElementById('settings');
const username = document.getElementById('username');
const password = document.getElementById('password');
const carrier = document.getElementById('carrier');
const enabled = document.getElementById('enabled');
const autoAgree = document.getElementById('autoAgree');
const status = document.getElementById('status');

function renderHistory(entries = []) {
  document.getElementById('history').textContent = entries.slice().reverse().map(({time, step}) =>
    `${new Date(time).toLocaleTimeString('zh-CN')}  ${step}`).join('\n') || '暂无记录';
}
chrome.storage.local.get('history').then(data => renderHistory(data.history));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.history) renderHistory(changes.history.newValue);
});

chrome.storage.local.get(['username', 'password', 'carrier', 'enabled', 'autoAgree']).then((saved) => {
  autoAgree.checked = saved.autoAgree === true;
  username.value = saved.username || '';
  carrier.value = saved.carrier || '移动';
  enabled.checked = saved.enabled !== false;
  password.required = !saved.password;
  password.placeholder = saved.password ? '已保存；留空保持原密码' : '请输入密码';
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = { username: username.value.trim(), carrier: carrier.value, enabled: enabled.checked, autoAgree: autoAgree.checked };
  if (password.value) data.password = password.value;
  try {
    await chrome.storage.local.set(data);
    password.value = '';
    password.required = false;
    password.placeholder = '已保存；留空保持原密码';
    status.textContent = '已保存。下次出现校园网登录页时自动连接。';
  } catch {
    status.textContent = '保存失败，请重试。';
  }
});
