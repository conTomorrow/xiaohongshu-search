/**
 * Content script (isolated world) — 桥接 MAIN-world sniffer 和
 * background service worker。
 *
 * MAIN-world 脚本无法直接访问 chrome.runtime API,必须通过
 * window.postMessage 把数据送到 isolated world,这里再转发给 SW。
 */
(function () {
  if (window.__xhsMinimalRelayInstalled) return;
  window.__xhsMinimalRelayInstalled = true;

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "xhs-minimal-sniffer") return;

    if (data.type === "search_notes" && Array.isArray(data.notes)) {
      chrome.runtime.sendMessage({
        action: "XHS_SEARCH_NOTES",
        notes: data.notes,
        page_url: location.href,
      }).catch(() => { /* SW 可能休眠,忽略 */ });
    }
  });

  console.debug("[xhs-minimal] relay installed (isolated world)");
})();
