# MAGIC 参赛升级基线审计

审计日期：2026-08-04
审计分支：`feat/competition-upgrade`
基准提交：`main@65a644f`（`codeReview`）

本阶段只做基线审计、保护性测试和实施计划，不修改产品功能、公开 API、数据库结构、Cookie、Provider schema、`StudioStep` 或学习事件类型。

## 修改前保护记录

### Git

`git status --short`：无输出，工作区干净。

`git branch --show-current`：

```text
main
```

`git log -5 --oneline`：

```text
65a644f codeReview
0061295 8.3
0514240 feat: quick model switcher next to settings, and actually wire it up
414ed4f feat(learn): collapsible left tab bar for 知识点/习题讲解
2c00475 fix: archive optimistic-lock gap + generation task stale-detection
```

### package.json scripts

```json
{
  "postinstall": "cd packages/@openmaic/dsl && pnpm run build && cd ../storage && pnpm run build && cd ../renderer && pnpm run build",
  "dev": "next dev",
  "build": "next build",
  "start": "next start",
  "lint": "eslint",
  "check:i18n-keys": "node scripts/check-i18n-keys.mjs",
  "check:package-versions": "node scripts/check-package-version-bumps.mjs",
  "check": "prettier . --check",
  "format": "prettier . --write",
  "auth:secret": "tsx scripts/auth-secret.ts",
  "test": "vitest run",
  "test:package-tarballs": "node scripts/smoke-test-package-tarballs.mjs",
  "test:e2e": "playwright test",
  "test:e2e:ui": "playwright test --ui"
}
```

### 修改前测试基线

| 命令                                  | 结果                                                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `pnpm lint`                           | 通过                                                                                                 |
| `pnpm exec tsc --noEmit`              | 通过                                                                                                 |
| `ALLOW_LOCAL_NETWORKS=true pnpm test` | 77 个文件、661 项测试通过                                                                            |
| `pnpm build`                          | 通过                                                                                                 |
| `pnpm test:e2e`                       | 失败于浏览器启动前：Playwright Chromium executable 不存在；7 项用例中 3 项在启动阶段失败，4 项未运行 |

构建和 E2E 均提示 Next.js 16.1.2 的 `middleware` 文件约定已弃用，应后续迁移到 `proxy`。该警告不影响本轮基线结果。

本轮按计划尝试 `pnpm exec playwright install chromium`。命令下载到 100% 后超过 90 秒未退出，人工中止，退出码 130；随后重跑 `pnpm test:e2e`，仍失败于同一个 `chromium_headless_shell-1208` 可执行文件缺失错误。

## 数据库基线

真实本地库只做只读结构检查，不输出密钥、学生身份或题目正文。

`PRAGMA user_version = 11`。迁移定义位于 `lib/db/migrations.ts`，版本 1 到 11 连续，采用追加式 schema history；`tests/db/migrations.test.ts` 覆盖迁移连续性、幂等升级和旧库兼容。

当前表：

```text
app_secrets
code_submissions
concept_answers
concept_attempts
explain_artifacts
explain_attachments
explain_events
explain_requests
explain_turn_claims
explain_turns
generation_tasks
knowledge_point_versions
knowledge_points
kp_progress
students
topic_request_votes
topic_requests
```

本地运行数据的汇总规模：`knowledge_points=3`，`students=1`，`kp_progress=2`，`explain_requests=1`，`generation_tasks=1`。这些只说明迁移和数据保护边界存在，不构成真实用户试用证据。

## 新增保护性测试

新增 `tests/competition/data-preservation.test.ts`，使用临时 SQLite 数据库和空的临时内容目录，不访问 `data/magic.db`。测试覆盖：

- 创建知识点与学生花名册。
- 写入讲解进度、概念检查作答、一次 WA 和一次 AC 代码提交。
- 更新、发布态保留、归档、恢复知识点。
- 关闭并重开数据库连接。
- 验证学生、进度、概念答案、代码提交、版本历史、数据库版本和 `prerequisites` 字段未丢失。

该测试防止后续参赛升级误伤已有学生端、教师端、知识点发布、Pyodide 判题遥测、学情和 SQLite 数据。

## 已有关键能力

| 能力                                | 证据                                                                                                            |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 知识点 schema、发布、归档、版本历史 | `lib/kp/types.ts`、`lib/kp/schema.ts`、`lib/kp/store.ts`、`tests/kp/store.test.ts`                              |
| SQLite 顺序迁移                     | `lib/db/migrations.ts`、`tests/db/migrations.test.ts`                                                           |
| 学生花名册与软删除                  | `lib/students/store.ts`、`tests/students/store.test.ts`                                                         |
| 学习记录与班级聚合                  | `lib/progress/store.ts`、`lib/progress/analytics.ts`、`tests/progress/store.test.ts`                            |
| 浏览器 Pyodide 判题协议             | `lib/code-judge/*`、`public/pyodide-worker.js`、`tests/code-judge/*`、`e2e/tests/code-judge.spec.ts`            |
| 错因讲解                            | `lib/code-judge/diagnose.ts`、`app/api/code-diagnose/route.ts`、`lib/prompts/templates/code-diagnose/system.md` |
| 自带题目工作台与公开序列化          | `lib/explain/studio-schema.ts`、`lib/explain/studio-store.ts`、`lib/explain/analytics.ts`、`tests/explain/*`    |
| 后台生成任务                        | `lib/generation/tasks-store.ts`、`lib/generation/run-task.ts`、`tests/generation/*`                             |
| 认证与门禁                          | `lib/auth/*`、`middleware.ts`、`app/api/auth/*`、`tests/auth/*`、`tests/api/auth-login-route.test.ts`           |
| Provider 与模型路由                 | `lib/ai/*`、`lib/server/resolve-model.ts`、`tests/server/*`、`tests/ai/*`                                       |

## 差距地图

| 能力           | 当前状态       | 结论与证据                                                                                                                                                                       |
| -------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 学科知识点体系 | 部分实现       | `KnowledgePoint` 有 `module`、`difficulty`、`prerequisites` 和发布状态，仓库有 3 个种子知识点；`prerequisites` 主要出现在 schema、prompt、内容和测试中，未见生产消费方。         |
| 权威知识库     | 数据基础已存在 | SQLite、版本历史、发布、归档和导出目标已存在；缺少来源、作者、审核状态、教材章节、权威等级等元数据。                                                                             |
| RAG 与引用     | 尚未实现       | 未发现向量索引、检索层、引用返回契约或来源展示；`probe-models` 里排除 embedding 模型只是模型列表过滤，不是 RAG。                                                                 |
| 错因结构化归因 | 部分实现       | `diagnoseFailure` 返回 `likelyCause`、`hint`、`knowledgePoint`，但 `knowledgePoint` 是模型自由短语；`app/api/code-diagnose/route.ts` 只校验字符串，不映射、不落库真实知识点 ID。 |
| 知识追踪       | 部分实现       | `concept_attempts`、`concept_answers`、`code_submissions`、`kp_progress` 已记录学习行为；没有掌握度、置信度、时间衰减或状态转移模型。                                            |
| 个性化推荐     | 尚未实现       | `/learn` 展示已发布知识点列表，编程练习是知识点固定字段，不随学生状态生成或排序。                                                                                                |
| 学生学习报告   | 尚未实现       | 学生端有进度回填和角标，教师端有班级学情；未发现学生个人报告页、雷达图、趋势图或总结生成。                                                                                       |
| 教师教学建议   | 部分实现       | `KnowledgePoint.teacherNotes` 和教师端学情存在；缺少基于班级错误、提示和提交结果自动生成的教学建议。                                                                             |
| 多 Agent 编排  | 尚未实现       | 当前是多个独立 LLM 调用和 prompt 模板；没有 Agent 编排层、共享状态、`AgentRun` 表或协作过程记录。不建议本轮为叙事而包装。                                                        |
| 效果验证       | 数据基础已存在 | 有学习事件、学情指标、Vitest 和 E2E；缺少离线评测集、诊断准确率、学习效果对照实验、用户反馈统计。                                                                                |
| 用户试用       | 尚未实现       | 仓库没有可验证的招募、问卷、访谈、试用协议或匿名反馈数据。本地少量运行数据不作为试用证据。                                                                                       |
| 竞赛提交材料   | 部分实现       | `README-zh.md`、`PROJECT_OVERVIEW.md`、`DELIVERY.md`、`COMPETITION_ALIGNMENT.md`、`COMPETITION_PITCH.md` 和截图已存在；部分数字过期，缺少正式证据包和真实试用材料。              |

## 可信边界

- Pyodide 判题是真实执行，但运行在学生浏览器内，适合学习过程的即时反馈。
- `app/api/progress/route.ts` 接收客户端上报的 `verdict`、通过数和报告；这些数据可以被伪造，不能作为防作弊 OJ 或正式评分。
- 自带题目的 `local_passed_at` 是答案揭示前的本地通过遥测；`validation_passed` 保留给未来服务端可信判题，本轮不应由学生流程生成。
- LLM 错因讲解只解释既有判题结果，不改变 AC/WA/RE/TLE 结论。
- 自带题目完整解答必须按 README 和产品文案说明为辅助参考，不能宣传为权威标准答案。

## 风险文件

| 文件或目录                                                    | 风险                                                                   |
| ------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `lib/db/migrations.ts`                                        | 任何修改旧迁移或跳号都会影响已有 SQLite 数据升级。                     |
| `lib/kp/store.ts`                                             | 发布、更新、归档、恢复和版本历史是知识点数据保护核心。                 |
| `lib/progress/store.ts`、`app/api/progress/route.ts`          | 客户端学习事件与教师学情口径集中在这里，误改会造成进度丢失或指标失真。 |
| `lib/explain/studio-schema.ts`、`lib/explain/studio-store.ts` | 自带题目公开序列化、提示门禁、本地通过和答案揭示边界集中在这里。       |
| `public/pyodide-worker.js`、`lib/code-judge/*`                | 判题协议、超时、输出截断、用例展示和错因输入依赖这些边界。             |
| `lib/generation/tasks-store.ts`、`lib/generation/run-task.ts` | 后台生成任务的状态机、恢复、取消和阶段性落库风险较高。                 |
| `lib/auth/*`、`middleware.ts`                                 | Cookie、角色权限、认证未就绪、健康检查和进入码安全边界集中。           |
| `lib/server/resolve-model.ts`、`lib/ai/*`                     | 模型路由、用户请求头、Provider 配置和 SSRF 防线会影响成本与安全。      |

## 不应修改的稳定模块

本轮不应修改以下稳定模块，后续如需变化必须独立设计、迁移和测试：

- 已发布的 1 到 11 号迁移和现有数据库字段。
- `KnowledgePoint` schema、发布 API 和归档语义。
- 进度 API、学习事件集合和教师指标口径。
- Pyodide 判题协议、AC/WA/RE/TLE 语义和 Worker 限制。
- 认证 Cookie、角色权限、Provider 配置和模型请求头。
- 生成任务状态、知识点种子和真实 `data/` 内容。

## 当前过度表述

以下表述与代码现状不完全一致，建议在参赛材料中改为更保守口径：

- `app/layout.tsx` 的描述包含“every learning path is driven by real performance”。当前没有掌握度和学习路径推荐，只有进度记录与教师聚合。
- `README-zh.md` 首段“每一次报错都被诊断到具体知识点”。当前 `knowledgePoint` 是自由文本短语，不是系统真实知识点 ID。
- `COMPETITION_ALIGNMENT.md` 与 `COMPETITION_PITCH.md` 中仍有旧测试数字（如 566 单测、5 个 E2E）和早期快照提交。当前基线是 661 项单测、7 个 E2E 被发现但浏览器依赖缺失。

## 后续阶段依赖

- 明确知识点分类和权威来源元数据后，才能做真实 RAG 与引用。
- 错因必须先映射到真实知识点 ID，才能进入掌握度模型和推荐。
- 掌握度模型稳定后，学生报告和教师教学建议才有可信数据来源。
- 真实用户试用需要独立的招募、授权、匿名化和反馈收集流程，不能用本地开发数据替代。
- 参赛材料应绑定具体 commit、测试输出、截图和演示脚本，避免沿用过期数字。
