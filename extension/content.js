'use strict';

(() => {
  if (!location.pathname.startsWith('/portal/')) return;

  const normalize = (value) => (value || '').replace(/\s+/g, ' ').trim();
  const visible = (element) => Boolean(element && element.getClientRects().length &&
    getComputedStyle(element).visibility !== 'hidden');
  const buttons = () => [...document.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]')]
    .filter(visible);
  const textOf = (element) => normalize(element.innerText || element.textContent || element.value);
  const buttonNamed = (name) => buttons().find((element) => textOf(element) === name);
  function loginButton(root) {
    const named = (el) => visible(el) && /^(立即)?登录$/.test(textOf(el).replace(/\s/g, ''));
    return [...root.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]')].find(named) ||
      [...root.querySelectorAll('a, div, span')].find(el => named(el) &&
        (el.onclick || getComputedStyle(el).cursor === 'pointer' || el.classList.contains('login-btn')));
  }

  function setInput(element, value) {
    const view = element.ownerDocument.defaultView;
    const setter = Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value').set;
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function findCarrier(name) {
    return [...document.querySelectorAll('button, [role="button"], label, div, span')]
      .filter((element) => visible(element) && textOf(element) === name)
      .sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)[0];
  }

  let loginSubmitted = false;
  let serviceSubmitted = false;
  let serviceChoosing = false;
  let scheduled = false;

  let lastStep;
  function report(step) {
    if (lastStep === step) return;
    lastStep = step;
    try { chrome.runtime.sendMessage({ type: 'campus-step', step }, () => void chrome.runtime.lastError); } catch {}
  }
  if (/^\/portal\/entry\/pc\/finish(?:;|\/|$)/.test(location.pathname)) {
    report('已到认证完成页');
    return;
  }
  report('认证页脚本已启动');
  chrome.runtime.sendMessage({ type: 'campus-config' }, (settings) => {
    if (chrome.runtime.lastError || !settings) return report('设置读取失败');
    if (!settings.enabled) return report('自动登录未启用');
    if (!settings.username || !settings.password) return report('账号或密码设置不完整');

    let confirmed = false;
    const opened = new WeakSet();
    function handlePanel(docs) {
      if (!/^\/portal\/entry\/pc\/authenticate(?:;|\/|$)/.test(location.pathname)) return false;
      const matches = [];
      for (const doc of docs) {
        const controls = [...doc.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"], .el-button, .ant-btn')].filter(visible);
        const named = name => controls.filter(el => textOf(el).replace(/\s/g, '') === name);
        const yes = named('同意');
        const no = named('不同意');
        if (yes.length !== 1 || no.length !== 1) continue;
        for (let panel = yes[0].parentElement; panel && panel !== doc.body; panel = panel.parentElement) {
          if (!panel.contains(no[0])) continue;
          const text = panel.innerText.replace(/\s/g, '');
          if (text.includes('免责声明协议') && text.includes('用户隐私协议') && !panel.querySelector('input[type=password]')) {
            matches.push(yes[0]);
            break;
          }
          if (panel.matches('dialog, [role=dialog], [aria-modal=true]')) break;
        }
      }
      if (!matches.length) return false;
      if (settings.autoAgree !== true || matches.length !== 1) {
        report('等待手动确认校园网协议');
        return true;
      }
      const button = matches[0];
      if (confirmed || button.matches(':disabled, .disabled, .is-disabled, [aria-disabled=true]') || getComputedStyle(button).pointerEvents === 'none') return true;
      confirmed = true;
      report('已点击校园网协议同意');
      button.click();
      schedule();
      return true;
    }

    function run() {
      observer.disconnect();
      watch(document);
      const serviceHeading = [...document.querySelectorAll('h1, h2, h3, div, span')]
        .some((element) => visible(element) && textOf(element) === '请选择服务');
      if (serviceHeading) {
        if (serviceSubmitted || serviceChoosing) return;
        report('已进入运营商选择');
        const carrier = findCarrier(settings.carrier || '移动');
        const confirm = buttonNamed('确定');
        if (!carrier || !confirm) return;
        serviceChoosing = true;
        carrier.click();
        // Selection may enable the confirmation button in the next render.
        setTimeout(() => {
          const ready = buttonNamed('确定');
          if (ready && !ready.disabled) {
            serviceSubmitted = true;
            ready.click();
          }
          serviceChoosing = false;
        }, 100);
        return;
      }

      if (serviceSubmitted) return;
      const frames = [...document.querySelectorAll('iframe')].filter(el => visible(el) && el.clientWidth && el.clientHeight);
      const docs = [document];
      for (const frame of frames) {
        frame.addEventListener('load', schedule);
        const doc = frame.contentDocument;
        if (!doc || !doc.documentElement || doc.location.origin !== location.origin) continue;
        watch(doc);
        docs.push(doc);
      }
      if (handlePanel(docs) || loginSubmitted) return;
      const fields = docs.flatMap(doc => [...doc.querySelectorAll('input')].filter(visible));
      const passwords = fields.filter(el => el.type === 'password');
      if (!passwords.length) {
        if (fields.some(el => /密码/.test(el.placeholder))) return report('密码提示框不是标准密码控件');
        if (frames.length > docs.length - 1) return report('内嵌页跨源或尚未加载，已跳过');
        return report(docs.length > 1 ? '同源内嵌页也未找到密码框' : '主页面未找到可见密码框');
      }
      if (passwords.length !== 1) return report('发现多个密码框');
      const password = passwords[0];
      const doc = password.ownerDocument;
      const root = password.closest('form') || doc;
      if (doc !== document) {
        if (!loginButton(root)) return report('内嵌页未识别登录按钮');
        if (password.form && new URL(password.form.action, doc.baseURI).origin !== location.origin) return report('内嵌表单目标跨源，已跳过');
      }
      if (!/^\/portal\/entry\/pc\/authenticate(?:;|\/|$)/.test(location.pathname) && !loginButton(root)) return report('未识别登录页面');
      const candidates = fields.slice(0, fields.indexOf(password)).filter(el =>
        root.contains(el) && ['text', 'tel', 'number', 'email'].includes(el.type));
      const username = candidates.find(el => el.value === settings.username) ||
        candidates.find(el => /学号|用户|账号|帐号|user|account/i.test(`${el.placeholder} ${el.name} ${el.id} ${el.autocomplete}`)) ||
        (candidates.length === 1 ? candidates[0] : null);
      if (!username) return report('未定位到唯一学号框');
      if (username.value && username.value !== settings.username) return report('页面账号与设置不一致');
      if (password.value && password.value !== settings.password) return report('密码框已有其他内容');
      if (!username.value && !username.readOnly && !username.disabled) setInput(username, settings.username);
      if (username.value !== settings.username) return report('学号框不可写');
      if (password.readOnly || password.disabled) return report('密码框只读或禁用');
      if (!password.value) setInput(password, settings.password);
      const login = loginButton(root);
      if (password.value !== settings.password) return report('密码填写未生效');
      if (!login) return report('已填写，未找到登录按钮');
      const agreement = root.querySelector('input[type="checkbox"]');
      if (agreement && !agreement.checked && !opened.has(agreement)) {
        opened.add(agreement);
        agreement.click();
        schedule();
        return;
      }
      if (agreement && !agreement.checked) return report('协议未勾选');
      if (!agreement) {
        const customAgreement = root.querySelector('[role="checkbox"]');
        if (customAgreement?.getAttribute('aria-checked') === 'false' && !opened.has(customAgreement)) {
          opened.add(customAgreement);
          customAgreement.click();
          schedule();
          return;
        }
        if (customAgreement?.getAttribute('aria-checked') === 'false') return report('自定义协议未勾选');
      }
      if (!login.isConnected || login.disabled || login.getAttribute('aria-disabled') === 'true' ||
          login.matches('.disabled, .is-disabled') || getComputedStyle(login).pointerEvents === 'none') return report('已填写，登录按钮不可用');
      loginSubmitted = true;
      report(doc === document ? '尝试点击登录' : '同源内嵌页尝试点击登录');
      login.click();
    }

    function schedule() {
      if (scheduled) return;
      scheduled = true;
      setTimeout(() => { scheduled = false; run(); }, 100);
    }
    const observer = new MutationObserver(schedule);
    const watch = doc => observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true,
      characterData: true, attributeFilter: ['disabled', 'class', 'style', 'readonly', 'type', 'aria-disabled', 'aria-checked'] });
    run();
    // Some portals initialize form values without changing DOM attributes.
    for (const delay of [350, 1000, 2500]) setTimeout(() => {
      if (!loginSubmitted && !serviceSubmitted) run();
    }, delay);
  });
})();
