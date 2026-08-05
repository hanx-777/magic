# 数据结构与算法结构化知识模型

本文档说明 MAGIC 第一阶段新增的结构化知识体系。它只建立稳定 ID、依赖图、题目标签和错误类型，不包含 RAG、掌握度计算、推荐界面、多 Agent 或服务端 OJ。

## 设计目标

- 用稳定 slug 标识课程模块、知识概念、题目标签和错误类型。
- 让旧 `KnowledgePoint` JSON 继续可读，同时为新内容提供可移植的 `conceptIds` 和 `assessmentTags`。
- 让发布、版本记录和结构化映射在同一个 SQLite 事务中完成，避免文档和关系表不一致。
- 为后续错因归因、知识追踪、学习报告和推荐提供统一基础。

## 核心实体

### CourseModule

课程模块用于组织知识概念，当前覆盖 10 个基础模块：

- 编程基础
- 复杂度分析
- 线性表
- 栈与队列
- 查找
- 排序
- 树
- 图
- 递归与分治
- 动态规划

字段：`id`、`title`、`description`、`aliases`、`sortOrder`、`status`。

### KnowledgeConcept

知识概念是后续所有归因和追踪的最小稳定单元。

字段：`id`、`title`、`description`、`moduleId`、`difficulty`、`prerequisites`、`learningObjectives`、`aliases`、`status`、`version`、`createdAt`、`updatedAt`。

规则：

- `id` 使用 kebab-case，发布后不应随意变化。
- `difficulty` 固定为 `1..5`。
- `status` 固定为 `draft | published | archived`。
- `prerequisites` 必须引用真实存在的概念，禁止自身依赖和间接循环。

### AssessmentTag

概念题和编程题都可以关联多个知识概念。

字段：`conceptId`、`weight`、`evidenceType`、`expectedDifficulty`。

规则：

- `conceptId` 必须引用已发布概念。
- `weight` 必须大于 0。
- 同一道题的标签权重合计必须为 1，允许 `1e-6` 浮点误差。
- `evidenceType` 固定为 `recall | comprehension | application | analysis | debugging`。
- `expectedDifficulty` 固定为 `1..5`。

### ErrorTaxonomy

错误类型用于把运行结果、错因讲解和教师洞察逐步接入结构化知识概念。

字段：`id`、`title`、`description`、`status`、`version`、`createdAt`、`updatedAt`。

每个错误类型至少映射一个 `KnowledgeConcept`。首批包含 `syntax-error`、`runtime-error`、`wrong-output`、`boundary-condition`、`loop-termination`、`incorrect-update`、`data-structure-misuse`、`complexity-issue`、`missing-base-case`、`traversal-order`、`empty-input`、`duplicate-element` 和 `off-by-one`。

## KnowledgePoint 兼容字段

`KnowledgePoint.schemaVersion` 保持 `1`，新增字段都是可选字段：

```ts
conceptIds?: string[];
conceptCheck[].assessmentTags?: AssessmentTag[];
exercise.assessmentTags?: AssessmentTag[];
```

旧 JSON 缺少这些字段时仍可读取。新内容首次发布时必须补齐；旧内容编辑时可以逐步补齐，但一旦达到完整映射，后续不能退回未映射。

## 数据库表

Migration 12 新增：

- `course_modules`
- `knowledge_concepts`
- `concept_prerequisites`
- `knowledge_point_concepts`
- `assessment_concept_tags`
- `error_taxonomy`
- `error_concept_mappings`

所有关系表都使用外键和复合唯一键。物理删除采用 `ON DELETE RESTRICT`；知识点归档是软删除，映射关系会保留。

## 内部接口

本阶段只提供内部 TypeScript 接口，不新增学生端公开 HTTP API：

- `listCourseModules()`
- `listPublishedKnowledgeConcepts()`
- `getKnowledgeConcept(id)`
- `getConceptPrerequisites(id)`
- `listErrorTaxonomy()`
- `getConceptsForError(errorId)`
- `getKnowledgePointConceptMappings(kpId)`
- `suggestKnowledgePointMappings(kp)`
