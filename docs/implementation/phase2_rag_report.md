# Phase 2 课程知识库、RAG 与可追溯引用实施报告

日期：2026-08-04
分支：`feat/competition-upgrade`
基准提交：`65a644f codeReview`

## 本阶段范围

已实施：

- 追加 Migration 13。
- 新增 `lib/knowledge-base/` 领域模块。
- 新增教师来源管理页面 `/teach/sources`。
- 新增来源导入与状态流转 API。
- 新增 SQLite FTS5 检索和 `EvidenceBundle`。
- 接入教师知识点生成、学生习题讲解、交互式讲题分析和代码错因解释的证据上下文。
- 新增引用与证据展示组件。

未实施：

- PDF/OCR。
- 互联网自动抓取。
- embedding、向量数据库。
- 多 Agent。
- 服务端防作弊 OJ。
- 学生端任意来源搜索接口。

## 新增表

- `source_records`
- `source_revisions`
- `knowledge_chunks`
- `knowledge_chunk_concepts`
- `knowledge_chunk_fts`
- `evidence_bundles`
- `evidence_source_items`
- `evidence_execution_items`

兼容新增列：

- `generation_tasks.evidence_bundle_id`
- `knowledge_points.attribution`
- `knowledge_points.evidence_bundle_id`
- `knowledge_points.generation_task_id`
- `explain_turns.evidence_bundle_id`
- `explain_artifacts.evidence_bundle_id`

数据库版本升级到 `PRAGMA user_version = 13`。

## 已导入来源

自动 seed 只导入 1 条 `demo` 草稿：

- 标题：`非权威导入演示`
- 状态：`draft`
- 类型：`demo`
- 是否可审核：否
- 是否可发布：否
- 是否进入 FTS：否

真实已发布、可检索课程来源数量：0。

## 已审核来源

当前仓库不附带真实教材、教师讲义或课程标准正文，因此已审核来源数量为 0。系统只建设导入、审核、发布和检索框架，不虚构权威内容。

## 可检索知识点

检索依赖 Phase 1 taxonomy。当前有 32 个已发布 `KnowledgeConcept` 可作为来源关联标签。由于没有真实发布来源，初始可检索 chunk 数为 0。

## 引用验证规则

模型输出允许 `[S#]` 和 `[E#]`：

- `[S#]` 必须对应当前 `EvidenceBundle.sources`。
- `[E#]` 必须对应当前 `EvidenceBundle.executions`。
- 编号越界、标签不存在或跨 bundle 引用会被拒绝。
- `sourceCitations` 等课程来源字段不得包含 `[E#]`。
- 检索为空时，服务端固定降级提示：`当前知识库证据不足，以下内容仅作为模型解释，建议由教师核对。`

限制：引用校验不进行语义蕴含证明，只保证标签真实、范围正确、来源可追溯。

## 业务接入

- 教师生成知识点：`lib/generation/run-task.ts` 在 `kp-author` 前创建 `kp_generation` 证据包，并写入 `generation_tasks.evidence_bundle_id`。
- 学生旧版讲题：`app/api/learn/ask/route.ts` 的初始讲解创建 `exercise_explain` 证据包，保存到 `explain_turns.evidence_bundle_id`。
- 完整解答与追问：每一轮创建独立 `exercise_solution` 或 `exercise_followup` 证据包。
- 交互式讲题分析：`lib/explain/studio-analysis.ts` 将证据包传给 `exercise-studio` 编排模型。
- 代码错因解释：`app/api/code-diagnose/route.ts` 同时传入课程来源 `[S#]` 和本地执行证据 `[E#]`。

## 兼容策略

- 旧 `KnowledgePoint.schemaVersion` 继续为 1。
- 旧讲题、旧生成任务和旧知识点没有证据 ID 时继续读取。
- 新 API 字段均为可选追加。
- 来源更新使用新 revision；旧 chunk 保留用于历史证据复验。
- 来源归档为软归档，不删除历史证据。

## 尚缺少的真实教材数据

需要团队或教师后续补充并审核：

- 教材节选的真实元数据和授权边界。
- 教师自有讲义正文。
- 课程标准或教学大纲片段。
- 开放教育资源的链接、授权和版本信息。

没有这些数据时，系统会显示证据不足，不会生成虚假引用。

## 测试结果

新增测试：

- `tests/knowledge-base/source-import-retrieve.test.ts`
- `tests/knowledge-base/evidence.test.ts`

已验证：

- Migration 13 创建核心表并保留 taxonomy。
- demo seed 幂等且不进入索引。
- Markdown 导入、审核、发布和中文检索。
- 1-2 字查询回退。
- 未知概念、坏 JSON、未知版权和 demo 发布拒绝。
- 伪造引用、越界引用、S/E 混用和无证据降级。

最终回归结果：

- `git diff --check`：通过。
- 新增/触碰 Phase 2 文件 `prettier --check`：通过。
- `pnpm exec tsc --noEmit`：通过。
- `pnpm lint`：通过。
- `ALLOW_LOCAL_NETWORKS=true pnpm test`：84 个文件、684 项测试全部通过。
- `pnpm build`：通过；仍有 Next.js `middleware` 约定弃用警告。
- `pnpm test:e2e`：未完成执行。7 项测试中 3 项在浏览器启动前失败、4 项未运行，原因是缺少 `/Users/lxw/Library/Caches/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-mac-arm64/chrome-headless-shell`。已尝试 `pnpm exec playwright install chromium` 与 `pnpm exec playwright install chromium-headless-shell`，两次下载完成后安装器长时间无输出且目标文件未落地，因此本轮按本机 Playwright 浏览器安装环境阻塞记录。
- `pnpm check`：失败于仓库既有格式化债务，当前输出为 376 个文件格式警告；本阶段新增/触碰文件已单独通过 Prettier 检查。
