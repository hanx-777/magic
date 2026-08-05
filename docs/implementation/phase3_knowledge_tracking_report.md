# Phase 3：可解释知识追踪引擎 V1 实施报告

## 范围

本阶段在 Phase 1 的结构化 `KnowledgeConcept` 和 Phase 2 的学习记录基础上追加 Migration 14，建立统一学习证据、稀疏掌握状态、变化日志和旧数据回填。不新增掌握度页面，不实现 DKT/SAKT、推荐、多 Agent 或服务端 OJ。

## 交付内容

- 新增 `learning_evidence_events`：规范化事件、来源、分数、独立性和幂等键。
- 新增 `concept_mastery_states`：每个学生-概念的 mastery、confidence、状态、版本。
- 新增 `mastery_change_logs`：逐事件保存前后值和原因。
- 新增 `knowledge_tracking_backfill_runs`：记录 `legacy-backfill-v1` 批次。
- 新增 `knowledge_tracking_unmapped_records`：保存无法唯一映射的旧记录和原因。
- 新增 `lib/knowledge-tracing/algorithm.ts`、`store.ts`、`progress-events.ts`、`backfill.ts`。
- 进度 API 继续兼容原请求格式，概念题由服务端复判；代码、讲解播放器、提示和习题讲解事件接入证据层。
- 新增 `/api/mastery`、`/api/mastery/[conceptId]`、`/api/mastery/class` 和 `/api/mastery/recompute`；新增 `mastery:backfill`、`mastery:rebuild` 运维命令。

## 数据与兼容性

数据库版本为 `14`。Migration 14 只追加新表，不改写 1--13 号迁移，也不删除旧字段。旧知识点、学生进度、概念作答、代码提交、讲题和知识库记录继续由原接口读取。无唯一概念映射的记录不参与掌握度，但不会从旧表删除。

实时证据必须由服务端补齐 `conceptId`，学生不能提交 mastery、confidence 或为他人指定学生 ID。状态是稀疏存储；没有证据的已发布概念在读取时返回 `unstarted`。

## 当前真实数据边界

本阶段没有导入或虚构教材、用户试用或教学效果数据。仓库中的本地 SQLite 仅作为应用数据和迁移对象，不在报告中披露学生身份、题目正文或个人学习结果。可参与追踪的概念范围取决于已发布 KnowledgePoint 的 `knowledge_point_concepts`、概念题标签和编程题标签完整度。

## 验证记录

验收命令：

```text
git diff --check
pnpm exec tsc --noEmit
pnpm lint
ALLOW_LOCAL_NETWORKS=true pnpm test
pnpm build
pnpm test:e2e
```

本文件的测试数字应以本次工作区最后一次命令输出为准。Playwright 若因本机缺少匹配的 Chromium 无法启动，属于环境阻断，不能修改测试来掩盖；应单独记录原始错误。

截至 2026-08-04，单元测试基线为 **90 个文件、700 项测试全部通过**；`pnpm exec tsc --noEmit`、`pnpm lint`、`pnpm build` 和 `git diff --check` 均通过。生产构建保留仓库已有的 Next.js `middleware` 约定弃用警告。

使用固定临时 E2E 数据库和本机已有同架构 Chromium headless shell 后，Playwright **7/7 通过**。直接运行时如果本机没有 Playwright 要求的浏览器缓存，会得到原始的 `Executable doesn't exist` 环境错误；这不是产品断言失败。

`pnpm check` 仍失败，Prettier 报告仓库共有 **366 个**格式化债务文件。本阶段新增和直接修改的追踪文件已单独通过 Prettier 检查，未对这 366 个历史文件做全仓库重排。

覆盖重点包括：幂等事件、乱序重放、有限负证据、跨日复习、提示/答案独立性、旧数据回填、API 角色边界、迁移重复执行和数值范围约束。

## 后续可复用接口

后续掌握度页面、学生报告和教师建议可直接读取 `listStudentMastery`、`getConceptMasteryState`、`listMasteryChangeLogs` 和班级聚合接口。新算法必须注册新的 `algorithmVersion`，并保留旧日志；不应在组件中复制规则，也不应让客户端写入状态。
