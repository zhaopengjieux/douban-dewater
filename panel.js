const mainPanel = document.getElementById('mainPanel');
const minimizedBar = document.getElementById('minimizedBar');
const minStatus = document.getElementById('minStatus');
const minBook = document.getElementById('minBook');
const btnExpand = document.getElementById('btnExpand');
const btnMinimize = document.getElementById('btnMinimize');
const btnStop = document.getElementById('btnStop');
const settingsEl = document.getElementById('settings');
const toggleSettingsBtn = document.getElementById('toggleSettings');
const statusEl = document.getElementById('status');
const resultWrap = document.getElementById('resultWrap');
const resultEl = document.getElementById('result');

const PANEL_HEIGHT_EXPANDED = 560;
const PANEL_HEIGHT_MINIMIZED = 56;

let currentBookTitle = '';

function setStopButtonVisible(visible) {
  if (btnStop) btnStop.classList.toggle('hidden', !visible);
}

function minimize() {
  if (minBook) minBook.textContent = currentBookTitle || '当前书籍';
  if (minStatus) minStatus.textContent = statusEl ? statusEl.textContent || '—' : '—';
  mainPanel.classList.add('minimized');
  minimizedBar.classList.add('visible');
  try { window.parent.postMessage({ action: 'RESIZE', height: PANEL_HEIGHT_MINIMIZED }, '*'); } catch (_) {}
}

function expand() {
  mainPanel.classList.remove('minimized');
  minimizedBar.classList.remove('visible');
  try { window.parent.postMessage({ action: 'RESIZE', height: PANEL_HEIGHT_EXPANDED }, '*'); } catch (_) {}
}

window.addEventListener('message', function (e) {
  if (e.data && e.data.action === 'PAGE_CLICKED') {
    if (!mainPanel.classList.contains('minimized')) minimize();
  }
});

btnMinimize.addEventListener('click', minimize);
btnExpand.addEventListener('click', expand);

function onStopClick() {
  chrome.runtime.sendMessage({ action: 'CANCEL_SUMMARIZE' }).catch(() => {});
}
if (btnStop) btnStop.addEventListener('click', onStopClick);

(async function loadConfig() {
  const c = await chrome.runtime.sendMessage({ action: 'GET_API_CONFIG' });
  if (c) {
    document.getElementById('apiKey').value = c.apiKey || '';
    if (c.apiKey && c.apiKey.trim()) {
      settingsEl.classList.add('hidden');
      toggleSettingsBtn.textContent = '设置';
    } else {
      toggleSettingsBtn.textContent = '收起';
    }
  }
})();

toggleSettingsBtn.addEventListener('click', () => {
  const hidden = settingsEl.classList.toggle('hidden');
  toggleSettingsBtn.textContent = hidden ? '设置' : '收起';
});

document.getElementById('saveKey').addEventListener('click', async () => {
  const apiKey = document.getElementById('apiKey').value.trim();
  await chrome.runtime.sendMessage({ action: 'SET_API_CONFIG', apiKey });
  statusEl.textContent = 'API Key 已保存';
  statusEl.classList.remove('error');
});

document.getElementById('copyFull').addEventListener('click', async () => {
  const text = resultEl.textContent;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    statusEl.textContent = '已复制到剪贴板';
    statusEl.classList.remove('error');
    setTimeout(() => { statusEl.textContent = ''; }, 1500);
  } catch (_) {
    statusEl.textContent = '复制失败';
  }
});

document.getElementById('openFull').addEventListener('click', () => {
  const content = resultEl.innerHTML || '';
  const text = resultEl.textContent || '';
  if (!text) return;
  const style = 'body{font:14px/1.88 "PingFang SC",sans-serif;max-width:720px;margin:24px auto;padding:0 16px;} #result{white-space:pre-wrap;word-break:break-word;} a{color:#07c160;}';
  const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>豆瓣脱水 - 全文</title><style>' + style + '</style></head><body><div id="result">' + content + '</div></body></html>';
  chrome.tabs.create({ url: 'data:text/html;charset=utf-8,' + encodeURIComponent(html) });
});

document.getElementById('start').addEventListener('click', async () => {
  const btn = document.getElementById('start');

  btn.disabled = true;
  statusEl.textContent = '正在抓取短评…';
  statusEl.classList.remove('error');
  resultEl.textContent = '';
  resultWrap.classList.add('hidden');
  if (minimizedBar.classList.contains('visible')) {
    if (minBook) minBook.textContent = currentBookTitle || '当前书籍';
    minStatus.textContent = statusEl.textContent;
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url || !tab.url.startsWith('https://book.douban.com/subject/')) {
      statusEl.textContent = '请先在豆瓣书籍详情页打开本插件';
      statusEl.classList.add('error');
      return;
    }
    currentBookTitle = tab.title || '当前书籍页';

    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });

    const resp = await chrome.tabs.sendMessage(tab.id, { action: 'GET_SHORT_TEXTS' });
    if (!resp?.ok || !Array.isArray(resp.texts)) {
      statusEl.textContent = '未能获取短评，请刷新书籍页后再试';
      statusEl.classList.add('error');
      return;
    }
    if (resp.texts.length === 0) {
      statusEl.textContent = '当前页未抓到短评，请确认在短评区域并已配置正确选择器';
      statusEl.classList.add('error');
      return;
    }

    statusEl.textContent = `已抓取 ${resp.count} 条，正在脱水…`;
    setStopButtonVisible(true);
    if (minimizedBar.classList.contains('visible')) {
      if (minBook) minBook.textContent = currentBookTitle || '当前书籍';
      minStatus.textContent = statusEl.textContent;
    }

    const summary = await chrome.runtime.sendMessage({
      action: 'SUMMARIZE',
      texts: resp.texts,
      url: tab.url
    });
    /* 确保整个 fetch 在 background 里完成后才走到这里，再渲染 DOM */
    const textLen = summary && typeof summary.text === 'string' ? summary.text.length : 0;
    const htmlLen = summary && typeof summary.textHtml === 'string' ? summary.textHtml.length : 0;
    console.log('[豆瓣脱水] panel 收到 summary: text.length =', textLen, ', textHtml.length =', htmlLen);

    if (summary?.error) {
      statusEl.textContent = summary.error;
      statusEl.classList.add('error');
      if (minimizedBar.classList.contains('visible')) {
        if (minBook) minBook.textContent = currentBookTitle || '当前书籍';
        minStatus.textContent = statusEl.textContent;
      }
      return;
    }
    statusEl.textContent = summary.fromCache ? '已从缓存加载（30 天内）' : '脱水完成';
    if (minimizedBar.classList.contains('visible')) {
      if (minBook) minBook.textContent = currentBookTitle || '当前书籍';
      minStatus.textContent = statusEl.textContent;
    }

    if (summary.textHtml) {
      resultEl.innerHTML = summary.textHtml;
      resultEl.querySelectorAll('a').forEach((a) => { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); });
    } else {
      resultEl.textContent = summary.text || summary;
    }
    console.log('[豆瓣脱水] panel 渲染后 resultEl.textContent.length =', (resultEl.textContent || '').length);
    resultWrap.classList.remove('hidden');
  } catch (e) {
    statusEl.textContent = '失败：' + (e.message || String(e));
    statusEl.classList.add('error');
    if (minimizedBar.classList.contains('visible')) {
      if (minBook) minBook.textContent = currentBookTitle || '当前书籍';
      minStatus.textContent = statusEl.textContent;
    }
  } finally {
    setStopButtonVisible(false);
    btn.disabled = false;
  }
});
