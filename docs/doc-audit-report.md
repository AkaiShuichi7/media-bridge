# 原项目文档错误、过时与遗漏内容审计报告

> 审计基线：仓库提交 `87b34cd`。本报告记录了审计阶段发现的全部原有 `.md` / `docs/` 文档问题以及 7 项源码内瑕疵。**以下所有文档错误与源码问题均已在当前工作区完成修复**（保留原文与源码对比记录，便于评审与追溯）。

---

## 审计与修复总览

| 文件路径 | 问题等级 | 修复状态 | 核心问题摘要 |
|---------|---------|---------|-------------|
| `apps/server/README.md` | **严重** | ✅ 已修复 | 任务状态码写反、完全缺失认证/CSRF/多个新接口、Docker 指向旧仓库旧镜像且配置只读挂载会破坏保存、旧配置格式、日志路径与删除语义错误等 10 余处错误 |
| `apps/web/README-BACKEND.md` | **严重** | ✅ 已修复 | 旧版 `apps/server/README.md` 的静态复制副本，已改为指向统一真源文档的指引页 |
| `apps/server/AGENTS.md` | **严重** | ✅ 已修复 | 写错 `PUT /api/config` 持久化行为、写错数据库 URL 写死、过时的 lifespan / `app.state` 描述 |
| `README.md` | **中等** | ✅ 已修复 | Nginx 暴露文档端点描述与实际相反、配置示例使用已废弃的扁平 `cloud.cookies`、115 短名字段笔误、workflow 描述滞后 |
| `docs/architecture/project-flow.md` | **中等** | ✅ 已修复 | 基线号滞后、架构图中 `TaskMonitor` 直接连 `DB`/`Organizer` 与源码不符、任务流漏 Agent 入口与 `skipped` 命中分支、状态与日志细节偏差 |
| `docs/architecture/project-flow.html` | **中等** | ✅ 已修复 | 第 5 节与第 4 节排版顺序颠倒、基线号与 md 不一致、缺少 `agent`/`version` 路由标注与第 4 节 SVG 图、与 md 共有的连线及日志偏差 |
| `apps/agent/README.md` | **中等** | ✅ 已修复 | 仍写“本地预留可独立打包的 Agent”，与同目录 `AGENTS.md` 及根 `README.md` 矛盾 |
| `AGENTS.md` & `CONTEXT.md` | **轻中** | ✅ 已修复 | 仍将 `apps/agent` 标为“本地 Agent（预留）”，与现行定位矛盾 |
| `GLOSSARY.md` | **轻中** | ✅ 已修复 | `CloudService` 短名字段写错 `sz`、`CloudTaskStatus` 换算模块路径写错、离线任务生命周期列举不完整 |
| `apps/agent/AGENTS.md` | **轻中** | ✅ 已修复 | 硬编码私有内网/公网域名、归档路径示例多出 `xx-` 前缀、解读口径遗漏 `skipped` |
| `apps/extension/README.md` | **轻微** | ✅ 已修复 | 剪贴板读取触发时机描述与代码略有出入、UI 按钮文案与中文界面不一致 |

---

## 逐文件详细错误清单

### 1. `apps/server/README.md`（严重过时）

1. **【严重错误】任务 `status` 状态码定义写反（L274、L519）**
   - 原文：`status 枚举值: 0=进行中, 1=失败, 2=完成`；TS 类型 `status: 0 | 1 | 2; // 0=进行中, 1=失败, 2=完成`
   - 源码依据（`apps/server/app/schemas/cloud_types.py:35-62`、`apps/server/app/api/tasks.py:116-125`）：实际口径为 **`2`=完成、负数（统一映射为 `-1`）=失败、`1`=等待中、`0`=下载中**。`1` 绝对不是失败！
2. **【严重错误】完全遗漏全局认证、CSRF 与 8 个现有 API 端点（L156-491）**
   - 原文：错误码表仅含 `200 / 404 / 422 / 500`，只列了 11 个接口。
   - 源码依据（`apps/server/main.py:51-72`、`app/api/auth.py`、`app/api/agent.py`、`app/api/system.py`）：
     - 所有 `/api/*`（除 `POST /api/auth/login`）均需认证（Cookie + `X-CSRF-Token` 或 `Bearer mb_...`），会返回 `401` / `403` / `503`。
     - 遗漏了 6 个认证接口（`/api/auth/login`、`logout`、`me`、`POST/GET /api/auth/tokens`、`DELETE /api/auth/tokens/{token_id}`）、`GET /api/agent/archive/query` 和 `GET /api/version`（后者直接返回裸 JSON，不包 `ApiResponse`）。
3. **【严重错误】Docker 部署说明全面过时且含破坏性配置（L97-153）**
   - 原文：
     - 仓库地址：`https://github.com/AkaiShuichi7/media-bridge-backend.git`
     - 镜像名：`akaishuichiw/media-bridge-backend:latest`
     - 端口：`-p 8000:8000`
     - 挂载：`-v $(pwd)/config.yaml:/app/config.yaml:ro`、`-v $(pwd)/data:/app/data`
   - 源码依据（`infra/docker-compose.yml`、`infra/Dockerfile`、`apps/server/app/api/config.py:93`）：
     - 现已合并至 monorepo `AkaiShuichi7/media-bridge`，镜像为 `akaishuichiw/mediabridge:latest`，容器端口映射为 `8080:80`，数据库目录挂载为 `../db:/app/db`。
     - **`config.yaml` 不可挂 `:ro`**：`PUT /api/config` 会写回配置文件，只读挂载会导致设置保存报错。
     - 环境变量表缺失 `DATABASE_URL`、`LOG_LEVEL`、`MEDIABRIDGE_ADMIN_USERNAME`、`MEDIABRIDGE_ADMIN_PASSWORD`、`MEDIABRIDGE_COOKIE_SECURE`。
4. **【错误】`config.yaml` 示例使用已废弃的旧顶层 `p115:` 结构（L67-71）**
   - 原文：`p115: { cookies, poll_interval_min, poll_interval_max }`
   - 源码依据（`apps/server/app/core/config.py:16-84`、`config.example.yaml`）：现行顶层为 `database`、`cloud`（含 `poll_interval_min`/`poll_interval_max` 与 `p115.cookies`）、`media`。
5. **【错误】`DELETE /api/tasks/{task_id}` 行为描述不实（L335）**
   - 原文：`从数据库和监控列表中删除任务`
   - 源码依据（`apps/server/app/api/tasks.py:175-198`）：仅调用 `cloud_service.delete_offline_task(task_id)` 删除 115 云端任务，**不会删除本地数据库 `offline_task` 记录**。
6. **【错误】`GET /api/organize/records` 状态值与返回字段错误（L360-380、L536-543）**
   - 原文：状态过滤示例写 `completed`，返回项只有 `id/file_name/source_path/target_path/status/created_at`。
   - 源码依据（`apps/server/app/api/organize.py:51-64`、`app/services/file_organizer.py:237-275`）：状态值只有 `success` / `skipped` / `failed`（没有 `completed`）；返回项额外包含 `original_name`、`organized_name`、`error_message`。
7. **【错误】`GET /api/tasks` 参数与字段缺失（L270-301、L516-522）**
   - 缺失查询参数 `page`、`page_size`、`status`；缺失 `TaskItem.error_message`；接口实际返回 115 云端任务列表并合并本地 `error_message` 与 `organize_failed` 覆盖，而非“所有监控中的任务”。
8. **【错误】`PUT /api/config` 请求参数表字段名混乱且遗漏可更新字段（L424-430、L574-579）**
   - 原文表格把字段名写成 `cloud.poll_interval_min` / `cloud.poll_interval_max`，但实际 API 键名仍是 `p115.poll_interval_min` / `p115.poll_interval_max`；同时遗漏了 `media.video_formats`、`media.libraries`、`media.xx` 三个可更新字段。
9. **【错误】日志文件路径描述不实（L639）**
   - 原文：`应用日志记录在 logs/app.log`
   - 源码依据（`apps/server/main.py:22-25`）：loguru 仅配置输出到 `sys.stderr`，并未写任何文件日志。
10. **【错误】Python 版本、测试数与项目目录注释过时（L12、L44、L606）**
    - 原文写 `Python 3.14+`、`132 个测试`、`app/core/ (115 客户端、配置加载)`。
    - 源码依据：`pyproject.toml` 已对齐为 `>=3.12`（与 Dockerfile `python:3.12-slim` 一致）；`tests/` 共有 15 个测试文件、**221** 个测试用例；115 客户端在 `app/services/p115_client.py`，`app/core/` 放的是 `config`/`container`/`database`/`dependencies`；目录树还漏了 `app/utils/`。
11. **【不准确】`xx-片商` 目标路径模板过简（L37）**
    - 原文：`{target}/{片商}/{番号}/{番号}.ext`
    - 源码依据（`apps/server/app/services/fanhao_parser.py:112-136`）：实际为 `{target_dir}/{producer}/{fanhao}/{处理后文件名}`，文件名可能保留 `-C`、`-CD1` 等后缀，并非固定 `{番号}.ext`。

---

### 2. `apps/web/README-BACKEND.md`（严重过时冗余副本）

- 该文件是早期 `apps/server/README.md` 的复制版本（缺少 Docker 章节），完整继承了上述第 1、2、4、5、6、7、8、9、10、11 条全部错误。
- 建议直接移除或改为指向 `docs/api-reference.md`。

---

### 3. `apps/server/AGENTS.md`（多处核心事实错误）

1. **【严重错误】`PUT /api/config` 持久化行为描述完全相反（L34）**
   - 原文：`PUT /api/config 只改内存中的 app.state.config，不会写回 config.yaml`
   - 源码依据（`apps/server/app/api/config.py:92-95`、`app/core/config.py:168-190`）：实际会通过 `save_config()` **校验并写回 `config.yaml`**，且运行时配置挂在 `app.state.container.config`。
2. **【严重错误】数据库路径写死描述错误（L32）**
   - 原文：`SQLite 路径写死为 ./db/data.db（见 app/core/database.py）`
   - 源码依据（`apps/server/app/core/database.py:19-21`、`app/core/config.py:68-74`）：已支持 `DATABASE_URL` 环境变量与 `config.yaml` 中 `database.url` 覆盖，默认才为 `sqlite+aiosqlite:///./db/data.db`。
3. **【错误】顶层配置键遗漏 `database`（L16）**
   - 原文：`配置顶层键是 cloud 和 media`
   - 源码依据（`apps/server/app/core/config.py:77-84`）：顶层键包含 `database`（可选）、`cloud`、`media`。
4. **【错误】lifespan 与测试依赖注入描述过时（L24、L48）**
   - 原文（L24）：遗漏了 `AppContainer`、`AuthService.initialize()`、`OfflineTaskService` 创建及 shutdown 时的 `PathCache.cleanup()`。
   - 原文（L48）：`API 测试大量通过 app.state 注入 mock 依赖` → 实际（`tests/test_api.py:121-140`）已统一经 `app.state.container` 注入。
5. **【不准确】Compose 挂载路径表述偏差（L33）**
   - 原文：`Docker Compose 挂载 ./config.yaml、./db、./logs` → 实际 `infra/docker-compose.yml` 使用相对路径 `../config.yaml`、`../db`、`../logs`。

---

### 4. `README.md`（根目录）

1. **【错误】Nginx 暴露 FastAPI 文档端点描述与配置完全相反（L66）**
   - 原文：`FastAPI 文档端点（/docs、/redoc、/openapi.json）未通过内置 Nginx 暴露，除非确有必要不要加到公网反代`
   - 源码依据（`infra/nginx/nginx.conf:16-22`）：内置 Nginx **已配置反代** `location ~ ^/(docs|redoc|openapi\.json|health)$`。
2. **【错误】配置示例使用了已废弃的旧扁平 `cloud.cookies` 结构且漏掉 `database`（L122-128）**
   - 原文：在 `cloud:` 下直接写 `cookies: "..."`
   - 源码依据（`apps/server/app/core/config.py:16-28, 95-113`）：标准结构为 `cloud.p115.cookies`；`cloud.cookies` 仅作为旧扁平结构的兼容回退存在。
3. **【错误】115 短名字段笔误（L152）**
   - 原文：`fid`/`n`/`sz`/`cid`
   - 源码依据（`apps/server/app/schemas/cloud_types.py:13-19`）：文件大小字段实际为 **`s`**（不是 `sz`），另有 `pid`。
4. **【过时】CI workflow 描述滞后（L154）**
   - 原文：`扩展与 Agent 后续使用独立 workflow`
   - 源码依据：`.github/workflows/extension-package.yml` **已经实现并启用**。
5. **【不准确】`logs` 目录说明与代码实际不符（L56）**
   - 原文要求 `mkdir -p db logs`，但服务端代码未写任何文件到 `/app/logs`（全部输出到 stderr）。

---

### 5. `docs/architecture/project-flow.md`

1. **【错误】基线提交号过时（L5）**
   - 原文：`基线：b1839c4` → 当前最新提交为 `87b34cd`。
2. **【错误】系统架构图中 `TaskMonitor` 依赖连线与源码不符（L36-38）**
   - 原文：`Monitor --> DB`、`Monitor --> CloudContract`、`Monitor --> Organizer`
   - 源码依据（`apps/server/app/tasks/monitor.py:34-46, 75-101`）：`TaskMonitor` 不直接连 `DB` 和 `Organizer`，而是调用 `OfflineTaskService`（由其读写 DB 并编排 `FileOrganizer`）和 `CloudService`。
3. **【不准确】任务生命周期多处细节偏差（L50-86）**
   - `Submit`（L50）遗漏了 **Agent** 入口；
   - `Validate`（L52）写“校验名称”，实际不校验 `name`（空则取 `magnet[:50]`）；
   - `State`（L85-86）使用裸数值 `status < 0` / `status = 2`，实际 `TaskMonitor` 比对的是 `CloudTaskStatus` 中立枚举；
   - 未体现 `system` 与 `xx-片商` 在 `organize_record` 落库策略及重命名降级上的差异。
4. **【遗漏】Agent 流程缺失 `skipped` 命中分支（L143-158）**
   - `query_archive` 会返回 `archived` / `in_flight` / `failed` / **`skipped`** 四类命中，流程图缺少 `skipped` 分支。
5. **【不准确】部署启动图遗漏 Nginx 暴露的文档路由与 `logs/` 实际未写入（L181-198）**
   - Nginx 实际还反代 `/docs`、`/redoc`、`/openapi.json`、`/health`；`logs` 挂载目录运行期无文件写入。

---

### 6. `docs/architecture/project-flow.html`

1. **【严重排版错误】章节顺序颠倒（L144-183）**
   - 页面先渲染 `<section id="runtime"><h2>5. 构建、配置与服务启动</h2>`，随后才渲染 `<section id="agent"><h2>4. Agent 找资源接入流程</h2>`（导航栏顺序是 1→2→3→4→5，正文实际顺序是 1→2→3→5→4）；且第 4 节仅有 4 张文字卡片、无 SVG 图。
2. **【错误】基线号滞后且与 `project-flow.md` 互相矛盾（L22、L184）**
   - 原文写 `055a1fe`（`project-flow.md` 写 `b1839c4`，当前 HEAD 为 `87b34cd`）。
3. **【遗漏与错误】SVG 架构图及说明偏差（L45、L68、L83-85、L169）**
   - `FastAPI API` 节点（L45）列出 `tasks / config / records / auth / status`，漏掉 `agent` 与 `version`；
   - `TaskMonitor` 与 `OfflineTaskService` / `FileOrganizer` / `DB` 的连线关系未准确反映“Monitor → OfflineTaskService → Organizer/DB”；
   - `Submit`（L68）遗漏 Agent 入口；`logs/`（L169）声称“容器日志输出与挂载目录”，实际日志输出到 stdout/stderr，不落盘到 `logs/`。

---

### 7. `AGENTS.md`（根目录）、`CONTEXT.md`、`apps/agent/README.md`

- 三份文件均仍将 `apps/agent/` 描述为“本地 Agent（预留）”或“独立可打包的本地 Agent，使用 `packages/api-contracts`”（`AGENTS.md:12`、`CONTEXT.md:3,12`、`apps/agent/README.md:3-5`）。
- 与当前仓库实际（`apps/agent/` 为外部 Agent 接入文档层，无独立可执行代码，服务端已提供 `/api/agent/archive/query`）及根目录 `README.md:28,71` 存在直接矛盾。

---

### 8. `GLOSSARY.md`

1. **【错误】`CloudService` 词条短名字段笔误（L33）**
   - 原文：`fid/n/sz/cid` → 源码（`app/schemas/cloud_types.py:13-19`）实际为 `fid/n/s/cid/pid`。
2. **【错误】`CloudTaskStatus` 换算函数所在文件写错（L36）**
   - 原文：`由 schemas/api.py 映射层统一换算`
   - 源码依据：`cloud_task_status_from_code` / `cloud_task_status_to_code` 定义在 **`app/schemas/cloud_types.py`**，由 `app/api/tasks.py` 调用。
3. **【不完整】`离线任务` 词条未列出四终态（L11）**
   - 原文只写 `added → downloading → completed`，未提及 `organize_failed` / `organize_skipped` / `failed`（且实际代码并无将本地 DB 写为 `downloading` 的路径）。
4. **【不完整】`磁力捕获` 词条遗漏 `offscreen.js` 与 DOM 点击启发式（L57）**。

---

### 9. `apps/agent/AGENTS.md`

1. **【环境耦合】硬编码了特定私有部署地址（L22-23）**
   - 原文直接写死了 `http://10.10.10.20:21101` 和 `https://mbf.zcore.top`，不适合作为通用仓库文档。
2. **【错误】归档目标路径示例多出 `xx-` 前缀（L53）**
   - 原文：`"/媒体/xx-MOODYZ/MUDR-359/MUDR-359.mp4"`
   - 源码依据（`app/services/fanhao_parser.py:135, 138-157`）：`extract_producer("xx-MOODYZ")` 返回 `"MOODYZ"`，实际路径为 `{target_path}/MOODYZ/MUDR-359/MUDR-359.mp4`。
3. **【遗漏】解读口径缺少 `skipped` 说明（L62），接口表缺少 `/api/version` 与 `/api/tasks/{task_id}`（L77-82），404 错误说明漏掉“任务不存在”（L101）**。

---

### 10. `apps/extension/README.md`

1. **【偏差】剪贴板读取触发时机描述不准确（L51-53）**
   - 原文称点击标有 magnet/copy 的控件后会读取一次剪贴板。
   - 源码依据（`apps/extension/public/page-hook.js:60-65`、`capture.js:41-76`）：点击监听（`findContextualMagnet`）仅查 DOM 属性和相邻 `a[href^="magnet:"]`，并不读剪贴板；经 offscreen 读取剪贴板是由浏览器 `copy` 事件转发触发的。
2. **【轻微偏差】UI 文案语种不一致（L12、L34-35、L44）**
   - 文档使用英文菜单名（`System settings → Access tokens`、`Read magnet link from clipboard`、`Cancel`），而实际 Web 与扩展 UI 均为中文。

---

## 附：源码阅读中发现的代码内问题（均已修复）

1. **✅ Python 版本声明不一致**：已将 `apps/server/pyproject.toml` 改为 `requires-python = ">=3.12"`，与 `infra/Dockerfile` 的 `python:3.12-slim` 对齐。
2. **✅ ORM 注释与约束矛盾**：已修正 `apps/server/app/models/offline_task.py` 注释，准确说明 `nullable=True, unique=True` 在 SQLite/PostgreSQL 下允许多个 NULL 并保证非空 `info_hash` 唯一。
3. **✅ 类型注解引用不存在的类名**：已将 `apps/server/app/core/dependencies.py` 中的 `AppConfig` 修正为 `Config`。
4. **✅ 前端整理记录与任务详情类型偏差**：已更新 `apps/web/src/types/api.ts`，为 `OrganizeRecordItem` 补齐 `file_name`、移除 `OrganizeRecordsResponse` 中后端不返回的 `page`/`page_size`，并为 `TaskDetailResponse` 补齐 `file_id`/`path`。
5. **✅ 前端设置页清理关键词弹窗文案写反与删除标题异常**：已在 `apps/web/src/components/settings/StringListCard.tsx` 引入 `itemLabel` 控制删除弹窗标题，并在 `apps/web/src/pages/Settings.tsx` 将清理关键词说明修正为「整理时会从文件名中移除此关键词」。
6. **✅ 扩展内容脚本 ESM 导入与 content script `chrome.action` 异常**：已将 `page-hook.js` / `capture.js` 移至 `apps/extension/src/content/` 并在 `apps/extension/vite.config.ts` 中打包为独立 IIFE 经典脚本（通过 `node --check` 校验）；在 `public/captured-state.js` 守卫 `chrome.action?.setBadgeText` 并在 `public/service-worker.js` 的 `magnet-captured`/`onInstalled` 事件中同步 badge。
7. **✅ 冗余未调用方法**：已移除 `apps/server/app/services/file_organizer.py` 中未被任何代码或测试引用的死方法 `cleanup_source()`。
8. **✅ Vite 8 配置兼容性告警**：已将 `apps/web/vite.config.ts` 中的 `__dirname` 替换为 `import.meta.dirname`，消除 Vite 8 警告。
