## 学生带来的题目

{{question}}

{{#if myAttempt}}
## 学生自己的思路 / 已经写的内容

{{myAttempt}}

请针对他卡住的地方讲，不要从头重复他已经想明白的部分。
{{/if}}

{{#if subject}}
## 科目

{{subject}}
{{/if}}

## 班级已发布的知识点（`relatedKpIds` 只能从这里挑）

{{publishedList}}

## EvidenceBundle（只能引用这里列出的 [S#]，为空或 insufficient 时不要编造课程来源）

{{evidenceBundle}}

按 system 里定义的 JSON 结构输出第一层讲解。
