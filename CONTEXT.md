# MediaBridge

管理 115 网盘离线下载与媒体文件整理的单仓库产品：Web 应用、浏览器扩展与外部 Agent（如 Hermes）共享同一个服务端。

领域词汇的权威来源是根级 [GLOSSARY.md](GLOSSARY.md)；本文件只保留项目背景与结构，不承载词条。

## 结构

- `apps/server`：FastAPI + SQLAlchemy async + SQLite（可配置 `DATABASE_URL`）服务端
- `apps/web`：React + Vite Web 应用
- `apps/extension`：Chrome MV3 浏览器扩展（磁力捕获）
- `apps/agent`：外部 Agent 接入层文档（接入手册与搜索 playbook，非独立运行服务）
- `packages/api-contracts`：共享 API 契约（预留）
- `infra/`：Docker + nginx + supervisor 部署配置

## 架构主轴

- **AppContainer & AuthService**：依赖容器统一管理所有服务生命周期；所有 `/api/*`（除 `/api/auth/login`）统一由认证中间件保护（Web 会话 Cookie + CSRF，扩展/Agent 使用 `mb_` Bearer 令牌）
- **CloudService seam**：云盘能力中立契约，115 原始 dict 与状态码不出 `P115CloudService` 适配器
- **OfflineTaskService**：离线任务的添加、生命周期状态迁移与 Agent 归档聚合查询唯一所有者；路由与监控器只做协议转换/轮询调度
- **可追溯性**：任务状态准确、文件按预期归档、异常可解释（error_message 落库 + 整理记录）
