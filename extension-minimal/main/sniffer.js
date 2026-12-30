/**
 * MAIN-world sniffer — 劫持小红书自己的 fetch/XHR,从搜索 API 响应里
 * 提取笔记结构化数据,通过 window.postMessage 转给 content script。
 *
 * 必须运行在 MAIN world:isolated world 里 override window.fetch
 * 拦截不到 XHS React app 自己发的请求。
 */
(function () {
  if (window.__xhsMinimalSnifferInstalled) return;
  window.__xhsMinimalSnifferInstalled = true;

  const SOURCE = "xhs-minimal-sniffer";
  const NOTE_ID_KEYS = ["note_id", "noteId", "id"];
  const TOKEN_KEYS = ["xsec_token", "xsecToken"];
  const NOTE_ID_RE = /^[0-9a-f]{24}$/i;

  function isXhsApiUrl(url) {
    return url.includes("/api/sns/web/") || url.includes("edith.xiaohongshu.com");
  }

  function isSearchApiUrl(url) {
    try {
      const u = new URL(url, "https://www.xiaohongshu.com/");
      return /^\/api\/sns\/web\/v\d+\/search\/notes(?:\/|$)/.test(u.pathname);
    } catch {
      return false;
    }
  }

  function firstString(records, keys) {
    for (const r of records) {
      for (const k of keys) {
        const v = r[k];
        if (typeof v === "string" && v.trim()) return v.trim();
      }
    }
    return "";
  }

  function firstRecord(records, keys) {
    for (const r of records) {
      for (const k of keys) {
        const v = r[k];
        if (v && typeof v === "object" && !Array.isArray(v)) return v;
      }
    }
    return null;
  }

  function firstCount(records, keys) {
    for (const r of records) {
      for (const k of keys) {
        const v = r[k];
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.floor(v);
        if (typeof v === "string" && /^\d+$/.test(v.trim())) {
          const n = Number(v);
          if (Number.isSafeInteger(n)) return n;
        }
      }
    }
    return 0;
  }

  function isRecord(v) {
    return v && typeof v === "object" && !Array.isArray(v);
  }

  function normalizeNote(raw) {
    if (!isRecord(raw)) return null;
    const wrapped = firstRecord([raw], ["note_card", "noteCard"]);
    const card = wrapped || raw;
    const records = [raw, card];

    // note_id 必须是 24 位 hex
    let noteId = "";
    for (const r of records) {
      for (const k of NOTE_ID_KEYS) {
        const v = r[k];
        if (typeof v === "string" && NOTE_ID_RE.test(v)) { noteId = v; break; }
      }
      if (noteId) break;
    }
    if (!noteId) return null;

    // 必须有笔记特征字段,避免误报
    const hasNoteField = ["display_title", "displayTitle", "title", "desc", "cover",
                          "interact_info", "interactInfo"].some(k => k in card);
    if (!wrapped && !hasNoteField) return null;

    const token = firstString(records, TOKEN_KEYS);
    const authorRec = firstRecord(records, ["user", "user_info", "userInfo", "author"]);
    const coverRec = firstRecord(records, ["cover"]);
    const interactRec = firstRecord(records, ["interact_info", "interactInfo"]);
    const metricRecs = interactRec ? [interactRec, card, raw] : [card, raw];

    const url = `https://www.xiaohongshu.com/explore/${noteId}${token ? `?xsec_token=${token}` : ""}`;
    return {
      url,
      note_id: noteId,
      xsec_token: token,
      title: firstString(records, ["display_title", "displayTitle", "title", "desc"]),
      author: authorRec
        ? firstString([authorRec], ["nickname", "nick_name", "nickName", "name"])
        : "",
      cover_url: coverRec
        ? firstString([coverRec], ["url_default", "urlDefault", "url_pre", "urlPre", "url"])
        : "",
      liked_count: firstCount(metricRecs, ["liked_count", "likedCount", "like_count"]),
      collected_count: firstCount(metricRecs, ["collected_count", "collectedCount", "collect_count"]),
      comment_count: firstCount(metricRecs, ["comment_count", "commentCount"]),
    };
  }

  function extractSearchNotes(payload, limit = 30) {
    const out = [];
    const seen = new Set();

    function walk(node) {
      if (out.length >= limit || node === null || typeof node !== "object") return;
      if (Array.isArray(node)) { for (const c of node) walk(c); return; }
      const note = normalizeNote(node);
      if (note && !seen.has(note.note_id)) {
        seen.add(note.note_id);
        out.push(note);
      }
      for (const v of Object.values(node)) walk(v);
    }
    walk(payload);
    return out;
  }

  function emit(notes) {
    if (notes.length === 0) return;
    window.postMessage({ source: SOURCE, type: "search_notes", notes }, "*");
  }

  function handlePayload(url, payload) {
    if (!isSearchApiUrl(url)) return;
    const notes = extractSearchNotes(payload);
    if (notes.length > 0) {
      console.debug(`[xhs-minimal] 搜索 API 响应:提取到 ${notes.length} 条笔记`);
      emit(notes);
    }
  }

  async function parseResponse(res) {
    try {
      const clone = res.clone();
      const text = await clone.text();
      return text ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  }

  // --- 劫持 fetch ---
  const originalFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const res = await originalFetch(input, init);
    try {
      const url = typeof input === "string"
        ? input
        : input instanceof URL ? input.href : input.url;
      if (url && isXhsApiUrl(url)) {
        const json = await parseResponse(res);
        if (json) handlePayload(url, json);
      }
    } catch { /* swallow, never break the page */ }
    return res;
  };

  // --- 劫持 XHR ---
  const XhrProto = XMLHttpRequest.prototype;
  const origOpen = XhrProto.open;
  const origSend = XhrProto.send;

  XhrProto.open = function (method, url, async, user, password) {
    this.__xhsUrl = typeof url === "string" ? url : (url && url.href) || "";
    return origOpen.call(this, method, url, async, user, password);
  };

  XhrProto.send = function (body) {
    const url = this.__xhsUrl || "";
    if (url && isXhsApiUrl(url)) {
      this.addEventListener("load", () => {
        try {
          if (this.responseType === "" || this.responseType === "text") {
            const text = this.responseText;
            if (text) handlePayload(url, JSON.parse(text));
          } else if (this.responseType === "json") {
            handlePayload(url, this.response);
          }
        } catch { /* swallow */ }
      });
    }
    return origSend.call(this, body);
  };

  console.debug("[xhs-minimal] sniffer installed (MAIN world)");
})();
