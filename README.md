<div align="center">
  <img src="./docs/assets/magic-hero.svg" alt="MAGIC — Verifiable AI Agent Platform for CS Education" width="100%" />
</div>

<br />

# MAGIC — 面向编程教育的可验证智能体平台

> **English Overview:** **MAGIC** is a verifiable AI teaching & learning platform built for *Data Structures & Algorithms* courses (Next.js 16, React 19, TypeScript). Student Python submissions run deterministically inside an isolated browser **Pyodide WebAssembly** sandbox (`AC/WA/RE/TLE`) with concept-level error attribution; teacher generation runs as resumable background tasks backed by **SQLite FTS5 + BM25 RAG** citation validation (`[S#]` / `[E#]`).

> 面向《数据结构与算法》课程的 AI 教学与学习平台：**代码提交经由浏览器沙箱确定性执行验证，知识点讲解附带可追溯的检索证据，长耗时 Agent 任务支持阶段落库与断点恢复。**

![Next.js 16](https://img.shields.io/badge/Next.js-16-black)
![React 19](https://img.shields.io/badge/React-19-149eca)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6)
![SQLite FTS5](https://img.shields.io/badge/SQLite-FTS5%20%2B%20BM25-003b57)
![Pyodide WASM](https://img.shields.io/badge/Sandbox-Pyodide%20%2B%20Web%20Worker-3776ab)
![Tests](https://img.shields.io/badge/Tests-108%20Unit%20%2B%204%20E2E-2ea44f)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow)

---

## 为什么做 MAGIC

通用大模型用于数据结构与算法教学时，存在三个很实际的落地问题：

1. **讲解容易幻觉，缺乏课程依据**：模型可以流畅输出概念，但引用不可核验，教师也无法把自有讲义和课程标准约束到生成链路里。
2. **代码“能说不能验”**：模型直接读代码猜对错并不可靠，学生提交后的报错也缺乏与具体测试事实绑定的错因诊断。
3. **复杂教学任务耗时长、易中断**：一次完整的备课或讲题编排需要多阶段模型调用，传统同步请求既无法查看进度，刷新页面还会直接丢失上下文。

MAGIC 围绕这三点，构建了一套面向编程教学场景的**可验证 Agent 系统**：

- **学生端（`/learn`、`/learn/[kpId]`、`/learn/ask`）**：把“流程拆解 → 分步 PPT 讲解与课堂动作（可选 TTS 语音）→ 概念检查 → Pyodide 沙箱编程练习 → 错因归因与下一步推荐”整合在同一学习工作台；学生也可以贴入课外题目或截图，由 Agent 按固定能力注册表编排分步引导。
- **教师端（`/teach`、`/teach/sources`、`/teach/class`、`/teach/requests`）**：输入知识点后后台异步生成学生版/教师版双套演示与练习草稿，支持预览编辑、课程来源审核发布、知识点点播处理，以及按题/按提交维度的班级学情与错因复核。

---

## 系统与 Agent 基础设施架构

```mermaid
flowchart TB
  subgraph Client["前端工作台（Next.js 16 App Router + React 19）"]
    LearnUI["学生学习台 /learn/[kpId]<br/>PPT 演示 · 流程图 · 概念检查 · 编程练习"]
    AskUI["自带题目 Agent 台 /learn/ask<br/>审题 · 分步引导 · 动画/代码跟踪 · 分层提示"]
    TeachUI["教师备课与学情 /teach · /teach/sources · /teach/class<br/>异步生成 · 双演示编辑 · 来源审核 · 学情洞察"]
    Sandbox["浏览器隔离沙箱<br/>Pyodide + Web Worker（5s 超时强杀）<br/>Ultra Interaction 沙箱 iframe"]
  end

  subgraph Runtime["Agent Runtime 与输出控制"]
    Router["多模型 Provider 抽象层<br/>lib/ai/providers.ts · lib/ai/llm.ts"]
    Registry["领域能力注册表与任务编排<br/>lib/explain/studio-schema.ts · studio-analysis.ts"]
    Guard["Zod 校验重试 + 防泄题安全护栏 + 兜底计划<br/>lib/ai/schema-retry.ts · validateStudioPlanSafety"]
    TaskMgr["异步长任务调度与中断控制<br/>lib/generation/run-task.ts · tasks-store.ts · task-abort.ts"]
  end

  subgraph Data["RAG、状态持久化与评测追踪（SQLite · 20 版迁移）"]
    RAG["课程知识库与 RAG 检索<br/>SQLite FTS5 (trigram) + BM25 + EvidenceBundle<br/>lib/knowledge-base/store.ts · evidence.ts"]
    StateDB["状态持久化与乐观锁存储<br/>generation_tasks · explain_requests · kp_progress"]
    Eval["确定性判题 + 错因归因 + 知识追踪<br/>lib/code-judge/ · lib/personalization/ · lib/knowledge-tracing/"]
  end

  LearnUI <--> Sandbox
  AskUI <--> Sandbox
  LearnUI --> Eval
  AskUI --> Registry
  TeachUI --> TaskMgr
  TeachUI --> RAG

  Registry --> Router
  TaskMgr --> Router
  Router --> Guard
  Registry --> RAG
  TaskMgr --> RAG
  TaskMgr --> StateDB
  Registry --> StateDB
  Sandbox --> Eval
  Eval --> RAG
```

---

## 核心能力与工程实现

| 模块方向 | 核心设计 | 关键源码 |
| --- | --- | --- |
| **Agent Runtime 与能力编排** | 定义 7 类受控教学能力（`explanation`、`checkpoint`、`calculation`、`algorithmTrace`、`codeTrace`、`codeRunner`、`review`），按题型约束步骤合法性，统一接入 DeepSeek、OpenAI、Anthropic、Google、Qwen、GLM、MiniMax、Kimi、小米、Ollama 等多模型 Provider 与思考预算适配。 | [`lib/explain/studio-schema.ts`](./lib/explain/studio-schema.ts)<br>[`lib/explain/studio-analysis.ts`](./lib/explain/studio-analysis.ts)<br>[`lib/ai/providers.ts`](./lib/ai/providers.ts) |
| **结构化输出校验与治理** | `zodRetryValidate` 将 Zod 校验失败字段路径回灌至下一次重试；`validateStudioPlanSafety` 拦截首轮答案泄露与带完整实现的 `starterCode`；连续失败时降级至确定性 `safeFallbackPlan`，不阻断用户继续学习。 | [`lib/ai/schema-retry.ts`](./lib/ai/schema-retry.ts)<br>[`lib/explain/studio-schema.ts`](./lib/explain/studio-schema.ts)<br>[`lib/explain/studio-analysis.ts`](./lib/explain/studio-analysis.ts) |
| **代码沙箱与确定性判题** | 在无 DOM 权限的 Web Worker 内运行 Pyodide（WASM Python），每个测试用例重置独立命名空间、`random.seed(0)`、模块与 `builtins` 基线并限制 64KB 输出；冷启动（30s）与用例超时（5s）分离，死循环通过 `worker.terminate()` 可靠中止，产出确定性 `AC/WA/RE/TLE`。 | [`public/pyodide-worker.js`](./public/pyodide-worker.js)<br>[`lib/code-judge/runner.ts`](./lib/code-judge/runner.ts)<br>[`lib/code-judge/normalize.ts`](./lib/code-judge/normalize.ts) |
| **RAG 知识库与引用溯源** | 支持教师导入与审核发布课程来源（`draft → reviewed → published → archived`），通过 SQLite FTS5（`trigram`）与 `-bm25()` 排序检索片段并封装为不可变 `EvidenceBundle`；严格隔离课程来源 `[S#]` 与本地执行证据 `[E#]`，服务端递归校验引用标签并在证据不足时自动降级提示。 | [`lib/knowledge-base/store.ts`](./lib/knowledge-base/store.ts)<br>[`lib/knowledge-base/evidence.ts`](./lib/knowledge-base/evidence.ts)<br>[`docs/knowledge-base/rag_and_citation_design.md`](./docs/knowledge-base/rag_and_citation_design.md) |
| **长任务状态管理与过程透明** | 耗时 2.5–5 分钟的备课生成管线拆分为后台异步任务（`kp-author → lecture-decks → done`），第一阶段完成后即落库 `partial_result`；支持进度轮询、进程内 `AbortController` + 数据库状态守卫取消、页面刷新/跨设备恢复；讲题工作台持久化 `workspace_state` 并通过 `analysisGeneration` 防止过期结果回写。 | [`lib/generation/run-task.ts`](./lib/generation/run-task.ts)<br>[`lib/generation/tasks-store.ts`](./lib/generation/tasks-store.ts)<br>[`lib/explain/studio-store.ts`](./lib/explain/studio-store.ts) |
| **自动评测、归因与知识追踪** | 判题结论完全由沙箱确定性产出，LLM 仅做错因解释与低置信度（`< 0.75`）下的受限归因；学生可反馈归因不准确，教师可在乐观锁下修正（保留 `superseded` 历史）；结合幂等学习事件（`client_id` / `idempotency_key`）更新 10 模块 / 32 概念 / 42 前置依赖的稀疏掌握度状态与变化日志。 | [`lib/personalization/submission-pipeline.ts`](./lib/personalization/submission-pipeline.ts)<br>[`lib/knowledge-tracing/algorithm.ts`](./lib/knowledge-tracing/algorithm.ts)<br>[`lib/knowledge/`](./lib/knowledge/) |

> 深入设计文档见：[Agent 基础设施架构设计](./docs/product/agent-infrastructure-architecture.md) · [核心产品需求文档（PRD）](./docs/product/prd-core-workflows.md) · [评测与质量保障方案](./docs/product/evaluation-and-reliability.md)

---

## 产品界面导览

| 入口与学生学习 | 互动讲解与代码沙箱 |
| --- | --- |
| ![身份入口与记住登录](./docs/assets/screenshots/00-enter.png)<br>用户名/密码登录与 30 天数据库会话管理 | ![知识点讲解与互动演示](./docs/assets/screenshots/02-knowledge-lecture.png)<br>PPT 讲解演示、课堂动作、可视化流程与练习一体化工作台 |
| ![学生端知识点首页](./docs/assets/screenshots/01-learn-home.png)<br>已发布知识点卡片、个人完成度角标与“我想学”点播入口 | ![Python 代码运行与用例反馈](./docs/assets/screenshots/03-code-runner.png)<br>浏览器 Pyodide 沙箱实时运行 Python 并返回用例级判题反馈 |

| 自带题目 Agent 讲解 | 教师备课与班级学情 |
| --- | --- |
| ![学生自带题目讲解入口](./docs/assets/screenshots/04-exercise-ask.png)<br>贴题面/传截图/附代码，由 Agent 动态编排分步引导流程 | ![教师端知识点生成入口](./docs/assets/screenshots/05-teach-generate.png)<br>异步生成讲解结构、学生/教师双套演示与练习草稿 |
| ![教师端班级学情](./docs/assets/screenshots/06-teach-class.png)<br>按知识点查看学习进度、按题选项分布、代码提交流与 CSV 导出 | ![学生自带题目的教师洞察](./docs/assets/screenshots/07-teach-questions.png)<br>聚合班级困惑热词、提示使用层数、答案前通过率与错因分布 |

---

## 快速开始

### 环境要求

- Node.js `>= 20.9.0`
- pnpm（可通过 `corepack enable pnpm` 启用）
- 至少一个受支持的 LLM Provider API Key（默认 DeepSeek，也支持 OpenAI、Anthropic、Google、Qwen、GLM、MiniMax、Kimi、Ollama 等）

### 本地启动

```bash
git clone https://github.com/hanx-777/magic.git
cd magic
corepack enable pnpm
pnpm install          # 自动构建 @openmaic/dsl、@openmaic/storage、@openmaic/renderer
cp .env.example .env.local
```

编辑 `.env.local`，填入模型配置与会话签名密钥：

```env
DEEPSEEK_API_KEY=sk-...
DEFAULT_MODEL=deepseek:deepseek-v4-pro
SESSION_SECRET=replace-with-a-long-random-secret
```

启动开发服务器：

```bash
pnpm dev
```

访问 `http://localhost:3000`：

1. 在 `/enter` 注册或登录学生/教师账号；
2. 学生端进入 `/learn` 体验知识点学习工作台，或访问 `/learn/ask` 体验自带题目 Agent 引导；
3. 教师端进入 `/teach` 体验异步备课生成、双演示预览与发布，在 `/teach/sources` 管理课程知识库来源，在 `/teach/class` 查看班级学情。

> Docker 容器部署、数据卷备份、跨设备迁移与 TTS 语音配置详见：[部署与迁移指南](./docs/operations/deployment_and_migration.md)。

---

## 工程质量与自动化测试

仓库围绕 Agent 输出校验、沙箱确定性、RAG 引用边界、异步任务状态机、数据库迁移与安全鉴权建立了分层自动化测试：

- **单元测试（Vitest）**：`108` 个测试文件、`687` 条静态测试定义，覆盖多模型 Provider 与重试、Zod Schema 校验、Pyodide 协议与归一化、SQLite FTS5/BM25 与 `EvidenceBundle` 引用拦截、异步任务取消与恢复、知识追踪算法、错因归因流水线、身份鉴权与安全过滤等模块。
- **端到端测试（Playwright）**：`4` 个 E2E 套件（`14` 项端到端用例，含多视口响应式布局校验），覆盖学生注册与权限隔离、真实 Pyodide 判题与死循环超时恢复、讲稿与流程图布局、以及教师异步任务刷新恢复与发布流程。

```bash
pnpm exec tsc --noEmit   # TypeScript 静态类型检查
pnpm lint                # ESLint 检查
pnpm test                # Vitest 单元测试
pnpm test:e2e            # Playwright 端到端测试（首次需 pnpm exec playwright install chromium）
pnpm build               # 生产构建验证
```

---

## 项目目录结构

```text
app/
  enter/                 登录/注册与邀请码绑定入口
  learn/                 学生端（知识点列表、学习工作台 /learn/[kpId]、自带题目 /learn/ask）
  teach/                 教师端（异步备课、知识点管理、来源库 /sources、点播 /requests、花名册 /roster、学情 /class）
  api/                   REST 与流式接口（kp、learn、knowledge、mastery、progress、code-diagnose、error-attributions 等）

components/
  code-judge/            语法高亮编辑器、Pyodide 运行器、练习编辑面板
  evidence/              RAG 来源引用与执行证据展示组件
  explain/               自带题目 Agent 工作台、算法状态动画与代码单步跟踪视图
  knowledge/             知识点模块切换器、概念检查、流程图与编辑组件
  lecture/               PPT 幻灯片与课堂动作播放器、Ultra Interaction 沙箱宿主
  teach/                 教师双演示预览、知识体系标签编辑器、来源管理面板

lib/
  ai/, server/           多模型 LLM Provider 抽象、Zod 纠错重试、思考预算路由与用量统计
  audio/                 多厂商 TTS 适配器与版本化音频资产管理
  auth/                  scrypt 密码哈希、数据库会话令牌与登录限流
  code-judge/            Pyodide 判题协议、输出归一化、执行器与错因诊断
  db/                    SQLite 连接单例与 20 步顺序事务迁移
  explain/               Agent 能力注册表、安全护栏、工作台状态持久化与学情分析
  generation/            异步备课任务调度、阶段性落库与进程内取消控制
  knowledge/             课程知识图谱模型（10 模块、32 概念、42 前置边、13 错误分类）
  knowledge-base/        课程来源版本管理、SQLite FTS5 + BM25 检索、EvidenceBundle 引用校验
  knowledge-tracing/     可解释知识追踪 V1、幂等学习事件与历史数据回填
  kp/                    知识点数据模型、Zod 校验、乐观锁与版本归档
  lecture/               PPT 演示动作执行器、播放状态机与并行生成管线
  personalization/       确定性优先错因归因、教师复核覆盖与下一步学习推荐
  progress/              概念检查与代码提交持久化、离线缓冲与幂等重试

packages/
  @openmaic/dsl/         幻灯片与课堂动作类型契约
  @openmaic/renderer/    PPT 只读画布渲染器
  @openmaic/storage/     浏览器端 KV 持久化适配

public/pyodide-worker.js 浏览器 Web Worker 隔离式 Python 执行沙箱
content/knowledge-points 启动种子知识点 JSON
docs/                    产品 PRD、Agent 架构设计、评测方案、RAG/知识追踪/个性化与运维文档
tests/, e2e/             108 个 Vitest 单元测试文件 + 4 个 Playwright E2E 套件
```

---

## 文档导航

| 文档 | 内容说明 |
| --- | --- |
| [docs/product/agent-infrastructure-architecture.md](./docs/product/agent-infrastructure-architecture.md) | **Agent 基础设施架构设计**：Runtime 编排、Zod 治理、Pyodide 沙箱、RAG 溯源、异步任务与知识追踪的完整技术设计 |
| [docs/product/prd-core-workflows.md](./docs/product/prd-core-workflows.md) | **核心产品需求文档（PRD）**：场景痛点、竞品对照、4 条核心路径、异常降级策略与产品边界 |
| [docs/product/evaluation-and-reliability.md](./docs/product/evaluation-and-reliability.md) | **评测与质量保障方案**：确定性判题、安全护栏、幂等容错与完整测试矩阵 |
| [PROJECT_OVERVIEW.md](./PROJECT_OVERVIEW.md) | 项目全局导览、页面地图、迭代演进脉络与核心数据模型 |
| [docs/operations/deployment_and_migration.md](./docs/operations/deployment_and_migration.md) | 本地启动、Docker 持久卷部署、跨设备数据迁移与 TTS 配置清单 |
| [docs/knowledge-base/rag_and_citation_design.md](./docs/knowledge-base/rag_and_citation_design.md) | 课程知识库 FTS5 检索、`EvidenceBundle` 与引用校验规范 |
| [docs/knowledge-tracing/mastery_algorithm_v1.md](./docs/knowledge-tracing/mastery_algorithm_v1.md) | 可解释知识追踪 V1 算法与证据模型 |
| [docs/personalization/error_attribution.md](./docs/personalization/error_attribution.md) | 确定性优先错因归因与推荐规则设计 |
| [DELIVERY.md](./DELIVERY.md) | 代码复用/重建/自研边界、安全审计修复记录与已知技术债 |
| [COMPETITION_PITCH.md](./COMPETITION_PITCH.md) | 赛题展示摘要与诚实能力边界说明 |

---

## 诚实边界说明

- **浏览器沙箱定位**：Pyodide + Web Worker 用于学习过程中的确定性代码运行与即时用例反馈，不替代服务端防作弊 OJ，不作为正式考试评分依据。
- **知识库检索与引用边界**：仓库默认不预置受版权保护的教材正文；引用校验确保 `[S#]/[E#]` 标签真实有效且属于当前 `EvidenceBundle`，不宣称完成形式化语义蕴含证明。
- **单进程部署形态**：因使用本地 SQLite 与持续 2.5–5 分钟的后台生成管线，系统以单进程 Node 容器 + 持久卷方式运行，而非 Serverless 函数。

---

## License

MIT License — 详见 [LICENSE](./LICENSE)。
