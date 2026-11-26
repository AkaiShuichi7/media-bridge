# 系统架构与核心业务流程

> 基线源码提交：`87b34cd`。本文所有模块关系、状态流转与算法细节均严格核对自 `apps/server/`、`apps/web/`、`apps/extension/` 与 `infra/` 源码。

## 1. 系统总览架构

```mermaid
flowchart LR
    User[用户]
    Web[Web 管理台\nReact + Vite + PWA]
    Ext[Chrome MV3 扩展\n磁力捕获助手]
    Agent[外部 Agent\n如 Hermes]

    subgraph Container["Docker 单容器（Supervisor 托管 Nginx + Uvicorn）"]
        Nginx[Nginx :80\n静态 SPA 与反向代理]
        MW[FastAPI 认证与 CSRF 中间件]
        API[API 路由层\nauth / tasks / organize / agent / config / system]
        Auth[AuthService\nSession / CSRF / mb_ Token]
        TaskSvc[OfflineTaskService\n任务创建 / 生命周期 / 归档查询]
        Monitor[TaskMonitor\n后台随机间隔轮询器]
        Org[FileOrganizer\n媒体库整理编排与记录]
        Cloud[CloudService 中立契约\nCloudFile / CloudTask / CloudTaskStatus]
        P115Adp[P115CloudService 适配器]
        P115Cli[P115Client\n限速 / 退避重试 / 路径遍历]
        Cache[PathCache\nTTL=600s 路径缓存]
        DB[(SQLite / SQLAlchemy Async\n默认 ./db/data.db)]
        Cfg[(config.yaml\n内存配置 + 写回持久化)]
    end

    Drive[115 云盘 API]

    User --> Web
    Web -->|HttpOnly Cookie + X-CSRF-Token| Nginx
    Ext -->|Bearer mb_ Token| Nginx
    Agent -->|Bearer mb_ Token| Nginx
    Nginx -->|/api /docs /redoc /openapi.json /health| MW
    MW --> Auth
    MW --> API
    Auth --> DB
    API --> TaskSvc
    API --> Org
    API --> Cloud
    API --> Monitor
    API --> Cfg
    TaskSvc --> Cfg
    TaskSvc --> DB
    TaskSvc --> Cloud
    TaskSvc --> Org
    Monitor --> TaskSvc
    Monitor --> Cloud
    Org --> DB
    Org --> Cloud
    Cloud --> P115Adp --> P115Cli
    P115Cli --> Cache --> DB
    P115Cli --> Drive
```

### 关键架构边界（以源码为准）

1. **依赖容器与 DI（`app/core/container.py`、`app/core/dependencies.py`）**
   - `main.py` 的 `lifespan` 创建 `AppContainer`，按顺序初始化并挂载至 `app.state.container`：
     1. `_configure_logging()`（按 `LOG_LEVEL` 输出至 `sys.stderr`）
     2. `load_config()` 加载并校验 YAML 配置（应用 `P115_COOKIES` 覆盖）
     3. `init_db(config.database.url)` 初始化异步引擎并自动 `create_all` 建表
     4. `AuthService().initialize()` 创建持久会话密钥与首个管理员账号
     5. 创建 `P115Client(cookies)` 并调用 `verify_cookies()`（**失败仅记录 error 日志，不会中止应用启动**）
     6. 依次装配 `P115CloudService` → `FileOrganizer` → `OfflineTaskService` → `TaskMonitor`
     7. 调用 `task_monitor.start_monitor()` 启动后台异步轮询任务
   - 关闭流程（`AppContainer.shutdown()`）：
     1. `task_monitor.stop_monitor()`（设置停止事件，等待最多 5 秒，超时则 `cancel()`）
     2. `path_cache.cleanup()` 批量清理已过期路径缓存条目（失败仅记录 warning，不阻断关闭）
2. **CloudService 中立契约（`app/services/cloud/base.py`、`app/schemas/cloud_types.py`）**
   - 115 原始字典短名字段（`fid`、`n`、`s`、`cid`、`pid`）与原生任务状态码完全收敛在 `P115CloudService` 与 `CloudFile.from_p115_dict` / `CloudTask.from_p115_dict` 中。
   - 契约外统一流转 `CloudFile`、`CloudTask`、`CloudTaskStatus`（`PENDING` / `DOWNLOADING` / `COMPLETED` / `FAILED`）。
3. **TaskMonitor 纯轮询器设计（`app/tasks/monitor.py`）**
   - `TaskMonitor` **不直接访问数据库，也不直接调用 `FileOrganizer`**。
   - 它仅依赖 `CloudService`（拉取云端任务）和 `OfflineTaskService`（查询活跃 hash、分派完成/失败处理）。
   - 无内存级跨轮去重集合；单轮内使用局部变量 `seen` 去重，跨轮去重由数据库生命周期状态自然推导（进入终态后自动退出 `added/downloading` 集合）。
4. **认证与 CSRF 全局保护（`main.py:51-72`、`app/services/auth.py`）**
   - 所有 `/api/*` 请求（**仅 `/api/auth/login` 例外**）均由 `require_authentication` 中间件拦截。
   - 优先校验 `Authorization: Bearer mb_...` 个人访问令牌（免 CSRF）；其次校验 `mediabridge_session` HttpOnly Cookie（写请求 `POST/PUT/DELETE/PATCH` 必须携带匹配的 `X-CSRF-Token` 请求头，否则返回 `403`）。
   - 非 `/api/*` 路径（`/`、`/health`、`/docs`、`/redoc`、`/openapi.json`）不经过认证中间件。

---

## 2. 数据库模型（SQLAlchemy ORM）

默认数据库 URL：`sqlite+aiosqlite:///./db/data.db`（可经 `DATABASE_URL` 环境变量或 `config.yaml` 中 `database.url` 覆盖）。应用启动时通过 `Base.metadata.create_all` 自动建表，当前共 6 张表：

| 表名 | ORM 模型 | 关键字段与约束 | 用途 |
|------|----------|----------------|------|
| `user` | `User` (`models/auth.py`) | `id`, `username`(unique), `password_hash`(scrypt), `role`(默认 `admin`), `is_active`, `created_at`, `updated_at` | 管理员/用户账号 |
| `api_token` | `ApiToken` (`models/auth.py`) | `id`, `user_id`(FK `user.id`), `name`, `token_hash`(SHA-256 unique), `scopes`(默认 `*`), `expires_at`, `last_used_at`, `revoked_at`, `created_at` | 扩展与 Agent 用 `mb_` 个人访问令牌（只存哈希，明文创建时返回一次） |
| `app_setting` | `AppSetting` (`models/auth.py`) | `key`(PK), `value`, `updated_at` | 系统内部键值配置（当前存储 `auth.session_secret`） |
| `offline_task` | `OfflineTask` (`models/offline_task.py`) | `id`, `info_hash`(String 64, nullable, `unique=True`), `name`, `library_name`, `status`, `add_time`, `complete_time`, `error_message`, `created_at`, `updated_at` | 系统创建的离线任务生命周期记录 |
| `organize_record` | `OrganizeRecord` (`models/organize_record.py`) | `id`, `task_id`(indexed), `source_path`, `target_path`, `file_name`, `file_size`(BigInt), `library_name`, `status`(`success`/`skipped`/`failed`), `error_message`, `created_at` | 文件整理操作历史与归档事实来源 |
| `path_id_cache` | `PathIdCache` (`models/path_id_cache.py`) | `id`, `library_name`, `path`, `path_id`(Int), `expires_at`, `last_access_at`, `hit_count`, `created_at`, `updated_at`; 联合唯一 `(library_name, path)` | 路径 → 115 目录 ID 持久化缓存（默认 TTL 600 秒） |

---

## 3. 离线任务完整生命周期

```mermaid
flowchart TD
    Submit[提交磁力链接\nWeb / 扩展 / Agent → POST /api/tasks]
    Auth[认证与 CSRF 校验]
    ParseHash[路由层 parse_info_hash_from_magnet\n支持 40 位 hex 与 32 位 base32]
    FindLib[校验 library_name 是否存在]
    NotFound[返回 404]
    GetDir[CloudService.get_path_id\n带 PathCache 查询，不存在则创建]
    AddCloud[CloudService.add_offline_task\n向 115 创建离线任务]
    HashFallback[确定 final_info_hash\n优先级: 云端返回 > magnet 解析 > None]
    Upsert[本地 offline_task 表 UPSERT\nstatus = added]
    Rollback[本地保存失败: 尽力删除云端任务回滚\n返回 500]

    PollLoop[TaskMonitor 后台轮询\n每 poll_interval_min~max 秒随机唤醒]
    ActiveSet[OfflineTaskService.list_active_hashes\n查询本地 added / downloading 任务]
    CloudList[CloudService.get_offline_tasks\n翻译为 CloudTaskStatus 枚举]
    Branch{匹配系统任务的\nCloudTaskStatus?}
    KeepWait[PENDING / DOWNLOADING\n等待下一轮]
    DlFail[FAILED\nmark_download_failed → 本地 status=failed\nerror_message='下载失败']
    Done[COMPLETED\nhandle_completed_task]

    LocateLib[定位媒体库配置\n优先查 DB library_name，失败按 task.path 前缀回退]
    Collect[FileOrganizer._collect_video_files\n列任务目录; 空目录时按任务名查父目录补偿\n再经 filter_files 按格式与最小体积过滤]
    HasVideo{过滤后有视频?}
    NoVideo[success=0, failed=0\n携带可读 message]
    LibType{媒体库类型?}
    SysOrg[system: get_path_id 目标目录\n直接 move_file\nsuccess/skipped/failed 三态全落库]
    XXOrg[xx-片商: 移除关键词 → 点转横线大写 → 提取番号\n无番号则文件级 skipped\n规范 CD 后缀 → 建目录 → rename_file 失败降级原名\nmove_file，仅 success 落库]
    Summary{结果汇总判定}
    OrgFail[failed_count > 0\n本地 status = organize_failed\n保留 115 任务与错误原因]
    OrgSkip[success_count == 0\n本地 status = organize_skipped\n保留 115 任务与可读原因]
    Complete[success_count > 0 且 failed_count == 0\n本地 status = completed + complete_time\n删除 115 离线任务]

    Submit --> Auth --> ParseHash --> FindLib
    FindLib -->|不存在| NotFound
    FindLib -->|存在| GetDir --> AddCloud --> HashFallback --> Upsert
    Upsert -. DB 异常 .-> Rollback
    Upsert --> PollLoop --> ActiveSet --> CloudList --> Branch
    Branch -->|PENDING / DOWNLOADING| KeepWait --> PollLoop
    Branch -->|FAILED| DlFail
    Branch -->|COMPLETED| Done --> LocateLib --> Collect --> HasVideo
    HasVideo -->|否| NoVideo --> Summary
    HasVideo -->|是| LibType
    LibType -->|system| SysOrg --> Summary
    LibType -->|xx-片商| XXOrg --> Summary
    Summary -->|failed_count > 0| OrgFail
    Summary -->|failed=0 且 success=0| OrgSkip
    Summary -->|failed=0 且 success>0| Complete
```

### 状态口径对照表

系统中存在三套语义清晰、有明确映射边界的状态：

| 层次 | 状态值 | 含义 |
|------|--------|------|
| **中立枚举 `CloudTaskStatus`**（云盘任务） | `PENDING` / `DOWNLOADING` / `COMPLETED` / `FAILED` | 适配器内部翻译自 115 状态码：`2→COMPLETED`，`<0→FAILED`，`1→PENDING`，`0及其他非负→DOWNLOADING` |
| **对外 API `/api/tasks` 数值 `status`** | `2`（完成）、`-1`（失败，前端兼容任意负数）、`1`（等待中）、`0`（下载中） | 由 `cloud_task_status_to_code` 换算；若本地状态为 `organize_failed`，列表接口会将其覆写为 `-1`（失败），使 UI 能标记整理失败 |
| **本地 `offline_task.status`** | `added`（初始）、`downloading`（查询兼容，当前无写入路径）、`completed`、`organize_failed`、`organize_skipped`、`failed` | 后 4 个均为**终态**，自动退出 `TaskMonitor` 轮询集合，不会无限重试 |
| **整理记录 `organize_record.status`** | `success`、`skipped`、`failed` | 仅记录文件级整理结果 |

---

## 4. 文件过滤、番号解析与整理算法

### 4.1 并发控制与目录定位（`app/services/file_organizer.py`）

- `FileOrganizer` 内部持有 `asyncio.Lock`，所有 `organize_task()` 调用串行执行，避免并发操作 115 目录冲突。
- **父目录补偿查找**：列出 `task_ref.path_id` 目录为空时，若存在 `task_ref.name` 与 `download_path_id`（取自 `task.path` 的父路径），则列出父目录查找与 `task_ref.name` 同名的子目录，再重新列文件。
- **文件过滤（`app/services/file_filter.py`）**：
  - 自动跳过目录（`is_directory=True`）；
  - 扩展名转小写后需在 `media.video_formats` 列表中；
  - 文件体积需满足 `size_bytes >= effective_min_size * 1024 * 1024`（库级 `min_transfer_size > 0` 时使用库级值，否则回落到全局 `media.min_transfer_size`）。

### 4.2 两种整理策略对比

| 维度 | `type: "system"` | `type: "xx-<片商>"` |
|------|------------------|---------------------|
| 适用场景 | 常规影视库（电影、剧集、动漫等） | 成人影片库，需按片商/番号归档 |
| 文件名处理 | 保持原文件名不变 | 1. 依次移除 `media.xx.remove_keywords`<br>2. `normalize_filename`：主体部分 `.` → `-` 并转全大写（保留扩展名原样）<br>3. 正则提取番号：`(?<![A-Z0-9])(?:[A-Z]{2,10}\|[A-Z]\d{1,2})-\d{3,5}(?!\d)`<br>4. 若同任务视频数 `> 1`，按后缀规范 CD 编号（`A/B/C/D/U`、`1~4`、`PART1~4` → `CD1~CD4`） |
| 目标路径 | `{target_path}/{原文件名}` | `{target_path}/{片商}/{番号}/{处理后文件名}`（`片商` 为去掉 `xx-` 前缀的部分） |
| 115 重命名 | 不重命名 | 移动前调用 `rename_file`；若重命名失败仅打 warning 并降级以原文件名继续移动 |
| `organize_record` 落库 | `success` / `skipped` / `failed` **三态均落库**，`source_path` 记为 `/{file_id}` | **仅 `success` 落库**（`record_non_success=False`），`source_path` 记为 `/{file_id}/{original_name}` |
| 无法识别番号 | 不适用 | 该文件计入 `skipped_count`，继续处理同任务其余文件 |

> 说明：`OfflineTaskService.handle_completed_task()` 在任务成功后仅调用 `cloud_service.delete_offline_task(info_hash)` 清理云端离线任务条目，不删除下载源目录中的残余文件。

---

## 5. 路径缓存与 115 API 限速重试（`app/services/path_cache.py`、`app/services/p115_client.py`）

- **速率限制与重试**：每次调用 115 SDK 前均通过 `asyncio.to_thread` 放入线程池，并先随机休眠 `0.5~1.0` 秒；异常时按指数退避（基数 `2^attempt` 秒：1s、2s）最多重试 **3 次**。
- **分层祖先缓存**：`get_path_id(path, mkdir=True, library_name="default")` 先规范化路径（去重斜杠、补前导 `/`），再从完整路径逐级向上查找 `path_id_cache` 中未过期条目（默认 TTL **600 秒**），命中最近祖先后再逐级调用 `fs_files(limit=1000)` 查找或 `fs_makedirs_app` 创建剩余层级，并将中间路径写入缓存。
- **临时目录（番号目录）拒写规则**：路径最后一级匹配 `^(?:[A-Z]{2,10}|[A-Z]\d{1,2})-\d{3,5}$`（如 `MUDR-359`、`T28-633`）时，`PathCache.set()` 直接拒绝写入，防止一次性目录污染缓存表。
- **缓存清理**：读时自动过滤 `expires_at <= now`；应用关闭时 `PathCache.cleanup(batch_size=1000)` 批量删除过期记录。

---

## 6. 归档聚合查询机制（`OfflineTaskService.query_archive`）

供外部 Agent 在搜索/提交前去重，整合两侧数据源：
1. **整理记录侧（优先）**：`FileOrganizer.search_records(keyword, limit)` 对 `organize_record.file_name` 与 `target_path` 做 `LIKE %keyword%` 倒序查询；状态映射：`success → archived`、`skipped → skipped`、`failed → failed`。
2. **本地任务侧（补充）**：`OfflineTaskService.search_tasks(keyword, limit)` 对 `offline_task.name` 与 `info_hash` 做 `LIKE %keyword%` 倒序查询；跳过已在整理记录侧出现过的 `info_hash`；状态映射：`added/downloading → in_flight`、`completed → archived`、`failed/organize_failed → failed`、`organize_skipped → skipped`。
3. 合并截取前 `limit` 条返回；数据库异常时两侧均安全降级为空列表，不抛 500。
