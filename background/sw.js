/**
 * Service Worker — 在 SW 控制台调用 `searchXhs("关键字")` 触发搜索,
 * 接收搜索结果并格式化输出到 console。
 *
 * 用法:
 *   1. chrome://extensions/ → 加载 extension-minimal/ 目录
 *   2. 点 "Service Worker" 链接打开 DevTools
 *   3. 在 console 输入: await searchXhs("手冲咖啡")
 *   4. 等待 8-15 秒,搜索结果会以表格 + 详情两种形式输出
 */

// 关键字 → tabId 映射,用于结果路由
const pendingSearches = new Map();
// 最近一次搜索结果(便于 console 里检查)
let lastResults = [];

// 等待搜索 API 响应超时
const SEARCH_TIMEOUT_MS = 20000;

/**
 * 触发一次小红书搜索。
 * @param {string} keyword 搜索关键字
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs=20000] 等待搜索 API 响应的最长时间
 * @param {boolean} [opts.background=true] true=后台隐藏 tab;false=前台 tab
 * @returns {Promise<Array>} 搜索到的笔记数组
 */
async function searchXhs(keyword, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? SEARCH_TIMEOUT_MS;
  const background = opts.background ?? true;

  if (!keyword || typeof keyword !== "string") {
    throw new Error("keyword 必须是非空字符串");
  }

  const url = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&source=web_explore_feed`;

  console.log(`[xhs-minimal] ▶ 开始搜索: "${keyword}"  (超时 ${timeoutMs}ms)`);

  const tab = await chrome.tabs.create({
    url,
    active: !background,
  });

  console.debug(`[xhs-minimal] tab #${tab.id} 已打开 → ${url}`);

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      console.warn(`[xhs-minimal] ⚠ 搜索超时,可能 XHS 没发搜索请求(检查是否登录)。tab 保留供调试: #${tab.id}`);
      // 即使超时也返回空数组,不抛错便于继续调试
      resolve([]);
    }, timeoutMs);

    const onRemoved = (tabId) => {
      if (tabId !== tab.id) return;
      clearTimeout(timer);
      cleanup();
      reject(new Error(`tab #${tab.id} 被关闭`));
    };

    function cleanup() {
      clearTimeout(timer);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      pendingSearches.delete(tab.id);
    }

    pendingSearches.set(tab.id, {
      keyword,
      resolve: (notes) => {
        cleanup();
        // 自动关闭后台 tab(前台 tab 保留便于查看)
        if (background) {
          chrome.tabs.remove(tab.id).catch(() => {});
        }
        printResults(keyword, notes);
        resolve(notes);
      },
    });

    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

/**
 * 格式化输出搜索结果。
 */
function printResults(keyword, notes) {
  if (!notes || notes.length === 0) {
    console.warn(`[xhs-minimal] ✗ "${keyword}" 未搜到任何笔记`);
    return;
  }

  console.log(`\n%c[xhs-minimal] ✓ "${keyword}" 搜到 ${notes.length} 条笔记`,
    "color:#10b981;font-weight:bold;font-size:14px;");

  // 紧凑表格:标题 / 作者 / 互动 / URL
  console.table(notes.map(n => ({
    标题: (n.title || "").slice(0, 30),
    作者: (n.author || "").slice(0, 15),
    赞: n.liked_count || 0,
    收藏: n.collected_count || 0,
    评论: n.comment_count || 0,
    URL: n.url,
  })));

  // 详细列表(含 cover 链接,便于排查)
  console.groupCollapsed(`%c[xhs-minimal] 详情(${notes.length} 条)`,
    "color:#60a5fa;font-weight:bold;");
  notes.forEach((n, i) => {
    console.log(`%c#${i + 1}`, "color:#fbbf24;font-weight:bold;",
      `\n  标题: ${n.title || "(无)"}`
      + `\n  作者: ${n.author || "-"}`
      + `\n  互动: 👍${n.liked_count || 0}  ⭐${n.collected_count || 0}  💬${n.comment_count || 0}`
      + `\n  封面: ${n.cover_url || "(无)"}`
      + `\n  URL : ${n.url}`);
  });
  console.groupEnd();

  // 暴露给全局,便于后续 inspect
  lastResults = notes;
  console.log(`[xhs-minimal] 提示:最近一次结果保存在 %clastResults%c,可用 lastResults[0] 检查`,
    "color:#38bdf8;", "color:inherit;");
}

// 暴露为全局,SW console 里可直接调用
self.searchXhs = searchXhs;
self.lastResults = lastResults;
// 用 getter 让 lastResults 始终读到最新值
Object.defineProperty(self, "lastResults", {
  get() { return lastResults; },
  configurable: true,
});

// 接收 content script 转发来的搜索笔记
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.action !== "XHS_SEARCH_NOTES") return false;

  const tabId = sender.tab?.id;
  const pending = tabId != null ? pendingSearches.get(tabId) : null;

  if (pending) {
    pending.resolve(message.notes);
  } else {
    // 被动场景:用户在小红书页面里手动搜索,我们也输出
    console.log(`[xhs-minimal] 📡 监听到 XHS 搜索 API 响应 (tab=${tabId} url=${sender.tab?.url})`);
    printResults("(被动监听)", message.notes);
  }

  sendResponse({ ok: true });
  return false;
});

console.log("%c[xhs-minimal] Service Worker 已启动",
  "color:#10b981;font-weight:bold;font-size:13px;");
console.log("%c用法: await searchXhs(\"关键字\")",
  "color:#38bdf8;");
console.log("  例: await searchXhs(\"手冲咖啡\")");
console.log("  例: await searchXhs(\"vlog\", { background: false })  // 前台打开");
