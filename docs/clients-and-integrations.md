# 客户端与外部接入说明

> 基线源码提交：`87b34cd`。涵盖 Web 管理台（`apps/web`）、Chrome MV3 扩展（`apps/extension`）与外部 Agent 接入层（`apps/agent`）。

## 1. Web 管理台（`apps/web`）

### 1.1 页面与路由结构

应用使用 `AuthProvider` 在挂载时调用 `GET /api/auth/me` 验证登录态；未登录时渲染 `Login` 页，登录后通过 `AppShell`（桌面端左侧 `Sidebar` + 移动端顶部 `PageHeader` 与底部 `BottomNav`）承载 4 个懒加载路由：

| 路由 | 页面组件 | 核心功能 |
|------|----------|----------|
| `/` | `Dashboard` | 监控状态与任务计数概览卡片、最近 5 条任务、最近 5 条整理记录、右下角浮动「添加离线下载任务」弹窗 |
| `/tasks` | `Tasks` | 按状态 Tab（全部 / 进行中 / 完成 / 失败）筛选任务列表、展示进度与本地整理失败原因、删除云端任务 |
| `/records` | `Records` | 按状态 Tab（全部 / 成功 / 跳过 / 失败）分页查询（每页 20 条）整理历史，桌面端表格 + 移动端卡片自适应 |
| `/settings` | `Settings` | 5 大模块：`AccessTokensCard`（创建/列出/撤销 `mb_` 令牌）、`SystemStatusCard`（监控状态）、115 轮询间隔设置、媒体配置（最小体积 + `StringListCard` 视频格式）、媒体库增删改、`StringListCard` XX 清理关键词；支持脏状态检测与底部悬浮「保存配置」 |

### 1.2 前端认证、数据请求与 PWA

- **会话与 CSRF（`src/auth/AuthProvider.tsx`）**：登录或 `GET /api/auth/me` 成功后，将返回的 `csrf_token` 写入 `api.defaults.headers.common['X-CSRF-Token']`；登出时清除。
- **缓存与轮询策略（`src/lib/query-client.ts`、`src/hooks/queries.ts`）**：
  - 全局 `staleTime: 30s`、`retry: 2`、`refetchOnWindowFocus: false`；
  - `useStatus()` 每 30 秒自动轮询 `/api/status`；
  - 开发态通过 Vite 代理将相对路径 `/api` 转发到 `http://localhost:8000`。
- **任务状态语义归一（`src/types/api.ts`）**：`status === 2` 为完成、`status < 0` 为失败、其余（含 `0` 和 `1`）为进行中，与后端契约一致并配有 Vitest 回归测试（`src/types/api.test.ts`）。
- **PWA（`vite.config.ts`）**：通过 `vite-plugin-pwa` 自动更新 Service Worker，`/api/*` 使用 `NetworkFirst`（10 秒超时）。

---

## 2. Chrome MV3 浏览器扩展（`apps/extension`）

扩展版本：`0.1.10`，Manifest V3，固定了开发公钥 `key` 以保持扩展 ID 稳定。
核心设计哲学：**捕获不等于提交——永不自动提交任务，所有任务必须由用户在 Popup 中选择媒体库并点击确认。**

### 2.1 权限与脚本注入（`public/manifest.json`）

- 必需权限：`storage`、`clipboardRead`、`offscreen`
- 可选主机权限：`http://*/*`、`https://*/*`（在保存 MediaBridge 服务地址时，仅向用户请求该单一 origin 权限）
- 内容脚本（`matches: ["<all_urls>"]`，`run_at: "document_start"`，`all_frames: true`）：
  - `page-hook.js`（`world: "MAIN"`，源码位于 `src/content/page-hook.js`，构建时由 Vite 打包为独立 IIFE 经典脚本）
  - `capture.js`（默认 isolated world，源码位于 `src/content/capture.js`，构建时由 Vite 打包为独立 IIFE 经典脚本）
- 后台脚本：`service-worker.js`（`type: "module"`，接收 `magnet-captured` 后经 `captured-state.js` 同步扩展 badge，并在 `onStartup`/`onInstalled` 时校准）

### 2.2 磁力捕获与提交流程

```mermaid
flowchart LR
    Page[任意网页]
    Hook[page-hook.js MAIN world\n拦截 clipboard.writeText/write\nexecCommand copy 与 copy 事件]
    Click[capture.js 点击启发式\ndata-clipboard-text / magnet a / 同行兄弟 magnet a]
    Offscreen[service-worker → offscreen.js\n仅在 copy 事件后读取剪贴板]
    Check{magnet.js 校验\n^magnet:\?xt=urn:btih:}
    Ignore[忽略]
    Store[captured-state.js\n写 chrome.storage.local\n设置 badge='1']
    OpenPopup[service-worker\nChrome 127+ 自动 openPopup\n500ms 节流]
    Popup[Popup 界面\n读取设置与媒体库\n展示转义后的标题与磁链]
    Manual[无捕获时可手动点击\n读取剪贴板中的磁力链接]
    Action{用户操作}
    Cancel[点击取消\n清除捕获并关闭 Popup]
    Submit[POST /api/tasks\nBearer mb_ 令牌]
    Done[成功: 清空状态与 badge\n2 秒后自动关闭 Popup]
    Err[失败: 保持打开并显示错误]

    Page --> Hook --> Check
    Page --> Click --> Check
    Hook -->|copy-event| Offscreen --> Check
    Check -->|否| Ignore
    Check -->|是 2s去抖| Store --> OpenPopup --> Popup
    Manual --> Check
    Popup --> Action
    Action -->|取消| Cancel
    Action -->|发送到 MediaBridge| Submit
    Submit -->|成功| Done
    Submit -->|失败| Err
```

### 2.3 使用与安全要点

- 所有来自网页的 `document.title` 与磁力链接在 `src/popup.ts` 渲染前均经过 `escapeHtml` / `escapeAttr` 转义，防止 XSS。
- 请求服务端时显式设置 `credentials: 'omit'` 并使用 `Authorization: Bearer <mb_token>`。
- 若站点采用特殊复制逻辑未自动触发捕获，可打开 Popup 点击**「读取剪贴板中的磁力链接」**手动读取。

---

## 3. 外部 Agent 接入层（`apps/agent`）

`apps/agent/` **不是独立部署或独立打包的进程**，而是面向外部 AI Agent（如 Hermes）的接入手册与搜索 Playbook 目录，后端接口由 `apps/server` 统一提供。

### 3.1 接入原则

1. **永不自动提交**：仅向用户呈现候选资源，获得明确确认后再调用 `POST /api/tasks`。
2. **提交前必查归档**：先调用 `GET /api/agent/archive/query?q=<番号|关键词>` 去重。
3. **域路由分工**：番号域资源走 MediaBridge；TMDB 电影/剧集域走 MoviePilot。

### 3.2 标准接入工作流

```mermaid
flowchart TD
    Ask[用户给出番号或关键词]
    Query[GET /api/agent/archive/query?q=...]
    Verdict{命中 kind?}
    Archived[archived: 已归档\n直接回报路径]
    InFlight[in_flight: 在途\n提示等待，勿重复提交]
    Failed[failed: 历史失败\n展示失败信息由用户决定]
    Skipped[skipped: 历史跳过\n提示跳过记录由用户决定]
    Search[未命中: 搜索元数据与磁链\n参考 apps/agent/docs/search-playbook.md]
    Confirm{用户确认候选\n并指定媒体库?}
    Submit[POST /api/tasks\n携带 Bearer mb_ 令牌与规范 name]
    Track[轮询 GET /api/tasks 追踪进度\n完成后查归档/整理记录回报路径]

    Ask --> Query --> Verdict
    Verdict -->|archived| Archived
    Verdict -->|in_flight| InFlight
    Verdict -->|failed| Failed
    Verdict -->|skipped| Skipped
    Verdict -->|total=0| Search --> Confirm
    Confirm -->|否| Search
    Confirm -->|是| Submit --> Track
```

### 3.3 Agent 常用接口与注意事项

- 认证方式：在 Web 端 **系统设置 → 访问令牌** 创建 `mb_` 令牌，所有请求附带 `Authorization: Bearer <token>`（无需 CSRF Token）。
- `POST /api/tasks` 的 `library_name` 必须先经 `GET /api/libraries` 核对一致；`name` 建议填写规范番号以便后续 `archive/query` 子串去重命中。
- 服务探活可调用 `GET /api/status` 与 `GET /api/version`（或免认证的 `GET /health`）。
- 外部资源站点可用性实测记录见 `apps/agent/docs/search-playbook.md`。
