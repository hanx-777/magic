# 知识体系种子说明

首批种子是人工审阅的结构化词表，不自动生成大量教学正文。代码来源为 `lib/knowledge/seed.ts`。

## 种子规模

- 课程模块：10 个
- 知识概念：32 个
- 前置依赖边：42 条
- 错误类型：13 个
- 错误到知识概念映射：13 条

## 重点模块

### 栈与队列

主概念：

- `stack-lifo`
- `stack-operations`
- `queue-fifo`
- `queue-operations`
- `circular-queue`
- `two-stack-queue`

典型前置：数组、栈操作、队列操作、摊还分析。

标签示例：

- 概念检查：`queue-fifo`、`stack-lifo`
- 编程练习：`two-stack-queue`

常见错误：数据结构误用、空输入处理错误、状态更新错误。

### 二分查找

主概念：

- `sorted-sequence`
- `binary-search-invariant`
- `binary-search-boundaries`
- `binary-search-complexity`
- `binary-search-variants`

典型前置：数组、循环、渐进复杂度。

标签示例：

- 概念检查：`binary-search-invariant`
- 编程练习：`binary-search-boundaries`

常见错误：边界条件错误、差一错误、重复元素处理错误。

### 二叉树遍历

主概念：

- `binary-tree-structure`
- `tree-recursion`
- `preorder-traversal`
- `inorder-traversal`
- `postorder-traversal`
- `level-order-traversal`

典型前置：引用与节点、递归终止条件、队列操作。

标签示例：

- 概念检查：`tree-recursion`
- 编程练习：`inorder-traversal`

常见错误：缺少递归出口、遍历顺序错误、空输入处理错误。

### BFS/DFS

主概念：

- `graph-representation`
- `visited-set`
- `breadth-first-search`
- `depth-first-search`
- `traversal-connectivity`
- `shortest-path-unweighted`

典型前置：图表示、访问标记、栈操作、队列操作、递归出口。

标签示例：

- 概念检查：`visited-set`
- 编程练习：`breadth-first-search`

常见错误：重复访问、遍历顺序错误、复杂度问题。

## 导入策略

`pnpm taxonomy:seed` 和数据库初始化都会运行同一个幂等 importer：

- 使用事务写入。
- 重复执行只补缺失项，不覆盖已有行。
- 写入前验证概念 ID 唯一、模块存在、前置概念存在且无环。
- 不伪造没有真实 `KnowledgePoint` 的二叉树或图教学正文。
