# Phase 1 知识模型实施报告

日期：2026-08-04
分支：`feat/competition-upgrade`
基准提交：`65a644f codeReview`

## 完成内容

- 数据库升级到 `user_version = 12`。
- 新增规范化知识图谱表、题目标签表和错误类型映射表。
- 新增 `lib/knowledge/` 领域模块，提供 seed、验证、清洗、只读查询和 KnowledgePoint 映射同步。
- `KnowledgePoint.schemaVersion` 保持 `1`，新增可选 `conceptIds` 与 `assessmentTags`。
- `/api/kp/publish` 保持兼容响应语义，taxonomy 校验失败返回 400。
- `kp-author` prompt 接收已发布概念目录，生成任务保存前会移除未知 concept id 并重新配平权重。
- 教师备课预览新增“知识体系”面板，可搜索概念、编辑主知识点、题目标签、权重、证据类型和预期难度。

## 新增表

- `course_modules`
- `knowledge_concepts`
- `concept_prerequisites`
- `knowledge_point_concepts`
- `assessment_concept_tags`
- `error_taxonomy`
- `error_concept_mappings`

## 种子数据

- 课程模块：10
- 知识概念：32
- 前置依赖边：42
- 错误类型：13
- 错误映射：13

## 兼容策略

- 旧 `KnowledgePoint` JSON 缺少新字段时仍通过 schema 解析。
- 内容目录 seed 使用 legacy 兼容路径，不因缺少 taxonomy 字段而失败。
- 新内容首次发布必须完整映射。
- 旧内容可逐步补齐；已完整映射后不能退回未映射。
- 未知或 archived concept id 不允许写入新映射。
- 归档 KnowledgePoint 不删除映射，恢复后关系仍保留。

## 旧内容映射结果

当前 `content/knowledge-points/` 中有 3 份旧内容：

| 文件                             | 建议状态 | 建议 conceptId            | 持久化状态   |
| -------------------------------- | -------- | ------------------------- | ------------ |
| `two-stack-queue.json`           | mapped   | `two-stack-queue`         | 未持久化标签 |
| `binary-search.json`             | mapped   | `binary-search-invariant` | 未持久化标签 |
| `binary-search-widget-demo.json` | unmapped | 无                        | 未持久化标签 |

三份内容都仍可读取。建议后续由教师在编辑页人工确认并发布结构化标签。

## 风险边界

- 浏览器 Pyodide 仍只是本地学习验证，不是可信防作弊 OJ。
- 本阶段不修改学生进度、Pyodide worker 协议、学习事件集合、认证、Provider 配置或生成任务状态机。
- 不引入 RAG、向量库、账号系统、Redis、消息队列、多 Agent 或微服务。
- 结构化错因目前只建立 taxonomy 和映射基础，现有 `lib/code-judge/diagnose.ts` 的自由文本知识点归因未在本阶段强行落库。

## 测试结果

- `git diff --check`：通过。
- 本轮新增/修改文件的 `prettier --check`：通过。
- `pnpm exec tsc --noEmit`：通过。
- `pnpm lint`：通过。
- `ALLOW_LOCAL_NETWORKS=true pnpm test`：82 个文件、677 项测试通过。
- `pnpm build`：通过；仍有 Next.js 16 的 `middleware` 文件约定弃用警告。
- `pnpm test:e2e`：未能进入产品断言，原因是 Playwright 需要的 `chromium_headless_shell-1208` 不存在。已尝试 `pnpm exec playwright install chromium`，下载到 100% 后安装进程长时间无输出并被中断；缓存中仍只有 `chromium_headless_shell-1223` 和 `chromium_headless_shell-1228`。
- `pnpm check`：失败于仓库既有格式化债务，当前报告为 382 个文件；本轮改动文件已单独通过 Prettier check。

## 下一阶段接口

后续知识追踪、推荐和报告可以复用：

- `listCourseModules()`
- `listPublishedKnowledgeConcepts()`
- `getKnowledgeConcept(id)`
- `getConceptPrerequisites(id)`
- `listErrorTaxonomy()`
- `getConceptsForError(errorId)`
- `getKnowledgePointConceptMappings(kpId)`
- `suggestKnowledgePointMappings(kp)`
