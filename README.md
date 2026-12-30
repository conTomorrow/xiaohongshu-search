# XHS Minimal Search

**输入一个关键词，把小红书搜索结果整理成一张清晰的表。**

做选题、看竞品、找灵感，不用再一条条点开笔记手动抄标题、作者和热度。打开插件，搜你想搜的词，每篇笔记的标题、作者、点赞、收藏、评论和链接就自动汇总好，一眼就能看出哪些内容更受欢迎。

- **省时间**：不用反复翻页、截图、手工记录
- **看得清**：数据整齐排开，方便对比、筛选和整理
- **上手快**：安装后即可使用，无需额外配置

适合内容创作者、运营同学，以及任何想快速摸清某个话题在小红书上热度的人。

---

最简版小红书搜索插件 — **在 Service Worker 控制台输入关键字触发搜索,格式化输出结果**。

无构建步骤,纯 JS,加载即用。

## 架构

```
SW console: searchXhs("咖啡")
        ↓
SW: chrome.tabs.create 打开小红书搜索页
        ↓
MAIN-world sniffer.js: 劫持 fetch/XHR
        ↓ 匹配 /api/sns/web/v1/search/notes
        ↓ DFS 提取笔记 JSON → window.postMessage
        ↓
content/relay.js: chrome.runtime.sendMessage 转发到 SW
        ↓
SW: console.table + console.group 格式化输出
        ↓ 自动关闭后台 tab
```

## 使用步骤

### 1. 加载插件

1. 打开 `chrome://extensions/`
2. 开启右上角「开发者模式」
3. 点「加载已解压的扩展程序」
4. 选择 [extension-minimal/](.) 目录

### 2. 登录小红书

新开一个标签页,打开 `https://www.xiaohongshu.com/`,**确保已登录**(右上角是头像不是「登录」按钮)。

### 3. 触发搜索

1. 在 `chrome://extensions/` 找到 "XHS Minimal Search" 卡片
2. 点击「Service Worker」链接(蓝色)打开 SW DevTools
3. 在 console 输入:

```js
await searchXhs("手冲咖啡")
```

等 8-15 秒,SW 控制台会输出:

```
[xhs-minimal] ▶ 开始搜索: "手冲咖啡"  (超时 20000ms)

[xhs-minimal] ✓ "手冲咖啡" 搜到 20 条笔记

┌─────────┬──────────┬─────────┬─────┬──────┬──────┬──────────────────────────┐
│ (index) │   标题   │  作者   │ 赞  │ 收藏 │ 评论 │           URL            │
├─────────┼──────────┼─────────┼─────┼──────┼──────┼──────────────────────────┤
│    0    │ '手冲入门' │ '咖啡师' │ 523 │  89  │  12  │ 'https://...'            │
│    1    │ '...'     │ '...'   │ ... │ ...  │ ...  │ '...'                    │
└─────────┴──────────┴─────────┴─────┴──────┴──────┴──────────────────────────┘

▶ [xhs-minimal] 详情(20 条)
    #1 标题: ...
       作者: ...
       互动: 👍523  ⭐89  💬12
       封面: https://...
       URL : https://...

[xhs-minimal] 提示:最近一次结果保存在 lastResults,可用 lastResults[0] 检查
```

## API

```js
// 基本用法(后台隐藏 tab,完成后自动关闭)
await searchXhs("关键字")

// 前台打开 tab(便于看页面实际行为)
await searchXhs("关键字", { background: false })

// 自定义超时
await searchXhs("关键字", { timeoutMs: 30000 })

// 返回值是笔记数组
const notes = await searchXhs("咖啡");
console.log(notes[0]);
// {
//   url: "https://www.xiaohongshu.com/explore/xxx?xsec_token=yyy",
//   note_id: "65a1b2c3d4e5f6a7b8c9d0e1",
//   xsec_token: "ABhl6h-v",
//   title: "...",
//   author: "...",
//   cover_url: "https://sns-img-bd.xhscdn.com/...",
//   liked_count: 523,
//   collected_count: 89,
//   comment_count: 12
// }
```

## 全局变量

| 名称 | 类型 | 说明 |
|------|------|------|
| `searchXhs(keyword, opts)` | `async function` | 触发搜索 |
| `lastResults` | `Array` | 最近一次搜索结果(便于 inspect) |

## 文件结构

```
extension-minimal/
├── manifest.json       MV3 清单
├── main/
│   └── sniffer.js      MAIN-world,劫持 XHS 自己的 fetch/XHR,提取搜索 API 响应
├── content/
│   └── relay.js        isolated world,转发 postMessage 到 SW
└── background/
    └── sw.js           SW,提供 searchXhs() + 格式化输出
```

## 工作原理(关键点)

### 为什么必须用 MAIN world?

content script 跑在 isolated world,override `window.fetch` 拦截不到 XHS React app 自己发的请求 — 两边的 `fetch` 是不同实例。MAIN world 和页面共享 JS 上下文,劫持才是真的劫持。

### 为什么不直接调用 XHS API?

XHS 的 API 需要 `X-S` / `X-T` 签名(由混淆过的 JS 计算),且 cookie 带 `web_session`。直接从 SW 或 Python 调用很难伪造签名。借浏览器里 XHS 自己发请求,签名 + cookie 都现成的,我们只 hook 响应即可。

### 为什么用 `window.postMessage` 桥接?

MAIN-world 脚本无法访问 `chrome.runtime` API。必须先 postMessage 到 content script(isolated world,能用 chrome API),再转发到 SW。

## 调试

### 没搜到结果?

1. SW console 是否有 `[xhs-minimal] Service Worker 已启动` — 确认 SW 正常
2. 小红书页面 F12 console 是否有 `[xhs-minimal] sniffer installed (MAIN world)` — 确认注入
3. SW console 输入 `chrome.tabs.query({}, t => console.log(t.filter(x => x.url?.includes('xiaohongshu'))))` — 看是否有 XHS tab 打开
4. 手动在小红书页面搜索一次,看 SW console 是否有「被动监听」日志 — 验证 sniffer 工作正常

### Service Worker 显示「无效」?

重新加载扩展(`chrome://extensions/` 卡片右下角 ↻),然后关掉所有小红书 tab 重新打开。

### 搜索超时?

- 检查是否已登录小红书(未登录会卡在登录弹窗)
- 增大 `timeoutMs`: `await searchXhs("咖啡", { timeoutMs: 30000 })`
- 用前台模式看页面:`await searchXhs("咖啡", { background: false })`

## 与原项目的关系

这是从 [extension/](../extension/) 抽取的最简版本,去掉了:

- 后端集成(无 HTTP 上报、无任务队列)
- 评分 / 准入 / 推荐池
- 风控熔断 / 节流
- 画像导入(saved / liked)
- 被动采集视口监听
- 封面字节抓取
- Token 嗅探(只保留搜索笔记提取)
- TypeScript / 构建步骤

只保留**最核心的搜索触发 + 数据提取 + 格式化输出**链路,便于学习、调试、二次开发。
