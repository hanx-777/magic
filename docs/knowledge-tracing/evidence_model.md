# 可解释知识追踪证据模型

## 定位

MAGIC 的知识追踪 V1 使用服务端校验后的 `LearningEvidenceEvent` 作为唯一输入。它不是训练出的 DKT、SAKT 或其他神经知识追踪模型，也不接受客户端直接提交的 `mastery`、`confidence` 或 `conceptId` 作为事实。

事件只在能唯一关联到已发布 `KnowledgeConcept` 时参与掌握度计算。无法映射或存在多个候选的旧记录写入 `knowledge_tracking_unmapped_records`，保留审计线索但不猜测概念。

## 事件结构

事件至少包含：

| 字段                      | 约束                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `studentId` / `conceptId` | 服务端确认学生和已发布概念存在                                                           |
| `sourceType`              | `knowledge_point`、`concept_answer`、`code_submission`、`explain_event`、`system_review` |
| `sourceId`                | 指向原始业务记录，不保存重复代码正文或答案正文                                           |
| `eventType`               | 讲解开始/完成、概念作答、代码提交/通过/失败、提示、答案、错因、回顾                      |
| `correctness`             | 可空；概念题由服务端按当前题目重新判定                                                   |
| `score`                   | 可空，范围 `0..1`                                                                        |
| `difficulty`              | 可空，范围 `1..5`                                                                        |
| `independenceLevel`       | `independent`、`hint_1`、`hint_2`、`hint_3_plus`、`solution_exposed`、`unknown`          |
| `occurredAt`              | 实时写入不得超过服务端时间 5 分钟；历史回填走受控入口                                    |
| `metadata`                | 服务端验证的 JSON，限制大小                                                              |
| `idempotencyKey`          | 同一学生范围内唯一，客户端重试不会重复投影                                               |

## 证据来源

- 概念检查：服务器读取当前已发布题目和 `assessmentTags`，忽略客户端传来的正确性，按标签权重拆分为多个概念证据。
- 编程练习：记录中性 `code_submission`，再记录 `code_test_passed` 或 `code_test_failed`。浏览器 Pyodide 的结果标为 `client_local`，固定低可靠度，不能作为正式 OJ 成绩。
- 讲解工作台：打开和完成讲解、检查点、提示、代码运行、回顾、完整解答查看均通过统一事件入口；只有唯一概念映射才进入追踪。
- 错因：仅对明确的 WA、Python 语法错误或运行错误生成稳定错误 ID。无法唯一判断的 TLE 等情况进入 unmapped。
- 历史回填：使用 `legacy-backfill-v1` 的确定性幂等键；旧的 `lecture_finished` 只转为 `lecture_started`，不虚构完成事件。

## 可信边界

证据层证明的是“系统收到并通过规则校验的学习行为记录”，不是学生能力的绝对测量。客户端可以伪造本地运行结果，因此本地 AC 只能作为教学辅助证据；掌握度不是正式成绩、防作弊结论或教师评价的替代品。

所有实时写入都在服务端根据学生会话、题目标签和数据库事实生成概念关联。学生没有证据写入、掌握度修改或为他人重算的接口。教师可以查询和重算，但不能改变原始事件。
