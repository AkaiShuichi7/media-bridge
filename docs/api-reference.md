# MediaBridge HTTP API 完整参考

> 基线源码提交：`87b34cd`。所有端点路径、参数、认证要求、响应结构及状态码均逐行核对自 `apps/server/main.py`、`apps/server/app/api/*.py` 与 `apps/server/app/schemas/*.py`。

## 1. 认证与安全机制

`main.py` 中的 `require_authentication` 中间件对**所有 `/api/*` 路由**生效，**唯一豁免路径为 `POST /api/auth/login`**。非 `/api/*` 路径（`/`、`/health`、`/docs`、`/redoc`、`/openapi.json`）不要求认证。

支持两种认证方式（按优先级依次尝试）：

1. **个人访问令牌（推荐用于浏览器扩展、外部 Agent、脚本）**
   - 请求头：`Authorization: Bearer mb_<token>`
   - 免 CSRF 校验；校验通过后自动更新该令牌的 `last_used_at`
   - 已被吊销（`revoked_at != null`）、已过期或对应用户被禁用时拒绝访问
2. **Web 会话 Cookie（用于 Web 管理台）**
   - 登录成功后下发 `mediabridge_session` Cookie（`HttpOnly`、`SameSite=Strict`、有效期 14 天、`Secure` 由 `MEDIABRIDGE_COOKIE_SECURE` 控制）
   - 登录接口及 `GET /api/auth/me` 会返回 `csrf_token`
   - 使用 Cookie 认证时，所有非安全方法（非 `GET` / `HEAD` / `OPTIONS`）**必须**在请求头中附带 `X-CSRF-Token: <csrf_token>`，否则返回 `403`

## 2. 统一响应格式与错误码

除 `GET /api/version` 外，其余所有接口均返回统一的 `ApiResponse<T>` 包裹结构：

```json
{
  "code": 0,
  "message": "操作成功",
  "data": {}
}
```

| HTTP 状态码 | 响应体 `code` | 触发场景 |
|------------|---------------|----------|
| `200` | `0` | 请求成功（`GET /api/version` 直接返回 `{"name","version"}`） |
| `401` | `401` | 未携带有效凭据、登录凭据错误、会话过期或令牌已吊销 |
| `403` | `403` | Cookie 会话写操作缺少或提供错误的 `X-CSRF-Token` |
| `404` | `404` | 资源不存在（媒体库不存在、任务不存在、令牌不存在） |
| `422` | `422` | Pydantic 请求参数校验失败，`data.errors` 包含逐项错误详情 |
| `500` | `500` | 服务器内部异常或云盘/目录解析/落库失败 |
| `503` | `503` | 应用启动过程中 `auth_service` 尚未初始化完成 |

---

## 3. 全部端点速查（共 19 个）

| 分组 | 方法与路径 | 认证 | 说明 |
|------|-----------|------|------|
| 基础 | `GET /` | 否 | 服务运行信息 |
| 基础 | `GET /health` | 否 | 健康检查 |
| 认证 | `POST /api/auth/login` | 否 | 管理员登录，签发 Session Cookie 与 CSRF Token |
| 认证 | `POST /api/auth/logout` | 是 | 退出登录，清除 Session Cookie |
| 认证 | `GET /api/auth/me` | 是 | 获取当前登录用户信息（Cookie 模式下附带 `csrf_token`） |
| 认证 | `POST /api/auth/tokens` | 是 | 创建个人访问令牌（`mb_` 明文仅返回一次） |
| 认证 | `GET /api/auth/tokens` | 是 | 列出当前用户所有令牌（含已吊销记录） |
| 认证 | `DELETE /api/auth/tokens/{token_id}` | 是 | 吊销指定令牌 |
| 任务 | `POST /api/tasks` | 是 | 提交磁力链接创建 115 离线任务并持久化 |
| 任务 | `GET /api/tasks` | 是 | 获取 115 离线任务列表（合并本地失败状态与错误原因） |
| 任务 | `GET /api/tasks/{task_id}` | 是 | 按 `info_hash` 获取单个任务详情 |
| 任务 | `DELETE /api/tasks/{task_id}` | 是 | 删除 115 云端离线任务（**不删本地 DB 记录**） |
| 整理 | `GET /api/organize/records` | 是 | 分页查询文件整理记录 |
| Agent | `GET /api/agent/archive/query` | 是 | 按番号/关键词聚合查询归档状态 |
| 配置 | `GET /api/config` | 是 | 读取当前运行配置（不含 115 cookies） |
| 配置 | `PUT /api/config` | 是 | 更新配置并校验后持久化写回 `config.yaml` |
| 配置 | `GET /api/libraries` | 是 | 获取已配置的媒体库列表 |
| 系统 | `GET /api/status` | 是 | 获取后台监控运行状态与活跃任务数 |
| 系统 | `GET /api/version` | 是 | 获取应用名称与版本号（**裸 JSON，不包 `ApiResponse`**） |

---

## 4. 端点详情

### 4.1 基础端点

#### `GET /`
- 响应：`{ "code": 0, "message": "服务运行中", "data": { "message": "115 离线任务管理器 API", "version": "1.0.0" } }`

#### `GET /health`
- 响应：`{ "code": 0, "message": "健康检查通过", "data": { "status": "healthy" } }`

---

### 4.2 认证与访问令牌（`/api/auth/*`）

#### `POST /api/auth/login`
- **请求体**：
  - `username`: string（必填，1~64 字符）
  - `password`: string（必填，1~256 字符）
- **成功响应**：设置 `Set-Cookie: mediabridge_session=...; HttpOnly; SameSite=Strict; Path=/; Max-Age=1209600`（`Secure` 视环境变量而定），返回：
  ```json
  {
    "code": 0,
    "message": "Login successful",
    "data": { "id": 1, "username": "admin", "role": "admin", "csrf_token": "..." }
  }
  ```
- **错误**：`401 Invalid username or password`

#### `POST /api/auth/logout`
- 清除 `mediabridge_session` Cookie，返回 `{ "code": 0, "message": "Logged out", "data": null }`。

#### `GET /api/auth/me`
- 返回当前用户 `{ "id", "username", "role" }`；经会话 Cookie 访问时额外包含 `"csrf_token"`。

#### `POST /api/auth/tokens`
- **请求体**：
  - `name`: string（必填，1~128 字符）
  - `expires_in_days`: int | null（可选，1~3650，null 表示永不过期）
- **成功响应**：
  ```json
  {
    "code": 0,
    "message": "Token created. Store it now; it cannot be shown again.",
    "data": {
      "id": 1,
      "name": "Chrome 插件",
      "token": "mb_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      "expires_at": null
    }
  }
  ```

#### `GET /api/auth/tokens`
- 返回当前用户全部令牌列表（按 `created_at` 倒序），每项含 `id`、`name`、`created_at`、`last_used_at`、`expires_at`、`revoked_at`（不含明文）。

#### `DELETE /api/auth/tokens/{token_id}`
- 吊销属于当前用户的令牌（写入 `revoked_at`）；不存在或不属于当前用户时返回 `404`。

---

### 4.3 离线任务管理（`/api/tasks`）

#### `POST /api/tasks`
- **请求体（`AddTaskRequest`）**：
  - `magnet`: string（必填，磁力链接）
  - `library_name`: string（必填，须与配置中媒体库 `name` 精确匹配）
  - `name`: string | null（可选，为空时默认取 `magnet[:50]`）
- **处理流程**：解析 `info_hash` → 校验库存在 → 解析/创建下载目录 ID → 调用 115 创建离线任务 → 本地 `offline_task` UPSERT（`status="added"`）；若本地写库失败则自动尝试删除云端任务回滚。
- **成功响应**：
  ```json
  {
    "code": 0,
    "message": "离线任务添加成功",
    "data": {
      "task_id": "0123456789abcdef0123456789abcdef01234567",
      "message": "离线任务添加成功"
    }
  }
  ```
- **错误**：`404`（媒体库不存在）、`500`（目录 ID 获取失败 / 115 接口失败 / 写库失败已尝试回滚）。

#### `GET /api/tasks`
- **查询参数**：
  - `page`: int，默认 `1`（`>= 1`）
  - `page_size`: int，默认 `100`（`1~100`）
  - `status`: int | null，可选按状态筛选（传入对外数值口径：`2`=完成、`1`=等待中、`0`=下载中、负数=失败）
- **状态与本地合并逻辑**：
  - 数据源为 115 云端当前离线任务列表（最多 1000 条），在服务端做状态过滤与内存切片分页；
  - 对当前页任务查询本地 `offline_task` 表合并 `error_message`；
  - 若本地状态为 `organize_failed`，对外 `status` 会被覆写为 `-1`（覆盖云端的 `2`）。
- **成功响应**：
  ```json
  {
    "code": 0,
    "message": "获取任务列表成功",
    "data": {
      "total": 2,
      "tasks": [
        {
          "task_id": "0123456789abcdef0123456789abcdef01234567",
          "name": "MUDR-359",
          "status": 0,
          "progress": 45,
          "add_time": "2026-10-18T12:00:00",
          "error_message": null
        }
      ]
    }
  }
  ```

#### `GET /api/tasks/{task_id}`
- 按 `info_hash` 在 115 当前离线任务列表中查找并返回详情；不存在返回 `404`。
- **响应 `data` 字段**：`task_id`、`name`、`status`、`progress`、`add_time`、`file_id`（可为 null）、`path`（可为 null）。

#### `DELETE /api/tasks/{task_id}`
- 仅调用 115 接口删除云端离线任务（**不会删除本地数据库 `offline_task` 记录**）；失败返回 `500`。
- **成功响应**：`{ "code": 0, "message": "任务删除成功", "data": { "message": "任务删除成功" } }`。

---

### 4.4 文件整理记录（`/api/organize/records`）

#### `GET /api/organize/records`
- **查询参数**：
  - `page`: int，默认 `1`（`>= 1`）
  - `page_size`: int，默认 `20`（`1~100`）
  - `status`: string | null，可选过滤值：`success` / `skipped` / `failed`
- **成功响应**（按 `created_at` 倒序）：
  ```json
  {
    "code": 0,
    "message": "获取整理记录成功",
    "data": {
      "total": 1,
      "records": [
        {
          "id": 1,
          "file_name": "MUDR-359.mp4",
          "original_name": "hhd800.com@mudr-359.mp4",
          "organized_name": "MUDR-359.mp4",
          "source_path": "/987654321/hhd800.com@mudr-359.mp4",
          "target_path": "/media/xx/日韩/MOODYZ/MUDR-359/MUDR-359.mp4",
          "status": "success",
          "error_message": null,
          "created_at": "2026-10-18T12:30:00"
        }
      ]
    }
  }
  ```
  > 注：`original_name` 由路由层从 `source_path.rsplit("/", 1)[-1]` 推导（若为空回落为 `file_name`）；`organized_name` 等同于 `file_name`。

---

### 4.5 Agent 归档查询（`/api/agent/archive/query`）

#### `GET /api/agent/archive/query`
- **查询参数**：
  - `q`: string（必填，`min_length=1`，番号或关键词，子串模糊匹配）
  - `limit`: int，默认 `20`（`1~100`）
- **命中类型 `kind`**：
  - `archived`：已有成功整理记录，或本地任务为 `completed`
  - `in_flight`：本地任务处于 `added` 或 `downloading`
  - `failed`：整理记录失败，或本地任务为 `failed` / `organize_failed`
  - `skipped`：整理记录跳过，或本地任务为 `organize_skipped`
- **成功响应**：
  ```json
  {
    "code": 0,
    "message": "归档查询成功",
    "data": {
      "query": "MUDR-359",
      "total": 1,
      "hits": [
        {
          "kind": "archived",
          "title": "MUDR-359.mp4",
          "library_name": "xx-MOODYZ",
          "path": "/media/xx/日韩/MOODYZ/MUDR-359/MUDR-359.mp4",
          "info_hash": "0123456789abcdef0123456789abcdef01234567",
          "occurred_at": "2026-10-18T12:30:00"
        }
      ]
    }
  }
  ```

---

### 4.6 配置与媒体库（`/api/config`、`/api/libraries`）

#### `GET /api/config`
- 读取当前运行配置（刻意不返回 `cookies`）。
- 注意：尽管 YAML 配置文件顶层已迁移为 `cloud`，但为保持前后端契约兼容，API 响应/请求中的云盘轮询配置块键名仍为 **`p115`**。
- **成功响应**：
  ```json
  {
    "code": 0,
    "message": "获取配置成功",
    "data": {
      "p115": { "poll_interval_min": 60, "poll_interval_max": 80 },
      "media": {
        "min_transfer_size": 200,
        "video_formats": ["mp4", "mkv"],
        "libraries": [
          {
            "name": "电影",
            "download_path": "/云下载/media/movies",
            "target_path": "/media/转存/movies",
            "type": "system",
            "min_transfer_size": 200
          }
        ],
        "xx": { "remove_keywords": ["hhd800.com@"] }
      }
    }
  }
  ```

#### `PUT /api/config`
- **请求体（`UpdateConfigRequest`，全部字段可选）**：
  - `p115.poll_interval_min` / `p115.poll_interval_max`（均须 `> 0` 且 `min <= max`）
  - `media.min_transfer_size`
  - `media.video_formats`: `string[]`
  - `media.libraries`: `LibraryItem[]`
  - `media.xx`: `{ remove_keywords: string[] }`
- **行为**：深拷贝当前配置 → 应用变更 → 整体重新通过 `Config.model_validate` 校验 → `save_config()` 原子写回 `config.yaml`（Docker 绑定挂载支持就地覆写）→ 更新运行时内存配置。
- **成功响应**：`{ "code": 0, "message": "配置更新成功", "data": { "message": "配置更新成功" } }`。

#### `GET /api/libraries`
- 返回 `{ "code": 0, "message": "获取媒体库列表成功", "data": { "libraries": LibraryItem[] } }`。

---

### 4.7 系统状态与版本（`/api/status`、`/api/version`）

#### `GET /api/status`
- 返回后台监控器状态、活跃任务数（仅统计云端 `CloudTaskStatus.DOWNLOADING` 数量；若上游 115 不可用则优雅降级为 `0`）以及最近一次检查的 ISO 时间戳（未检查过则为 `null`）。
- **成功响应**：
  ```json
  {
    "code": 0,
    "message": "获取系统状态成功",
    "data": {
      "monitor_running": true,
      "active_tasks": 1,
      "last_check_time": "2026-10-18T12:35:00.123456"
    }
  }
  ```

#### `GET /api/version`
- **特例说明**：该端点需通过 `/api/` 认证中间件，但响应体**不使用 `ApiResponse` 包裹**，直接返回 `VersionResponse`：
  ```json
  {
    "name": "mediabridge",
    "version": "1.0.0"
  }
  ```
- 版本号按序读取 `apps/server/pyproject.toml`（以及上级目录 `pyproject.toml`）中的 `[project].version` 或 `[tool.poetry].version`；不可用时返回 `"unknown"`。

---

## 5. 准确 TypeScript 类型定义（与后端 Schema 完全一致）

```typescript
export interface ApiResponse<T = unknown> {
  code: number
  message: string
  data: T | null
}

// 认证
export interface AuthUser {
  id: number
  username: string
  role: string
  csrf_token?: string
}

export interface ApiTokenItem {
  id: number
  name: string
  created_at: string
  last_used_at: string | null
  expires_at: string | null
  revoked_at: string | null
}

export interface CreateApiTokenResponse {
  id: number
  name: string
  token: string
  expires_at: string | null
}

// 离线任务：2=完成，负数(-1)=失败，1=等待中，0=下载中
export type TaskStatusCode = number

export interface AddTaskRequest {
  magnet: string
  library_name: string
  name?: string
}

export interface AddTaskResponse {
  task_id: string
  message: string
}

export interface TaskItem {
  task_id: string
  name: string
  status: TaskStatusCode
  progress: number
  add_time: string
  error_message: string | null
}

export interface TaskListResponse {
  total: number
  tasks: TaskItem[]
}

export interface TaskDetailResponse {
  task_id: string
  name: string
  status: TaskStatusCode
  progress: number
  add_time: string
  file_id: string | null
  path: string | null
}

// 整理记录
export type OrganizeStatus = 'success' | 'skipped' | 'failed'

export interface OrganizeRecordItem {
  id: number
  file_name: string
  original_name: string
  organized_name: string
  source_path: string
  target_path: string
  status: OrganizeStatus
  error_message: string | null
  created_at: string
}

export interface OrganizeRecordsResponse {
  total: number
  records: OrganizeRecordItem[]
}

// Agent 归档查询
export type ArchiveHitKind = 'archived' | 'in_flight' | 'failed' | 'skipped'

export interface ArchiveHit {
  kind: ArchiveHitKind
  title: string
  library_name: string | null
  path: string | null
  info_hash: string | null
  occurred_at: string | null
}

export interface ArchiveQueryResponse {
  query: string
  total: number
  hits: ArchiveHit[]
}

// 配置与系统
export interface P115Config {
  poll_interval_min: number
  poll_interval_max: number
}

export interface LibraryItem {
  name: string
  download_path: string
  target_path: string
  type: string
  min_transfer_size: number
}

export interface XXConfig {
  remove_keywords: string[]
}

export interface MediaConfig {
  min_transfer_size: number
  video_formats: string[]
  libraries: LibraryItem[]
  xx: XXConfig
}

export interface ConfigResponse {
  p115: P115Config
  media: MediaConfig
}

export interface UpdateConfigRequest {
  p115?: Partial<P115Config>
  media?: {
    min_transfer_size?: number
    video_formats?: string[]
    libraries?: LibraryItem[]
    xx?: XXConfig
  }
}

export interface StatusResponse {
  monitor_running: boolean
  active_tasks: number
  last_check_time: string | null
}

export interface VersionResponse {
  name: string
  version: string
}
```
