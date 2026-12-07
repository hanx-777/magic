# MAGIC 中文说明导航

根目录 [README.md](./README.md) 现已作为 MAGIC 的主中文首页文档维护，包含完整产品介绍、系统与 Agent 基础设施架构、核心能力源码索引、界面截图导览、快速开始与测试说明。

本文件保留为历史链接兼容页与常用入口汇总，避免外部引用失效。

## 常用文档入口

- **项目主文档（推荐首页）**：[README.md](./README.md)
- **Agent 基础设施架构设计**：[docs/product/agent-infrastructure-architecture.md](./docs/product/agent-infrastructure-architecture.md)
- **核心产品需求文档（PRD）**：[docs/product/prd-core-workflows.md](./docs/product/prd-core-workflows.md)
- **评测体系与可靠性保障**：[docs/product/evaluation-and-reliability.md](./docs/product/evaluation-and-reliability.md)
- **项目全局导览与演进史**：[PROJECT_OVERVIEW.md](./PROJECT_OVERVIEW.md)
- **部署、身份与跨设备迁移指南**：[docs/operations/deployment_and_migration.md](./docs/operations/deployment_and_migration.md)
- **交付说明与安全审计记录**：[DELIVERY.md](./DELIVERY.md)
- **赛题展示与诚实边界**：[COMPETITION_PITCH.md](./COMPETITION_PITCH.md)

## 快速启动与部署

### 本地启动

```bash
git clone https://github.com/hanx-777/magic.git
cd magic
corepack enable pnpm
pnpm install
cp .env.example .env.local
# 在 .env.local 中配置至少一个 LLM API Key（如 DEEPSEEK_API_KEY）与 SESSION_SECRET
pnpm dev
```

### 部署

MAGIC 以**单进程 Node 容器 + 一块持久卷（`/data`）**的形式部署：

```bash
docker build -t magic .
docker volume create magic-data
docker run -d -p 3000:3000 \
  -v magic-data:/data \
  -e DEEPSEEK_API_KEY=sk-... \
  -e DEFAULT_MODEL=deepseek:deepseek-v4-pro \
  -e SESSION_SECRET=... \
  magic
```

完整的 Docker 数据卷备份/恢复、跨设备数据迁移、TTS 语音配置与上线检查清单请见：[docs/operations/deployment_and_migration.md](./docs/operations/deployment_and_migration.md)。

## 测试命令

```bash
pnpm exec tsc --noEmit
pnpm lint
pnpm test        # Vitest 单元测试（108 个测试文件 / 687 条静态定义）
pnpm test:e2e    # Playwright 端到端测试（4 个套件 / 14 项用例）
pnpm build
```
