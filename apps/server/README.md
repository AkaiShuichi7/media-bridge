# MediaBridge Server

基于 FastAPI 的异步 115 网盘离线下载管理与媒体文件自动整理服务端。完整架构、全部 19 个 HTTP 端点与 TypeScript 契约请见 [`docs/README.md`](../../docs/README.md) 与 [`docs/api-reference.md`](../../docs/api-reference.md)。

## 核心特性

- **异步架构**：FastAPI + SQLAlchemy Async（默认 SQLite + aiosqlite，支持 `DATABASE_URL` 覆盖）
- **统一认证与安全**：所有 `/api/*`（除 `POST /api/auth/login`）受认证中间件保护，支持 Web 会话 Cookie + `X-CSRF-Token` 与 `mb_` 个人访问令牌（Bearer）
- **CloudService 契约边界**：115 原始字段（`fid`/`n`/`s`/`cid`/`pid`）与原生状态码完全封装在 `P115CloudService` 适配器内
- **后台监控与四终态**：`TaskMonitor` 按 `poll_interval_min`~`poll_interval_max` 秒随机轮询，交由 `OfflineTaskService` 完成整理并迁移至终态（`completed` / `organize_failed` / `organize_skipped` / `failed`）
- **两种媒体库整理策略**：
  - `system`：按视频格式与最小体积过滤后直接移动，三态（`success`/`skipped`/`failed`）全部写入整理记录
  - `xx-<片商>`：移除配置关键词、点转横线转大写、提取番号、多文件规范化 CD 后缀、重命名（失败降级原名）后移动至 `{target_path}/{片商}/{番号}/{处理后文件名}`
- **路径缓存**：`PathCache` 持久化路径 → 目录 ID（默认 600 秒 TTL，拒绝缓存临时番号目录，关闭时清理过期条目）
- **Agent 归档查询**：`GET /api/agent/archive/query` 聚合整理记录与本地任务，供外部 Agent 去重
- **测试保障**：15 个测试文件，221 个 pytest 测试用例

## 快速开始（本地开发）

### 1. 环境准备（Python 3.12+）

```bash
cd apps/server
python -m venv .venv
.venv/bin/pip install -r requirements.txt
```

### 2. 配置文件

```bash
cp config.example.yaml config.yaml
```

标准配置顶层键为 `database`（可选）、`cloud`、`media`（配置真源见 `app/core/config.py` 与 `config.example.yaml`）：

```yaml
database:
  url: "sqlite+aiosqlite:///./db/data.db"  # 可由 DATABASE_URL 覆盖

cloud:
  poll_interval_min: 60
  poll_interval_max: 80
  p115:
    cookies: "UID=your_uid; CID=your_cid; SEID=your_seid; KID=your_kid"  # 可由 P115_COOKIES 覆盖

media:
  min_transfer_size: 200  # 默认最小体积（MB）
  video_formats: [mp4, mkv, ts, avi, mov]
  libraries:
    - name: "电影"
      download_path: "/云下载/media/movies"
      target_path: "/media/转存/movies"
      min_transfer_size: 200
      type: "system"
    - name: "xx-MOODYZ"
      download_path: "/云下载/media/xx"
      target_path: "/media/xx/日韩"
      min_transfer_size: 200
      type: "xx-MOODYZ"
  xx:
    remove_keywords: ["hhd800.com@", "_X1080X", "[98t.tv]"]
```

### 3. 启动服务

本地 HTTP 开发建议关闭 `Secure` Cookie：

```bash
MEDIABRIDGE_COOKIE_SECURE=false .venv/bin/python -m uvicorn main:app --reload
```

- Swagger 文档：`http://localhost:8000/docs`
- 健康检查：`http://localhost:8000/health`

> 首次启动时若数据库无管理员，会按 `MEDIABRIDGE_ADMIN_USERNAME`（默认 `admin`）和 `MEDIABRIDGE_ADMIN_PASSWORD`（至少 12 位；未设置时自动生成并在 stderr 打印一次 warning 日志）创建管理员账号。

### 4. Docker 部署（仓库根目录）

生产镜像统一打包服务端、Web 前端、Nginx 与 Supervisor（见 [`infra/Dockerfile`](../../infra/Dockerfile) 与 [`infra/docker-compose.yml`](../../infra/docker-compose.yml)）：

```bash
# 在仓库根目录执行
cp apps/server/config.example.yaml config.yaml
cp .env.example .env
mkdir -p db
docker compose -f infra/docker-compose.yml up -d
```

> **重要**：`config.yaml` 必须保持**可读写挂载**（不可加 `:ro`），否则通过 Web 设置页或 `PUT /api/config` 保存配置时会失败。

## 环境变量

| 变量名 | 说明 | 默认值 |
|--------|------|--------|
| `CONFIG_PATH` | 配置文件路径 | `apps/server/config.yaml`（容器内 `/app/config.yaml`） |
| `P115_COOKIES` | 覆盖 `cloud.p115.cookies` | - |
| `DATABASE_URL` | 覆盖 `database.url` | `sqlite+aiosqlite:///./db/data.db` |
| `LOG_LEVEL` | loguru 日志级别（输出至 `sys.stderr`） | `INFO` |
| `MEDIABRIDGE_ADMIN_USERNAME` | 首次启动管理员用户名 | `admin` |
| `MEDIABRIDGE_ADMIN_PASSWORD` | 首次启动管理员密码（至少 12 位） | 未设则随机生成并日志打印一次 |
| `MEDIABRIDGE_COOKIE_SECURE` | 会话 Cookie 是否启用 `Secure` | `true` |

## API 概览

除 `GET /`、`GET /health` 与 `POST /api/auth/login` 外，所有 `/api/*` 接口均需认证（`Authorization: Bearer mb_...` 或会话 Cookie + 写操作 `X-CSRF-Token`）。除 `GET /api/version` 返回裸 JSON 外，其余均返回 `{ code, message, data }`。

| 方法与路径 | 说明 |
|-----------|------|
| `GET /` / `GET /health` | 服务信息与健康检查 |
| `POST /api/auth/login` / `POST /api/auth/logout` / `GET /api/auth/me` | 登录、登出与当前用户（含 `csrf_token`） |
| `POST /api/auth/tokens` / `GET /api/auth/tokens` / `DELETE /api/auth/tokens/{token_id}` | 个人访问令牌管理（`mb_` 明文仅创建时返回一次） |
| `POST /api/tasks` | 添加 115 离线任务（本地保存失败自动回滚云端任务） |
| `GET /api/tasks` | 获取 115 离线任务列表（`page`/`page_size`/`status`；状态：`2`=完成、负数/`-1`=失败、`1`=等待中、`0`=下载中；合并本地 `error_message` 与 `organize_failed`） |
| `GET /api/tasks/{task_id}` | 查询单个离线任务详情 |
| `DELETE /api/tasks/{task_id}` | 删除 115 云端离线任务（不删除本地 DB 记录） |
| `GET /api/organize/records` | 分页查询整理记录（`status`: `success` / `skipped` / `failed`） |
| `GET /api/agent/archive/query` | Agent 归档聚合查询（`q`, `limit`；命中：`archived`/`in_flight`/`failed`/`skipped`） |
| `GET /api/config` / `PUT /api/config` | 读取配置 / 更新并写回 `config.yaml`（API 键名为 `p115` 与 `media`） |
| `GET /api/libraries` | 获取媒体库列表 |
| `GET /api/status` | 监控运行状态、下载中任务数与上次检查时间 |
| `GET /api/version` | 返回 `{"name": "mediabridge", "version": "1.0.0"}`（不包 `ApiResponse`） |

详细参数、响应示例、错误码与 TypeScript 定义请见 [`docs/api-reference.md`](../../docs/api-reference.md)。

## 目录结构

```text
apps/server/
├── main.py                 # FastAPI 入口、lifespan、认证中间件、全局异常处理
├── pyproject.toml          # 项目元数据与版本号
├── config.example.yaml     # 配置模板
├── requirements.txt        # 锁定依赖
├── pytest.ini              # pytest-asyncio 配置
├── app/
│   ├── api/                # 路由层（auth / tasks / organize / agent / config / system）
│   ├── core/               # 配置加载保存、AppContainer、数据库引擎、FastAPI DI
│   ├── models/             # ORM 模型（auth / offline_task / organize_record / path_id_cache）
│   ├── schemas/            # API 模型与云盘中立类型（CloudFile / CloudTask / CloudTaskStatus）
│   ├── services/           # 认证、云盘契约与 115 适配器、离线任务服务、文件整理、番号解析、过滤、路径缓存、版本
│   ├── tasks/              # 后台轮询器（TaskMonitor）
│   └── utils/              # magnet info_hash 解析与辅助函数
└── tests/                  # 15 个测试文件，221 个测试用例
```

## 测试与排查

```bash
cd apps/server
.venv/bin/python -m pytest tests -v
```

- **日志查看**：服务端通过 loguru 输出至 `sys.stderr`（Docker 部署使用 `docker logs mediabridge`），不写入 `logs/app.log`。
- **无法连接 115**：检查 `config.yaml` 中 `cloud.p115.cookies` 或 `P115_COOKIES` 是否有效（启动验证失败会打印 error 日志但不会中止启动）。
- **监控状态排查**：调用 `GET /api/status` 检查 `monitor_running` 与 `last_check_time`。
