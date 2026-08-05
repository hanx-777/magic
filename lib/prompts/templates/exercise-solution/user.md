## 题目

{{question}}

{{#if myAttempt}}
## 学生自己的思路 / 已经写的内容

{{myAttempt}}
{{/if}}

{{#if currentCode}}
## 学生当前保存的代码

```python
{{currentCode}}
```
{{/if}}

{{#if followUp}}
## 学生的追问

{{followUp}}

请针对这个追问回答。`solution` 字段写针对追问的解释即可，不必重复整道题的完整解答。
{{/if}}

## EvidenceBundle（只能引用这里列出的标签；没有 [S#] 时不要编造课程来源）

{{evidenceBundle}}

按 system 里定义的 JSON 结构输出。
