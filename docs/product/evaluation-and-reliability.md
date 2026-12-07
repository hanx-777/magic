# MAGIC 评测体系与可靠性保障方案

在编程教育场景下，仅仅依赖大模型输出是否“通顺”无法衡量产品可用性。MAGIC 将质量保障拆分为**确定性执行验证、输出契约与安全护栏、数据一致性与容错、以及分层自动化测试**四个层面。

---

## 1. 四层质量与评测框架

```mermaid
flowchart TB
  L1["第 1 层：确定性执行验证<br/>Pyodide + Web Worker 逐用例判题（AC/WA/RE/TLE）<br/>LLM 仅解释错因，绝不改判结论"]
  L2["第 2 层：Agent 输出契约与安全护栏<br/>Zod 纠错重试 · 防泄题拦截 · EvidenceBundle 引用白名单 · HTML 过滤"]
  L3["第 3 层：系统一致性与容错机制<br/>SQLite 20 步事务迁移 · 乐观锁 · 幂等键 · 阶段落库 · 离线重试"]
  L4["第 4 层：自动化回归测试<br/>108 个 Vitest 单元测试文件（687 条静态定义） + 4 个 Playwright E2E 套件（14 项用例）"]

  L1 --> L2 --> L3 --> L4
```

### 1.1 确定性判题与 LLM 诊断解耦

- **判定权收归确定性代码**：同一份学生代码与同一组测试用例在独立 Python 命名空间、`random.seed(0)` 和标准输出归一化（`lib/code-judge/normalize.ts`）下，多次运行结果逐字节一致。
- **受限 LLM 介入边界**：
  - 错因归因流水线（`lib/personalization/submission-pipeline.ts`）优先使用规则与执行事实提取器；仅当确定性置信度 `< 0.75` 时才调用 LLM 做受限归因；
  - 模型只能从服务端下发的合法 `conceptId` / `errorId` 列表和当前 `EvidenceBundle` 的 `[S#]/[E#]` 标签中选择，输出仍须通过服务端校验。

### 1.2 Agent 输出契约与引用评测规则

| 校验对象 | 校验位置 | 拦截的典型 Badcase | 失败处置 |
| --- | --- | --- | --- |
| 知识点生成草稿 | `lib/kp/schema.ts` + `lib/ai/schema-retry.ts` | JSON 截断、缺少必填字段、未知 `conceptId` | 精确字段错误回灌重试；移除未知概念并配平权重 |
| 自带题目编排计划 | `lib/explain/studio-schema.ts` | 概念题误塞代码步骤、缺少 `checkpoint`/`review`、步骤 ID 重复 | 返回具体报错重生成；超限后回退 `safeFallbackPlan` |
| 引导期防泄题 | `validateStudioPlanSafety` | 起始代码包含完整实现、首轮文案直接泄露答案 | 强制打回重试或降级，不直接渲染给学生 |
| RAG 引用溯源 | `lib/knowledge-base/evidence.ts` | 编造 `[S9]`、跨证据包引用、把本地执行 `[E1]` 冒充教材来源 | 服务端递归清洗非法标签并附加“证据不足”降级警告 |
| 互动组件与编辑 HTML | `lib/lecture/sanitize.ts` | 手动编辑或 LLM 生成的危险脚本/标签 | 服务端二次 `sanitize-html` 过滤 + 沙箱 iframe 隔离 |

### 1.3 数据一致性与异常恢复验证

- **幂等提交**：概念检查（`concept_attempts`）、代码提交（`code_submissions`）、讲题事件（`explain_events`）与知识追踪证据（`learning_evidence_events`）均通过 `client_id` / `idempotency_key` 防止断网重传产生脏数据。
- **并发与乐观锁**：知识点编辑与发布、归档操作、教师覆盖错因归因均带版本/修订校验；讲题分析用 `analysisGeneration` 防止过期结果回写。
- **长任务恢复与取消**：`generation_tasks` 阶段性落库 `partial_result`，取消时用数据库状态守卫 `WHERE status IN ('pending', 'running')` 杜绝竞态。

---

## 2. 自动化测试矩阵

### 2.1 Vitest 单元测试覆盖（`tests/`：108 个测试文件 / 687 条静态测试定义）

| 模块目录 | 测试文件数 | 静态用例数 | 核心验证点 |
| --- | ---: | ---: | --- |
| `tests/server/` | 11 | 116 | 多模型路由解析、Provider 配置、SSRF 防护、安全响应头、错误映射、用量持久化、TTS 配置 |
| `tests/store/` | 4 | 107 | KV 持久化、存储健康检查、作用域隔离、设置项校验 |
| `tests/ai/` | 13 | 84 | OpenAI/Anthropic/MiniMax/Xiaomi Provider 适配、Zod 纠错重试、LLM 重试、推理 SSE、思考预算 |
| `tests/explain/` | 10 | 56 | 自带题目编排 Schema 与防泄题护栏、会话存储、工作台状态恢复、附件清理、教师提问洞察分析 |
| `tests/kp/` | 7 | 53 | 知识点 Schema、版本与归档乐观锁、生成/任务/发布路由、知识体系发布校验 |
| `tests/quiz/` | 2 | 28 | 概念题服务端复判逻辑、数学公式文本处理 |
| `tests/api/` | 8 | 23 | 登录/注册/会话路由、`/api/health` 状态检查、模型探测校验、TTS 音频回补 |
| `tests/personalization/` | 5 | 20 | 执行事实提取、规则/LLM 归因决策、提交归因流水线、隐藏用例保护、推荐规则与教师覆盖 |
| `tests/code-judge/` | 4 | 18 | 输出归一化、Worker 协议与源码契约、代码跟踪帧上限、判题标签 |
| `tests/generation/` | 2 | 17 | 异步生成管线阶段执行、取消中断、刷新恢复、阶段性 `partial_result` 落库 |
| `tests/knowledge-tracing/` | 6 | 17 | 掌握度更新算法、幂等事件、乱序重放、跨日复习、历史数据回填、角色权限边界 |
| `tests/lecture/` | 4 | 15 | 课堂动作执行器、10 类动作覆盖度、HTML 安全过滤、TTS 动作关联 |
| `tests/auth/` | 5 | 13 | 账号注册、scrypt 密码与会话令牌、中间件鉴权边界、账号重置迁移 |
| `tests/progress/` | 1 | 13 | 概念检查/代码提交落库、回填与离线幂等重试 |
| `tests/audio/` | 4 | 11 | TTS 厂商适配、音频资产版本存储与设置持久化 |
| `tests/teach/` & `tests/topics/` | 3 | 20 | 教师工作台状态、知识体系编辑器、点播去重投票与状态流转 |
| `tests/knowledge-base/` & `tests/knowledge/` | 4 | 14 | 课程来源导入审核发布、FTS5 中文检索与短词回退、`EvidenceBundle` 非法引用拦截、概念图谱种子 |
| 其余模块（`components`、`diagram`、`db`、`usage`、`utils`、`students`、`client`、`settings`、`competition`、`lib`、根守卫） | 15 | 62 | 20 步 SQLite 顺序迁移幂等性、SVG 流程图布局、并发控制、设置校验、LLM 入口静态守卫、数据保留校验 |

### 2.2 Playwright 端到端测试（`e2e/tests/`：4 个套件 / 14 项端到端用例）

| 测试文件 | 用例数 | 验证场景 |
| --- | ---: | --- |
| `e2e/tests/code-judge.spec.ts` | 5 | 正确解法通过含隐藏用例在内全部测试；未实现起始代码报 WA 而非误报超时；单方法缺陷只失败对应测试；同一正确代码重复运行逐用例一致；死循环触发 TLE 且不卡死页面、后续提交正常恢复 |
| `e2e/tests/lecture-layout.spec.ts` | 6 | 在桌面（1440×1000）、平板（1024×768）、手机（390×844）三视口下验证讲解内容无遮挡且同层流程图连线不穿节点 |
| `e2e/tests/teach-workspace.spec.ts` | 2 | 教师打开最近知识点进入真实编辑预览；已完成异步任务支持恢复、刷新后留存、确认发布并重置为空白备课状态 |
| `e2e/tests/auth-registration.spec.ts` | 1 | 学生注册进入 `/learn` 且无法访问教师端敏感数据 |

---

## 3. 安全审计与回归纪律

项目在迭代过程中执行过两轮对抗性安全审计，相关漏洞均已修复并沉淀为回归测试（详见 [DELIVERY.md](../../DELIVERY.md)）：
- 消除默认配置无门禁风险与共享密钥伪造角色会话漏洞，升级为数据库会话令牌 + `scrypt` 密码哈希 + 登录限流；
- 补齐登出入口、账号停用即时失效机制，避免机房共用电脑串联学习记录；
- 在教师手改内容发布链路补充服务端二次 `sanitize-html` 过滤，防范存储型 XSS；
- 在 `tests/lint-llm-entry-guard.test.ts` 中加入入口守卫测试，防止业务代码绕过统一 `callLLM`/`streamLLM` 封装直连第三方接口。

---

## 4. 本地验证命令

```bash
pnpm exec tsc --noEmit   # TypeScript 静态类型检查
pnpm lint                # ESLint 规范检查
pnpm test                # 运行 Vitest 单元测试
pnpm test:e2e            # 运行 Playwright 浏览器端到端测试
pnpm build               # 验证 Next.js 生产构建
```
