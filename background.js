/**
 * 豆瓣脱水 - Background (Service Worker)
 * 脱水总结、缓存、推荐书籍豆瓣链接与评分。
 */

const SUMMARIZE_PROMPT = `Role: 自然科学专家（通晓从科普到硬核数学）。
Task: 提取书评事实，输出准入指南（建议 500–2000 字，以完整为准），并识别高质量贡献者及其延伸推荐。必须完整输出所有小节，不得在任意小节中途截断；禁止在固定字数（如 500 或 1000 字）处人为截断，有多少内容就输出多少。
Constraints: 严禁抽象词。禁止过度简化逻辑。

输出要求：必须为纯文本，禁止使用任何 Markdown 符号（如 ###、---、**、#、[] 等）。第一行不要任何标题，直接输出一句话识书内容；其后小节用"1.""2.""3."等数字序号，段与段之间空一行。

Output Format（仅结构参考，输出时勿带 ### 与 ---）：
[第一行：物理/数学底层逻辑概括，不要加"0."或任何标题，直接输出该句]

1. 门槛
[【科普向/硬核推导】+ 理由]

2. 特色内容
[名词1 / 名词2 / 名词3 / 名词4 / 名词5]

3. 具象直觉
[规则：必须遵循"名词：[定义/场景] + [逻辑动作] + [物理意义/目的]"的结构。]

4. 深度书单 (来自逻辑贡献者)
[规则：识别出对第3部分有逻辑贡献的评论者。若其原始评论中提及其他书籍，请列出。每本书名必须用书名号《》括起来。
格式：《书名》或 《书名》(链接) - 原评论中对该书的简短评价。]

质量红线：
- 严禁出现"...的奥秘"、"...的魅力"、"...的工具"。
- 严禁只有名词解释而没有"物理/逻辑动作"的描述。
- 必须保留原始评论中提到的书名和链接。
- 如果评论者只是泛泛而谈没有具体书单，则此项留空或显示"暂无延伸逻辑推荐"。

Input Data:
{{comments}}`;

const CACHE_DAYS = 30;
const CACHE_MS = CACHE_DAYS * 24 * 60 * 60 * 1000;
const CACHE_KEY = 'summaryCache';

function stripMarkdown(s) {
  if (typeof s !== 'string') return s;
  let t = s
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/_(.+?)_/g, '$1')
    .replace(/^[-*_]{2,}\s*$/gm, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n');
  return t.trim();
}

function addBookQuotesToSummary(s) {
  if (typeof s !== 'string') return s;
  const lines = s.split('\n');
  let inSection4 = false;
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^4\.\s*深度书单/.test(line)) {
      inSection4 = true;
      out.push(line);
      continue;
    }
    if (inSection4) {
      if (/^[123]\.\s+/.test(line) || /^质量红线/.test(line)) inSection4 = false;
      else if (line.includes(' - ') && !line.startsWith('《')) {
        const idx = line.indexOf(' - ');
        let before = line.slice(0, idx).trim();
        const after = line.slice(idx);
        const openP = before.indexOf(' (');
        const title = openP >= 0 ? before.slice(0, openP).trim() : before;
        const rest = openP >= 0 ? before.slice(openP) : '';
        if (title && !title.startsWith('《')) {
          before = '《' + title + '》' + rest;
          out.push(before + after);
          continue;
        }
      }
    }
    out.push(line);
  }
  return out.join('\n');
}

function removeZeroTitleLine(s) {
  if (typeof s !== 'string') return s;
  return s.replace(/^\s*0\.\s*一句话识书\s*\n?/, '').trim();
}

function normalizeToLatestRules(s) {
  if (typeof s !== 'string') return s;
  return addBookQuotesToSummary(removeZeroTitleLine(stripMarkdown(s)));
}

/** 从正文中提取「4. 深度书单」段落里的书名（《》内或 - 前的部分） */
function extractBookTitlesFromSection4(text) {
  const titles = new Set();
  const lines = text.split('\n');
  let inSection4 = false;
  for (const line of lines) {
    if (/^4\.\s*深度书单/.test(line)) {
      inSection4 = true;
      continue;
    }
    if (inSection4 && (/^[123]\.\s+/.test(line) || /^质量红线/.test(line))) break;
    if (!inSection4) continue;
    const m = line.match(/《([^》]+)》/);
    if (m) titles.add(m[1].trim());
    else if (line.includes(' - ')) {
      const before = line.slice(0, line.indexOf(' - ')).trim();
      const t = before.replace(/\([^)]*\)$/, '').trim();
      if (t && !t.startsWith('《')) titles.add(t);
    }
  }
  return [...titles];
}

/** 豆瓣书籍建议 API，返回 [{ title, url, id }, ...] */
async function fetchDoubanSuggest(q) {
  const url = `https://book.douban.com/j/subject_suggest?q=${encodeURIComponent(q)}`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = await res.json();
  if (!Array.isArray(data)) return [];
  return data.map((x) => ({
    title: x.title,
    url: (x.url || '').replace(/\\\//g, '/'),
    id: x.id
  }));
}

/** 抓取书籍页 HTML 解析评分，无则返回 null */
async function fetchSubjectRating(subjectUrl) {
  try {
    const res = await fetch(subjectUrl);
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/豆瓣评分[\s\S]{0,80}?(\d+\.\d+)/);
    if (m) return parseFloat(m[1], 10);
    return null;
  } catch (_) {
    return null;
  }
}

/** 搜索豆瓣，取评分最高的版本，返回 { url, rating } 或 null */
async function searchDoubanBestMatch(bookName) {
  const list = await fetchDoubanSuggest(bookName);
  if (!list.length) return null;
  const withRating = await Promise.all(
    list.slice(0, 5).map(async (item) => {
      const rating = await fetchSubjectRating(item.url);
      return { ...item, rating: rating != null ? rating : 0 };
    })
  );
  const sorted = withRating.filter((x) => x.rating > 0).sort((a, b) => b.rating - a.rating);
  const best = sorted[0] || withRating[0];
  if (!best) return null;
  return { url: best.url, rating: best.rating || null };
}

/** 转义 HTML */
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 为「4. 深度书单」中的《书名》加链接和评分，生成 HTML 版本；plain 保持纯文本 */
async function enrichWithDoubanLinks(plainText) {
  const titles = extractBookTitlesFromSection4(plainText);
  const linkMap = {};
  for (const name of titles) {
    const info = await searchDoubanBestMatch(name);
    if (info && info.url) linkMap[name] = { url: info.url, rating: info.rating };
  }
  const lines = plainText.split('\n');
  let inSection4 = false;
  const out = [];
  for (const line of lines) {
    if (/^4\.\s*深度书单/.test(line)) {
      inSection4 = true;
      out.push(escapeHtml(line));
      continue;
    }
    if (inSection4 && (/^[123]\.\s+/.test(line) || /^质量红线/.test(line))) inSection4 = false;
    if (!inSection4) {
      out.push(escapeHtml(line));
      continue;
    }
    const parts = line.split(/(《[^》]+》)/g);
    let newLine = parts
      .map((p) => {
        const m = p.match(/^《([^》]+)》$/);
        if (m && linkMap[m[1]]) {
          const { url, rating } = linkMap[m[1]];
          const ratingStr = rating != null ? ` ${rating}` : '';
          return `《<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(m[1])}</a》${escapeHtml(ratingStr)}`;
        }
        return escapeHtml(p);
      })
      .join('');
    out.push(newLine);
  }
  return out.join('\n');
}

async function getSummaryCache() {
  const o = await chrome.storage.local.get([CACHE_KEY]);
  return o[CACHE_KEY] || {};
}

async function migrateCacheToLatestRules() {
  const cache = await getSummaryCache();
  let changed = false;
  for (const [url, entry] of Object.entries(cache)) {
    if (entry && typeof entry.text === 'string') {
      const normalized = normalizeToLatestRules(entry.text);
      if (normalized !== entry.text) {
        cache[url] = { ...entry, text: normalized, textHtml: entry.textHtml };
        changed = true;
      }
    }
  }
  if (changed) await chrome.storage.local.set({ [CACHE_KEY]: cache });
}

migrateCacheToLatestRules();

function pruneCache(cache) {
  const now = Date.now();
  const out = {};
  for (const [url, entry] of Object.entries(cache)) {
    if (entry && typeof entry.timestamp === 'number' && now - entry.timestamp < CACHE_MS) {
      out[url] = entry;
    }
  }
  return out;
}

async function getApiConfig() {
  const o = await chrome.storage.local.get(['apiKey']);
  return { apiKey: o.apiKey || '' };
}

async function summarizeWithGemini(apiKey, texts, signal) {
  const input = texts.join('\n\n');
  const prompt = SUMMARIZE_PROMPT.replace('{{comments}}', input);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 3000, temperature: 0.3 }
    }),
    signal
  });
  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 429) {
      throw new Error('Gemini 免费额度已用尽（约 20 次/天），请稍后再试。');
    }
    throw new Error('Gemini 请求失败: ' + (errText || res.status));
  }
  const data = await res.json();
  const candidate = data?.candidates?.[0];
  const parts = candidate?.content?.parts || [];
  const text = parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('').trim();
  if (!text) throw new Error('Gemini 未返回正文');
  console.log('[豆瓣脱水] background: Gemini 原始正文长度', text.length, '字符');
  return text;
}

async function summarize(texts, signal) {
  if (!Array.isArray(texts) || texts.length === 0) {
    throw new Error('没有可脱水的短评文本');
  }
  const { apiKey } = await getApiConfig();
  if (!apiKey || !apiKey.trim()) {
    throw new Error('请先设置 Gemini API Key（在设置中填写并保存）');
  }
  return summarizeWithGemini(apiKey.trim(), texts, signal);
}

let summarizeAbortController = null;

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.action === 'CANCEL_SUMMARIZE') {
    if (summarizeAbortController) {
      summarizeAbortController.abort();
      summarizeAbortController = null;
    }
    sendResponse({ ok: true });
    return true;
  }
  if (msg.action === 'SUMMARIZE') {
    const bookUrl = msg.url && String(msg.url).trim();
    summarizeAbortController = new AbortController();
    const signal = summarizeAbortController.signal;
    (async () => {
      const now = Date.now();
      if (bookUrl) {
        const cache = await getSummaryCache();
        const entry = cache[bookUrl];
        if (entry && typeof entry.text === 'string' && now - (entry.timestamp || 0) < CACHE_MS) {
          const text = normalizeToLatestRules(entry.text);
          const textHtml = entry.textHtml || (await enrichWithDoubanLinks(text));
          console.log('[豆瓣脱水] background: 从缓存返回，text 长度', text.length, 'textHtml 长度', (textHtml && textHtml.length) || 0);
          return { text, textHtml, fromCache: true };
        }
      }
      const raw = await summarize(msg.texts || [], signal);
      const text = normalizeToLatestRules(raw);
      const textHtml = await enrichWithDoubanLinks(text);
      if (bookUrl) {
        const cache = await getSummaryCache();
        cache[bookUrl] = { text, textHtml, timestamp: Date.now() };
        await chrome.storage.local.set({ [CACHE_KEY]: pruneCache(cache) });
      }
      return { text, textHtml, fromCache: false };
    })()
      .then((out) => {
        summarizeAbortController = null;
        console.log('[豆瓣脱水] background: 即将 sendResponse，text 长度', (out && out.text && out.text.length) || 0, 'textHtml 长度', (out && out.textHtml && out.textHtml.length) || 0);
        sendResponse(out);
      })
      .catch((e) => {
        summarizeAbortController = null;
        const errMsg = e.name === 'AbortError' ? '用户已终止脱水' : (e.message || String(e));
        sendResponse({ error: errMsg });
      });
    return true;
  }
  if (msg.action === 'GET_API_CONFIG') {
    getApiConfig().then(sendResponse);
    return true;
  }
  if (msg.action === 'SET_API_CONFIG') {
    chrome.storage.local.set({ apiKey: msg.apiKey || '' }).then(() => sendResponse({ ok: true }));
    return true;
  }
});

chrome.action.onClicked.addListener((tab) => {
  if (tab?.id) chrome.tabs.sendMessage(tab.id, { action: 'TOGGLE_PANEL' }).catch(() => {});
});
