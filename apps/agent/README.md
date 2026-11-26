# MediaBridge Agent 接入层

本目录不是独立安装或运行的本地服务，而是面向外部 AI Agent（如 Hermes）的接入说明与搜索手册：

- [`AGENTS.md`](./AGENTS.md)：认证方式、归档去重与任务提交 API 规范、三条接入铁律
- [`docs/search-playbook.md`](./docs/search-playbook.md)：番号资源搜索实测源状态与候选评判指南

所有后端接口（包括 `GET /api/agent/archive/query`）均由 `apps/server` 统一提供，完整 API 契约另见 [`docs/api-reference.md`](../../docs/api-reference.md)。
