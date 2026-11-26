# MediaBridge backend

## 环境与启动

- 虚拟环境固定用 `.venv`
- Python 路径：`.venv/bin/python`
- pip 路径：`.venv/bin/pip`
- 安装依赖：`.venv/bin/pip install -r requirements.txt`
- 本地启动：`.venv/bin/python -m uvicorn main:app --reload`

## 配置真源

- 真实配置结构看 `app/core/config.py` 和 `config.example.yaml`
- 当前代码读取 `config.yaml`；可用 `CONFIG_PATH` 覆盖路径
- cookies 可用 `P115_COOKIES` 环境变量覆盖；数据库连接可用 `DATABASE_URL` 覆盖
- 配置顶层键是 `database`（可选）、`cloud` 和 `media`
- 轮询配置真实字段是 `cloud.poll_interval_min` / `cloud.poll_interval_max`，115 cookies 在 `cloud.p115.cookies`
- 旧结构 `p115.*`、扁平 `cloud.cookies`、`rotation_training_interval_*` 只做兼容迁移；新增或修改文档时不要继续扩散旧写法
- `config.yaml` 不存在时，`load_config()` 会生成同目录 `config.example.yaml` 并直接 `sys.exit(1)`；若路径是目录（Docker 挂载陷阱）也会直接 `sys.exit(1)`

## 运行时结构

- 应用入口：`main.py`（含 `require_authentication` 全局认证/CSRF 中间件与全局异常处理器）
- `main.py` 的 lifespan 通过 `AppContainer`（挂载到 `app.state.container`）按顺序初始化：加载配置 → `init_db` 初始化数据库 → `AuthService.initialize()`（会话密钥与首个管理员）→ 创建/校验 `P115Client`（cookies 校验失败记录 error 但不中止启动）→ 创建 `P115CloudService`、`FileOrganizer`、`OfflineTaskService`、`TaskMonitor` → 启动后台监控
- 关闭时按顺序停止 `TaskMonitor` 并调用 `PathCache.cleanup()` 清理过期路径缓存
- 路由集中在 `app/api/`（`auth`、`tasks`、`organize`、`agent`、`config`、`system`）
- 配置、容器、数据库与 DI 在 `app/core/`
- 业务逻辑主要在 `app/services/`
- 后台轮询在 `app/tasks/monitor.py`

## 持久化与副作用

- 数据库 URL 优先级：`DATABASE_URL` 环境变量 > `config.yaml` 的 `database.url` > 默认 `sqlite+aiosqlite:///./db/data.db`（见 `app/core/database.py`）
- Docker Compose（`infra/docker-compose.yml`）相对仓库根目录挂载 `../config.yaml`、`../db`、`../logs`（后端日志实际输出到 `sys.stderr`，不向 `/app/logs` 写文件）
- `PUT /api/config` 会深拷贝并重新校验完整配置，通过 `save_config()` 写回 `config.yaml`（支持 Docker bind-mount 原地覆写）后更新 `app.state.container.config`
- 启动应用会校验 115 cookies、初始化管理员账户并启动后台监控；不是纯无副作用启动

## 测试与验证

- 全量测试：`.venv/bin/python -m pytest tests -v`（当前 221 个测试用例，15 个测试文件）
- 覆盖率：`.venv/bin/python -m pytest tests --cov=app --cov-report=html`
- 跑单文件：`.venv/bin/python -m pytest tests/test_api.py -v`
- 跑单测例：`.venv/bin/python -m pytest tests/test_monitor.py -k start_stop -v`
- 这个仓库服务端未配置独立 lint/typecheck 工具；不要编造 `ruff`、`mypy`、`tox`、`nox`、`just`、`make` 命令

## 代码阅读提示

- 改配置相关代码/文档时以 `app/core/config.py` 和 `config.example.yaml` 为准
- API 测试统一通过 `app.state.container` 注入 mock 依赖（与 `AppContainer` DI 模式一致）；改依赖注入时先看 `app/core/dependencies.py` 和 `tests/test_api.py`
- `TaskMonitor` 是纯轮询器，不直接访问数据库也不直接调用 `FileOrganizer`，只通过 `OfflineTaskService` 查询状态为 `added`/`downloading` 的系统任务并分派完成/失败处理；相关回归先看 `tests/test_monitor.py`
