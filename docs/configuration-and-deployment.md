# 配置、部署与开发指南

> 基线源码提交：`87b34cd`。所有配置键、环境变量、容器构建、Nginx 代理与测试命令均核对自当前源码。

## 1. 配置文件（`config.yaml`）

配置真源：`apps/server/app/core/config.py` 与 `apps/server/config.example.yaml`。

### 1.1 标准结构（顶层键：`database`、`cloud`、`media`）

```yaml
# 可选；省略时默认 sqlite+aiosqlite:///./db/data.db
database:
  url: "sqlite+aiosqlite:///./db/data.db"

# 必填
cloud:
  poll_interval_min: 60          # > 0，且 <= poll_interval_max
  poll_interval_max: 80
  p115:
    cookies: "UID=...; CID=...; SEID=...; KID=..."

# 必填
media:
  min_transfer_size: 200         # 默认最小文件大小（MB）
  video_formats:
    - mp4
    - mkv
    - ts
    - avi
    - mov
  libraries:
    - name: "电影"
      download_path: "/云下载/media/movies"
      target_path: "/media/转存/movies"
      min_transfer_size: 200     # <= 0 时使用 media.min_transfer_size
      type: "system"
    - name: "xx-MOODYZ"
      download_path: "/云下载/media/xx"
      target_path: "/media/xx/日韩"
      min_transfer_size: 200
      type: "xx-MOODYZ"
  xx:
    remove_keywords:
      - "hhd800.com@"
      - "_X1080X"
      - "[98t.tv]"
```

### 1.2 加载、容错与写回行为

- **路径解析**：优先读取 `CONFIG_PATH` 环境变量，未设置时默认读取 `apps/server/config.yaml`。
- **Docker 挂载目录陷阱检测**：若 `config_path` 是一个目录（宿主机缺失文件导致 Docker 自动创建空目录），启动时打印修复指引并 `sys.exit(1)`。
- **缺失模板生成**：若 `config_path` 不存在，自动在同目录生成 `config.example.yaml`（若不存在）并 `sys.exit(1)`。
- **向后兼容迁移（`Config._support_legacy_p115_key`）**：仍兼容读取旧顶层 `p115:`、旧扁平 `cloud.cookies` / `rotation_training_interval_*`、旧 `cloud.p115.poll_interval_*`，但**新配置请统一使用上面的标准结构**。
- **运行时写回（`save_config`）**：通过 Web 端或 `PUT /api/config` 修改配置会写回 `config.yaml`；默认使用同目录临时文件 `replace()` 原子替换，遇到 Docker 单文件 bind-mount 的 `EBUSY`/`EXDEV` 错误时自动降级为原地覆写。因此 **Docker 挂载 `config.yaml` 时不得加 `:ro`**。

---

## 2. 环境变量总表

| 变量名 | 适用范围 | 默认值 | 说明 |
|--------|----------|--------|------|
| `CONFIG_PATH` | 服务端 / Docker | `apps/server/config.yaml`（容器内 `/app/config.yaml`） | 配置文件绝对或相对路径 |
| `P115_COOKIES` | 服务端 | 无 | 覆盖 `config.yaml` 中的 `cloud.p115.cookies` |
| `DATABASE_URL` | 服务端 | 无（回落至 `config.yaml` → `sqlite+aiosqlite:///./db/data.db`） | 最高优先级数据库连接 URL |
| `LOG_LEVEL` | 服务端 | `INFO` | loguru 输出日志级别（输出到 `sys.stderr`） |
| `MEDIABRIDGE_ADMIN_USERNAME` | 服务端 / Docker | `admin` | 数据库无用户时首次创建的管理员用户名 |
| `MEDIABRIDGE_ADMIN_PASSWORD` | 服务端 / Docker | 空（自动生成 18 字节随机密码并打一次 warning 日志） | 首次创建的管理员密码，**至少 12 个字符**，不足则启动失败 |
| `MEDIABRIDGE_COOKIE_SECURE` | 服务端 / Docker | `true` | 是否为会话 Cookie 设置 `Secure` 标志；HTTPS 反代保持 `true`，仅可信本地 HTTP 设为 `false` |
| `IMAGE_NAME` | Docker Compose | `akaishuichiw/mediabridge:latest` | 覆盖 `infra/docker-compose.yml` 中的镜像名 |

---

## 3. 生产部署（Docker）

### 3.1 快速启动

```bash
cp apps/server/config.example.yaml config.yaml
cp .env.example .env
mkdir -p db
# 1. 编辑 config.yaml 填入有效的 115 cookies 与媒体库路径
# 2. 编辑 .env 设置至少 12 位的 MEDIABRIDGE_ADMIN_PASSWORD（本地 HTTP 时设 MEDIABRIDGE_COOKIE_SECURE=false）
docker compose -f infra/docker-compose.yml up -d
```

访问 `http://<host>:8080`。

### 3.2 容器内部结构（`infra/`）

- **多阶段构建（`infra/Dockerfile`）**：
  - 阶段 1（`node:22-alpine`）：编译 `apps/web` 生成 `dist/`
  - 阶段 2（`python:3.12-slim`）：安装 `nginx`、`supervisor` 与 `apps/server/requirements.txt`，复制后端源码、Nginx 配置、Supervisor 配置与前端构建产物至 `/usr/share/nginx/html`
- **进程托管（`infra/supervisor/supervisord.conf`）**：
  - `backend`：`uvicorn main:app --host 127.0.0.1 --port 8000`
  - `nginx`：`/usr/sbin/nginx -g "daemon off;"`（监听容器 `80` 端口）
  - 两者日志均重定向至容器标准输出/标准错误（`/dev/fd/1`、`/dev/fd/2`），可通过 `docker logs mediabridge` 查看。
  - > **注意**：尽管 `infra/docker-compose.yml` 挂载了 `../logs:/app/logs`，但当前后端 `main.py` 仅将日志写往 `sys.stderr`，并不向 `/app/logs` 写入日志文件。
- **Nginx 路由规则（`infra/nginx/nginx.conf`）**：
  - `/api/` → 反代至 `http://127.0.0.1:8000`
  - `/docs`、`/redoc`、`/openapi.json`、`/health` → **同样反代至 `http://127.0.0.1:8000`**（如需公网部署且不希望暴露 Swagger/ReDoc 文档，需在外层反代屏蔽上述路径或修改 `infra/nginx/nginx.conf`）
  - `/` → `try_files $uri $uri/ /index.html`（SPA 路由回退）
  - 静态资源（`js/css/png/jpg/jpeg/gif/ico/svg/woff/woff2`）缓存 1 年（`immutable`）

---

## 4. 本地开发与测试

### 4.1 服务端（`apps/server`）

Python 要求：`>=3.12`（与 `apps/server/pyproject.toml` 及 `infra/Dockerfile` 的 `python:3.12-slim` 一致）。

```bash
cd apps/server
python -m venv .venv
.venv/bin/pip install -r requirements.txt
cp config.example.yaml config.yaml
# 本地 HTTP 开发建议关闭 Secure Cookie
MEDIABRIDGE_COOKIE_SECURE=false .venv/bin/python -m uvicorn main:app --reload
```

运行测试（当前共 15 个测试文件、221 个测试用例，`pytest.ini` 已配置 `asyncio_default_fixture_loop_scope = function`）：

```bash
cd apps/server
.venv/bin/python -m pytest tests -v
```

### 4.2 Web 前端（`apps/web`）

Node 要求：`>=22.12.0`。开发服务器自动将 `/api` 代理至 `http://localhost:8000`。

```bash
cd apps/web
npm ci
npm run dev       # 本地开发
npm run build     # TypeScript 编译 + Vite 生产构建
npm test          # 运行 Vitest 单元测试（src/types/api.test.ts）
npm run lint      # ESLint 检查
```

### 4.3 浏览器扩展（`apps/extension`）

Node 要求：`^20.19.0 || >=22.12.0`。

```bash
cd apps/extension
npm ci
npm run build     # 输出到 apps/extension/dist
```

打开 `chrome://extensions` → 开发者模式 → 移除旧版解压扩展（仅保留一个副本）→ **加载已解压的扩展程序** → 选择 `apps/extension/dist`。

---

## 5. CI/CD 工作流（`.github/workflows/`）

| 工作流文件 | 触发条件 | 产物与发布目标 |
|-----------|----------|----------------|
| `docker-publish.yml` | 推送 `main` 分支或 `v*` 标签且命中 `apps/server/**`、`apps/web/**`、`infra/**`、`.dockerignore` 或 workflow 自身；支持手动触发 | 构建 `infra/Dockerfile` 并推送至 Docker Hub `${DOCKERHUB_USERNAME}/mediabridge`（tag 含 branch/tag/sha/`latest`） |
| `extension-package.yml` | 推送 `main` 分支且命中 `apps/extension/**` 或 workflow 自身；支持手动触发 | 用 Node 22 构建 `apps/extension/dist`，打包 `mediabridge-extension.zip`，上传 artifact 并更新 GitHub Releases 的滚动 prerelease `browser-extension` |
