/**
 * 豆瓣脱水 - Content Script
 * 在豆瓣书籍详情页抓取短评文本，供 popup 发送给 AI 脱水。
 *
 * 【你需要做的】在真实豆瓣书籍短评页（如 book.douban.com/subject/xxx/）打开开发者工具 (F12)，
 * 在「短评」区域右键 → 检查，确认：
 * 1. 每条短评的「容器」元素的 class（例如 comment-item 或别的）
 * 2. 短评「正文」所在元素的 class（例如 short 或别的）
 * 把下面两个常量改成你看到的真实 class，只填 class 名，不要加点或标签。
 */
(function () {
  'use strict';
  if (window.__DOUBAN_DEWATER_LISTENER_REGISTERED) return;
  window.__DOUBAN_DEWATER_LISTENER_REGISTERED = true;

  const COMMENT_ITEM_CLASS = (typeof window.COMMENT_ITEM_CLASS !== 'undefined' ? window.COMMENT_ITEM_CLASS : 'comment');
  const SHORT_TEXT_CLASS = (typeof window.SHORT_TEXT_CLASS !== 'undefined' ? window.SHORT_TEXT_CLASS : 'short');

  function getShortTexts() {
  const containerSelector = `.${COMMENT_ITEM_CLASS}`;
  const textSelector = `.${SHORT_TEXT_CLASS}`;
  const items = document.querySelectorAll(containerSelector);
  const texts = [];
  items.forEach((item) => {
    const el = item.querySelector(textSelector);
    if (el && el.textContent) {
      texts.push(el.textContent.trim());
    }
  });
  return texts;
}

/** 执行一次抓取，返回 { texts, count } 供 popup 读取 */
function collect() {
  const texts = getShortTexts();
  return { texts, count: texts.length };
}

/** 查找并返回“加载更多”按钮或“下一页”链接 */
function getLoadMoreEl() {
  const texts = ['加载更多', '更多短评', '后页', '下一页'];
  for (const t of texts) {
    const a = document.evaluate(
      `//a[contains(text(),"${t}")]`,
      document,
      null,
      XPathResult.FIRST_ORDERED_NODE_TYPE,
      null
    ).singleNodeValue;
    if (a) return a;
  }
  const btn = document.querySelector('.short-comment-btn, .comment-more a, .paginator .next a');
  return btn || null;
}

/** 等待 ms 毫秒 */
function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** 尝试加载至多 10 页短评（当前 1 页 + 再点 9 次“加载更多”） */
async function loadUpTo10Pages() {
  const totalPages = 10;
  for (let i = 0; i < totalPages - 1; i++) {
    const el = getLoadMoreEl();
    if (!el) break;
    el.click();
    await wait(1800);
  }
}

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.action === 'GET_SHORT_TEXTS') {
      try {
        const { texts, count } = collect();
        sendResponse({ ok: true, texts, count });
      } catch (e) {
        sendResponse({ ok: false, texts: [], count: 0, error: e.message });
      }
      return true;
    }
    if (msg.action === 'TOGGLE_PANEL' || msg.action === 'SHOW_PANEL') {
      ensureFloatingPanel();
      const wasVisible = root.classList.contains('dewater-visible');
      const visible = msg.action === 'SHOW_PANEL' ? true : !wasVisible;
      root.classList.toggle('dewater-visible', visible);
      root.style.display = visible ? 'block' : 'none';
      root.style.height = visible ? '560px' : '';
      return true;
    }
    return true;
  });

  let root, iframe, extensionOrigin;
  function ensureFloatingPanel() {
    if (root) return;
    extensionOrigin = new URL(chrome.runtime.getURL('')).origin;
    root = document.createElement('div');
    root.id = 'douban-dewater-root';
    root.className = 'douban-dewater-panel';
    root.style.cssText = 'position:fixed;top:16px;right:16px;width:420px;height:560px;z-index:2147483647;border-radius:12px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.2);border:1px solid #ddd;display:none;background:#fafafa;';
    iframe = document.createElement('iframe');
    iframe.id = 'douban-dewater-iframe';
    iframe.style.cssText = 'width:100%;height:100%;border:none;';
    iframe.src = chrome.runtime.getURL('panel.html');
    root.appendChild(iframe);
    document.body.appendChild(root);

    window.addEventListener('message', function (e) {
      if (e.origin !== extensionOrigin || !e.data || e.data.action !== 'RESIZE') return;
      if (root && e.source === iframe.contentWindow) {
        root.style.height = (e.data.height || 560) + 'px';
      }
    });
  }

  document.addEventListener('click', function (ev) {
    if (!root || !root.classList.contains('dewater-visible')) return;
    if (root.contains(ev.target)) return;
    try {
      if (iframe && iframe.contentWindow) {
        iframe.contentWindow.postMessage({ action: 'PAGE_CLICKED' }, '*');
      }
    } catch (_) {}
  }, true);
})();
