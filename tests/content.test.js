'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');
const script = path.join(__dirname, '..', 'extension', 'content.js');

test('fills agreement and completes both portal steps once', async () => {
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    headless: true
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      window.chrome = {
        runtime: {
          lastError: null,
          sendMessage: (_message, callback) => callback({
            enabled: true, username: 'test-user', password: 'test-password', carrier: '移动', autoAgree: window.autoAgree
          })
        }
      };
      window.loginClicks = 0;
      window.confirmClicks = 0;
    });
    await page.route('http://10.254.241.66/portal/entry/pc/authenticate*', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `
        <meta charset="utf-8"><input type="text" placeholder="用户名"><input type="password" placeholder="请输入密码">
        <input type="checkbox" id="agree"><button id="login" disabled>立即登录</button>
        <script>
          const login = document.querySelector('#login');
          const update = () => login.disabled = !(
            document.querySelector('input[type=text]').value &&
            document.querySelector('input[type=password]').value &&
            document.querySelector('#agree').checked);
          document.addEventListener('input', update);
          document.addEventListener('change', update);
          login.onclick = () => {
            window.loginClicks++;
            document.body.innerHTML = '<h2>请选择服务</h2>' +
              '<div id="telecom">电信</div><div id="mobile">移动</div><div id="unicom">联通</div>' +
              '<button id="confirm" disabled>确定</button>';
            document.querySelector('#mobile').onclick = () =>
              document.querySelector('#confirm').disabled = false;
            document.querySelector('#confirm').onclick = () => window.confirmClicks++;
          };
        </script>` }));
    await page.goto('http://10.254.241.66/portal/entry/pc/authenticate;flowParams=undefined;from=');
    await page.addScriptTag({ path: script });
    try {
      await page.waitForFunction(() => window.confirmClicks === 1, null, { timeout: 5000 });
    } catch (error) {
      console.error('portal state:', await page.evaluate(() => ({
        url: location.href,
        loginClicks: window.loginClicks,
        confirmClicks: window.confirmClicks,
        body: document.body.innerText,
        username: document.querySelector('input[type=text]')?.value,
        passwordFilled: Boolean(document.querySelector('input[type=password]')?.value),
        agreement: document.querySelector('#agree')?.checked
      })));
      throw error;
    }
    assert.deepEqual(await page.evaluate(() => [window.loginClicks, window.confirmClicks]), [1, 1]);
    await page.route(page.url(), route => route.fulfill({
      contentType: 'text/html', body: '<input readonly value="test-user"><input type="password"><input type="checkbox">'
    }));
    await page.reload();
    await page.addScriptTag({ path: script });
    assert.equal(await page.locator('input[type=password]').inputValue(), 'test-password');
    await page.evaluate(() => {
      const btn = document.createElement('div');
      btn.textContent = '立即 登录';
      btn.onclick = () => { if (document.querySelector('input[type=checkbox]').checked) window.loginClicks++; };
      document.body.append(btn);
    });
    await page.waitForFunction(() => window.loginClicks === 1, null, { timeout: 3000 });
    await page.route('**/mock-login', route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<input type="text"><input type="password"><button onclick="window.clicked=true">立即登录</button>'
    }));
    await page.route(page.url(), route => route.fulfill({
      contentType: 'text/html', body: '<iframe src="http://other.invalid/mock-login"></iframe><iframe src="/mock-login"></iframe>'
    }));
    await page.reload();
    await page.addScriptTag({ path: script });
    const local = page.frame({url:'http://10.254.241.66/mock-login'});
    await local.waitForFunction(() => window.clicked, null, { timeout: 3000 });
    assert.equal(await local.locator('input[type=password]').inputValue(), 'test-password');
    const other = page.frame({url:'http://other.invalid/mock-login'});
    assert.equal(await other.locator('input[type=password]').inputValue(), '');
    for (const [enabled, title, expected] of [[false, '免责声明协议 用户隐私协议', 0], [true, '其他授权', 0], [true, '免责声明协议 用户隐私协议', 1]]) {
      await page.route(page.url(), route => route.fulfill({contentType:'text/html; charset=utf-8', body: `
        <input type="text"><input type="password"><input type="checkbox" onclick="event.preventDefault(); document.querySelector('aside').hidden=false">
        <button onclick="window.loginClicks++">立即登录</button>
        <aside hidden>${title}<footer><button>不同意</button><button onclick="window.confirmClicks++;this.closest('aside').remove();document.querySelector('input[type=checkbox]').checked=true">同 意</button></footer></aside>`}));
      await page.reload();
      await page.evaluate(value => window.autoAgree = value, enabled);
      await page.addScriptTag({ path: script });
      if (expected) await page.waitForFunction(() => window.loginClicks, null, {timeout:3000});
      else await page.waitForTimeout(500);
      assert.deepEqual(await page.evaluate(() => [window.confirmClicks, window.loginClicks]), [expected, expected]);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
