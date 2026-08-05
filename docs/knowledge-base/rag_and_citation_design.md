# MAGIC RAG 与可追溯引用设计

## 总体结构

Phase 2 在 Phase 1 的结构化 `conceptId` 基础上新增课程知识库。检索结果和本地代码执行结果统一封装为不可变 `EvidenceBundle`，模型只能引用当前证据包中的 `[S#]` 和 `[E#]`。

```mermaid
flowchart LR
  A["教师导入来源"] --> B["分段与去重"]
  B --> C["关联 conceptId"]
  C --> D["审核通过"]
  D --> E["发布 FTS 索引"]
  E --> F["retrieveKnowledge"]
  F --> G["EvidenceBundle"]
  H["本地 Pyodide 运行结果"] --> G
  G --> I["模型调用"]
  I --> J["引用校验与清洗"]
  J --> K["学生/教师页面展示"]
```

## 数据库

Migration 13 新增：

- `source_records`
- `source_revisions`
- `knowledge_chunks`
- `knowledge_chunk_concepts`
- `knowledge_chunk_fts`
- `evidence_bundles`
- `evidence_source_items`
- `evidence_execution_items`

并向 `generation_tasks`、`knowledge_points`、`explain_turns` 和 `explain_artifacts` 添加可空证据或归属字段。旧内容缺失这些字段时继续可读。

## 检索策略

- SQLite FTS5 使用 `trigram` tokenizer，支持中文和英文片段检索。
- 1-2 字短查询使用受限 `instr` 回退。
- 支持 `conceptId` 和课程模块过滤。
- 支持来源类型权重。
- 默认 Top-5，最大 Top-8。
- 只检索已发布、已审核、未归档且当前 revision 的 chunk。
- 相同正文 checksum 去重，最终以 chunk ID 稳定排序。

## EvidenceBundle

`S1...Sn` 只表示课程知识来源。`E1...En` 只表示本地执行证据，固定说明为“本地执行证据（客户端报告）”，不能作为教材引用或正式防作弊判题。

证据包保存模型实际看到的 excerpt、来源 metadata、conceptIds、score 和执行 payload。来源之后修订不会改变历史证据。

## 引用校验

服务端递归扫描模型输出文本字段并验证：

- 标签格式必须是 `[S#]` 或 `[E#]`。
- 编号必须存在于当前证据包。
- Source 标签只能来自当前检索结果。
- Execution 标签不能出现在课程来源字段或 `sourceCitations` 中。

非法引用会被清洗，并显示：

> 当前知识库证据不足，以下内容仅作为模型解释，建议由教师核对。

该校验只证明引用标签真实且属于当前证据包，不证明模型结论一定被引用内容充分支持。

## 安全渲染

来源 excerpt 始终按纯文本渲染。生成 Markdown 使用现有受限渲染路径；本阶段不新增 `dangerouslySetInnerHTML`。
