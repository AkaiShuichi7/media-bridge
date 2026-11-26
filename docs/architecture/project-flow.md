# MediaBridge 项目流程图（Mermaid 源文件）

> 本文件是供 GitHub、Markdown 渲染器及其他模型/Agent 使用的文本版流程图。Mermaid 源码保留节点、分支和连线语义；视觉版见 [project-flow.html](./project-flow.html)。
>
> 基线：`87b34cd`（及后续文档与工程一致性修复）。图示描述以代码实现为准；代码变更涉及流程时，应同步更新本文件和 HTML 视觉版。

## 1. 系统架构与数据流

```mermaid
flowchart LR
    User[用户]
    Web[Web 管理台]
    Extension[Chrome MV3 扩展]
    Agent[外部 Agent：Hermes 等]
    Nginx[Nginx：静态 Web 与反向代理 /api /docs /health]
    API[FastAPI：认证、CSRF 与路由\nauth / tasks / organize / agent / config / system]
    Auth[AuthService：Session / CSRF / mb_ Token]
    TaskService[OfflineTaskService：添加、生命周期与归档查询]
    Monitor[TaskMonitor：后台纯轮询器]
    Organizer[FileOrganizer：媒体库整理与记录]
    CloudContract[CloudService 中立契约]
    P115Adapter[P115CloudService 适配器]
    P115Client[P115Client + PathCache]
    Drive[115 云盘：离线任务与文件]
    DB[(SQLite / DATABASE_URL：用户、令牌、任务、记录、路径缓存)]
    Config[(config.yaml：database / cloud / media)]

    User --> Web
    Web -->|HttpOnly 会话 Cookie；写操作含 X-CSRF-Token| Nginx
    Extension -->|用户确认后以 Bearer mb_ Token 提交| Nginx
    Agent -->|归档查询去重；用户确认后以 Bearer mb_ Token 提交| Nginx
    Nginx --> API
    API --> Auth
    Auth --> DB
    API --> TaskService
    API --> Organizer
    API --> CloudContract
    API --> Monitor
    API -->|读取与保存配置| Config
    TaskService -->|读取媒体库配置| Config
    TaskService --> CloudContract
    TaskService --> DB
    TaskService --> Organizer
    Monitor -->|查活跃 hash 与分派完成/失败| TaskService
    Monitor --> CloudContract
    Organizer --> DB
    Organizer --> CloudContract
    CloudContract --> P115Adapter --> P115Client
    P115Client --> DB
    P115Client --> Drive
```

> 边界说明：`TaskMonitor` 为纯轮询器，不直接访问数据库，也不直接调用 `FileOrganizer`，所有状态迁移与整理编排均经由 `OfflineTaskService` 完成。

## 2. 离线任务生命周期

```mermaid
flowchart TD
    Submit[提交磁力链接：Web / Chrome 扩展 / 外部 Agent]
    Auth[认证与 CSRF 校验]
    Validate[解析 magnet info_hash，校验 library_name 存在]
    Resolve[经 PathCache 解析下载目录 ID（不存在则创建）]
    Create[向 115 创建离线任务]
    Save[本地 offline_task UPSERT：info_hash 与 added 状态]
    Rollback[本地保存失败：尽力删除云端任务回滚]
    Monitor[TaskMonitor 经 OfflineTaskService 查询 added/downloading 集合]
    Poll[经 CloudService 查询 115 状态并翻译为 CloudTaskStatus]
    State{CloudTaskStatus？}
    Wait[PENDING / DOWNLOADING：等待下一轮轮询]
    DownloadFailed[FAILED：mark_download_failed 标记本地 failed]
    ListFiles[COMPLETED：列出任务目录；为空时回查父目录同名文件夹]
    Filter[filter_files 过滤视频格式与有效最小体积]
    HasVideo{有符合条件的视频？}
    NoVideo[返回 0 成功并附无可整理文件原因]
    Library{判断媒体库类型}
    System[system：直接移动；success/skipped/failed 三态全落库]
    Parse[xx-片商：移除关键词 → 点转横线大写 → 提取番号]
    HasCode{番号可识别？}
    FileSkipped[文件级跳过并继续处理其他文件]
    Target[规范 CD 后缀 → 建 片商/番号 目录 → 重命名（失败降级原名）]
    Move[移动文件；xx 模式仅 success 落库]
    Aggregate[汇总 success_count / failed_count / skipped_count / message]
    HasFailure{failed_count 大于 0？}
    OrganizeFailed[organize_failed：保留 115 任务与错误原因；列表态覆写为 -1]
    HasSuccess{success_count 大于 0？}
    OrganizeSkipped[organize_skipped：保留 115 任务与可读原因]
    Completed[completed：记录 complete_time 并清理 115 离线任务]

    Submit --> Auth --> Validate --> Resolve --> Create --> Save
    Save -. 本地保存失败 .-> Rollback
    Save --> Monitor --> Poll --> State
    State -->|PENDING / DOWNLOADING| Wait --> Monitor
    State -->|FAILED| DownloadFailed
    State -->|COMPLETED| ListFiles --> Filter --> HasVideo
    HasVideo -->|否：success=0| NoVideo --> Aggregate
    HasVideo -->|是| Library
    Library -->|system| System --> Move
    Library -->|xx-片商| Parse --> HasCode
    HasCode -->|否| FileSkipped --> Aggregate
    HasCode -->|是| Target --> Move
    Move --> Aggregate
    Aggregate --> HasFailure
    HasFailure -->|是| OrganizeFailed
    HasFailure -->|否| HasSuccess
    HasSuccess -->|否| OrganizeSkipped
    HasSuccess -->|是| Completed
```

### 终态语义

- `failed`：115 下载任务本身返回负状态（`CloudTaskStatus.FAILED`）。
- `organize_failed`：整理过程中至少一项失败或抛出异常；保留 115 任务和错误原因，且 `/api/tasks` 列表对外将该任务状态覆写为 `-1`（失败）。
- `organize_skipped`：整理后成功数为 0 且失败数为 0（目录无文件、过滤后无视频、未知库类型或全部跳过）；保留 115 任务与可读原因。
- `completed`：至少一项整理成功且没有失败；写入 `complete_time` 并清理 115 离线任务。部分文件被跳过不阻止其他文件成功归档。

## 3. 浏览器扩展捕获流程

```mermaid
flowchart LR
    Page[资源网页]
    Trigger[用户触发复制或点击磁力控件]
    Capture[IIFE 打包内容脚本：page-hook MAIN + capture isolated]
    Offscreen[copy 事件经 service-worker → offscreen.js 读剪贴板]
    Valid{magnet.js 校验为有效 magnet？}
    Ignore[忽略：不保存]
    Store[captured-state.js 写入 chrome.storage.local\nservice-worker 同步 badge='1'，Chrome 127+ 唤起 Popup]
    Popup[Popup：配置服务地址与 mb_ Token，选择媒体库\n无捕获时可手动点击“读取剪贴板中的磁力链接”]
    Confirm{用户确认提交？}
    Clear[取消：清除捕获与 badge，关闭 Popup]
    Send[以 Bearer Token 提交 POST /api/tasks]
    Result{API 提交成功？}
    Done[成功：清空捕获与 badge，2 秒后关闭]
    KeepError[失败：保持打开并展示错误原因]

    Page --> Trigger --> Capture --> Valid
    Capture -->|copy-event| Offscreen --> Valid
    Valid -->|否| Ignore
    Valid -->|是（2s 去抖）| Store --> Popup --> Confirm
    Confirm -->|否| Clear
    Confirm -->|是| Send --> Result
    Result -->|是| Done
    Result -->|否| KeepError
```

> 捕获不等于提交：扩展只暂存链接，必须由用户在 Popup 明确确认后才创建任务。

## 4. Agent 找资源接入流程

```mermaid
flowchart TD
    Ask[用户给出番号或关键词]
    Query[归档查询 GET /api/agent/archive/query]
    Verdict{归档查询命中 kind？}
    Archived[archived：已有归档，直接回报路径]
    InFlight[in_flight：任务在途，不重复提交]
    Failed[failed：报告失败历史，由用户决定是否重试]
    Skipped[skipped：报告历史跳过记录，由用户决定是否处理]
    Search[未收录：搜索磁链（javdb 元数据 + torrentkitty 磁链）]
    Candidates[列出候选：标题 / 体积 / 日期 / 字幕标记]
    Confirm{用户确认？}
    Submit[Bearer mb_ Token 提交 POST /api/tasks]
    Track[轮询 GET /api/tasks 追踪进度]
    Report[归档查询 / 整理记录回报最终归档路径]

    Ask --> Query --> Verdict
    Verdict -->|archived| Archived
    Verdict -->|in_flight| InFlight
    Verdict -->|failed| Failed
    Verdict -->|skipped| Skipped
    Verdict -->|未收录 total=0| Search --> Candidates --> Confirm
    Confirm -->|否| Candidates
    Confirm -->|是| Submit --> Track --> Report
```

> Agent 铁律：永不自动提交（候选必须经用户确认）、提交前必查归档、域路由（番号域走 MediaBridge，TMDB 域走 MoviePilot）。
> 接入细节见 `apps/agent/AGENTS.md`；源可用性与搜索实操见 `apps/agent/docs/search-playbook.md`。

## 5. 构建、配置与服务启动

```mermaid
flowchart TD
    Source[Web 源码：React + Vite]
    NodeBuild[Node 22 构建阶段：npm ci 与 build]
    PythonBuild[Python 3.12 阶段：安装 requirements 锁定依赖]
    Image[单一 Docker 镜像：Nginx + Uvicorn + 静态 Web]
    Compose[Docker Compose：宿主机 8080 映射到容器 80]
    Config[load_config：CONFIG_PATH + P115_COOKIES 覆盖]
    Database[init_db：DATABASE_URL / database.url + create_all]
    AuthInit[AuthService.initialize：会话密钥与首个管理员]
    Client[创建 P115Client 并校验 cookies（失败仅记录 error）]
    Services[AppContainer 装配 CloudService / FileOrganizer / OfflineTaskService]
    Monitor[启动 TaskMonitor 后台轮询]
    Supervisor[Supervisor 管理 Nginx 与 Uvicorn（日志输出 stdout/stderr）]
    Nginx[Nginx：静态 Web 与 /api /docs /redoc /openapi.json /health 反代]
    Uvicorn[Uvicorn：FastAPI API 服务 127.0.0.1:8000]
    Volumes[(宿主机挂载：../db、../config.yaml 读写、../logs 预留)]

    Source --> NodeBuild --> Image
    PythonBuild --> Image
    Image --> Compose --> Supervisor
    Supervisor --> Nginx
    Supervisor --> Uvicorn
    Nginx -->|反向代理| Uvicorn
    Uvicorn --> Config --> Database --> AuthInit --> Client --> Services --> Monitor
    Compose --- Volumes
    Database --- Volumes
    Config --- Volumes
```

- Compose 将 `../db`、`../config.yaml`（须可读写，供 `PUT /api/config` 写回）与 `../logs` 挂载至容器；服务端与 Nginx 日志实际通过 Supervisor 重定向至容器 `stdout/stderr`（`docker logs`），不写入 `/app/logs`。
- 关闭时 `AppContainer.shutdown()` 先停止 `TaskMonitor`（等待最多 5 秒），再调用 `PathCache.cleanup()` 批量清理过期路径缓存。
