# MediaBridge 技术文档（源码真源版）

> 本文档集完全基于仓库当前源码（基线提交 `87b34cd`）重新梳理生成，所有架构、接口、配置、流程与客户端行为均以实际代码实现为准。
> 如需查看项目原有 Markdown 及 `docs/` 文件中存在的错误、过时与遗漏内容，请直接查阅 [原文档错误与偏差审计报告](./doc-audit-report.md)。

## 项目定位

MediaBridge 是一个管理 **115 网盘离线下载**与**媒体文件自动整理归档**的单仓库（Monorepo）系统。

系统核心链路为：

```text
提交磁力链接（Web / Chrome 扩展 / 外部 Agent）
  → 115 离线下载
  → TaskMonitor 后台轮询状态
  → 下载完成后由 FileOrganizer 过滤视频并按媒体库规则重命名/移动归档
  → SQLite 持久化任务生命周期与整理记录（全程可追溯、可查询去重）
```

## 仓库目录结构（按当前源码核对）

```text
media-bridge/
├── .env.example                       # 管理员初始凭据与 Cookie 安全开关示例
├── .github/workflows/
│   ├── docker-publish.yml             # 统一 Docker 镜像构建与发布（server + web + infra）
│   └── extension-package.yml          # Chrome 扩展构建与 browser-extension prerelease 发布
├── apps/
│   ├── server/                        # FastAPI 异步后端服务（核心业务逻辑、认证、监控、整理）
│   │   ├── main.py                    # 应用入口、lifespan、全局认证中间件、全局异常处理
│   │   ├── pyproject.toml             # 项目元数据（name=mediabridge, version=1.0.0）
│   │   ├── config.example.yaml        # 配置文件模板
│   │   ├── app/
│   │   │   ├── api/                   # HTTP 路由层（auth / tasks / organize / agent / config / system）
│   │   │   ├── core/                  # 配置加载保存、AppContainer 容器、异步数据库、FastAPI DI
│   │   │   ├── models/                # SQLAlchemy ORM（User / ApiToken / AppSetting / OfflineTask / OrganizeRecord / PathIdCache）
│   │   │   ├── schemas/               # API 请求响应模型与云盘中立类型（CloudFile / CloudTask / CloudTaskStatus）
│   │   │   ├── services/              # 认证、云盘契约与 115 适配器、离线任务服务、文件整理、番号解析、过滤、路径缓存、版本
│   │   │   ├── tasks/                 # 后台轮询器（TaskMonitor）
│   │   │   └── utils/                 # 磁力 info_hash 解析与通用辅助函数
│   │   └── tests/                     # 15 个测试文件，221 个 pytest 测试用例
│   ├── web/                           # React 19 + Vite 8 + Tailwind CSS v4 + TanStack Query v5 管理台（支持 PWA）
│   ├── extension/                     # Chrome MV3 浏览器扩展（磁力链接捕获助手 v0.1.10）
│   └── agent/                         # 面向外部 Agent（如 Hermes）的接入手册与搜索 Playbook（非独立运行服务）
├── packages/
│   └── api-contracts/                 # 共享 API 契约目录（当前仅占位 README，尚未生成代码）
├── infra/
│   ├── Dockerfile                     # 多阶段镜像（Node 22 构建 Web + Python 3.12 运行 Nginx & Uvicorn）
│   ├── docker-compose.yml             # 单容器编排（8080:80，挂载 config.yaml / db / logs）
│   ├── nginx/nginx.conf               # SPA 静态托管与 FastAPI 反向代理配置
│   └── supervisor/supervisord.conf    # 进程管理（同时托管 uvicorn 与 nginx）
└── docs/                              # 文档目录
```

## 文档导航

| 文档 | 内容摘要 |
|------|----------|
| [架构与业务流程](./architecture.md) | 系统分层、依赖容器、认证与安全边界、数据库表结构、任务生命周期、文件整理与番号解析算法、缓存策略与 Mermaid 流程图 |
| [API 完整参考](./api-reference.md) | 认证与 CSRF 规则、统一响应与错误码、全部 19 个 HTTP 端点的请求/响应详述及准确 TypeScript 类型定义 |
| [配置、部署与开发指南](./configuration-and-deployment.md) | `config.yaml` 真实结构与旧格式兼容规则、全部环境变量、Docker/Nginx/Supervisor 运维细节、本地开发、测试与 CI/CD |
| [客户端与外部接入说明](./clients-and-integrations.md) | Web 管理台页面与认证流程、Chrome MV3 扩展捕获与提交流程、外部 Agent 接入规范 |
| [原文档错误与偏差审计报告](./doc-audit-report.md) | 逐文件汇总原有 `.md` 与 `docs/` 文件中与源码不一致的错误、过时与遗漏项，以及源码内的少量自检备注 |

## 技术栈一览

| 组件 | 核心技术 |
|------|----------|
| 服务端（`apps/server`） | FastAPI、Uvicorn、SQLAlchemy 异步引擎 + aiosqlite、Pydantic v2、PyYAML、loguru、p115client、pytest + pytest-asyncio |
| Web 前端（`apps/web`） | React 19、TypeScript 6（受 `typescript-eslint` peer 约束）、Vite 8、React Router 7、TanStack Query 5、Axios、Tailwind CSS 4、Radix UI / shadcn、Sonner、vite-plugin-pwa、Vitest 5 |
| 浏览器扩展（`apps/extension`） | Chrome Extension Manifest V3、TypeScript 7、Vite 8、Offscreen API |
| 生产运行环境（`infra`） | Docker（`node:22-alpine` 构建 + `python:3.12-slim` 运行）、Nginx、Supervisor |
