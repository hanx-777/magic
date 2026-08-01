# MAGIC 项目说明

这份文档回答一个问题：**这个仓库到底是什么，为什么长成现在这个样子**。适合刚接触这个项目、或者隔了一段时间回来想快速找回全局认知的人读。想知道"具体某个改动怎么落地的""哪些是复用哪些是新写的"，看 [DELIVERY.md](./DELIVERY.md)；想知道"怎么跑起来"，看 [README-zh.md](./README-zh.md)。这份文档介于两者之间，讲**产品是什么、为什么这么设计、各部分怎么串起来**。

## 一句话介绍

MAGIC 是一个面向《数据结构与算法》课程的教学平台，由两部分组成：**学生端**——一个把"看讲解、做概念检查、写代码练习"合并在同一页面里的知识点学习页；**教师端**——一个教师输入知识点、AI 生成讲解演示草稿、预览后一键发布的备课助手。发布出来的内容，就是学生端看到的内容——两端共享同一份数据，不是两个各自为政的系统。

## 这是什么产品

### 学生端（`/learn`）

`/learn` 列出所有已发布的知识点，`/learn/[kpId]` 是每个知识点的详情页。这个详情页不是一篇长文章往下滚动看完，而是一个**全屏模块切换器**：讲解、概念检查、编程练习是三个各自占满屏幕的"模块"，通过顶部的上一模块/下一模块按钮切换，也可以点开"展开"直接跳到任意一个模块。

- **讲解模块**：真正的 PPT 演示——可以翻页/播放的幻灯片，配合高亮、激光笔、白板书写等"课堂动作"，由单一讲解者的字幕文字讲解（没有语音）。部分知识点这一页里还会插入一个 **Ultra Interaction 互动组件**：一个可以真实操作的小程序（比如一个二分查找模拟器，拖动滑块、点按钮观察过程），跑在浏览器沙箱里。没有讲解演示数据的旧知识点会自动降级成纯文字讲解，不会白屏。
- **概念检查模块**：几道单选/多选题，提交后立即判分（没有概念检查题的知识点这一模块不存在，不会展示空白页）。
- **编程练习模块**：一段 Python 代码编辑器 + Run 按钮。学生提交的代码在浏览器里通过 WebAssembly 版 Python（Pyodide）**真实执行**，不是模拟判断——同一份代码、同一组测试用例，反复提交结果逐字节一致。判题失败时还有一次 LLM 调用给出"大概错在哪"的诊断提示（只解释，不改判）。

切换模块不会丢失状态：翻到第 3 页的讲解、敲了一半的代码，切到别的模块再切回来都还在原地。

### 教师端（`/teach`）

教师输入一个知识点名称，点"生成讲解结构"，AI（一个"教学助理"角色，不是一群角色开会）依次生成：

1. 讲解文字稿、常见误区、教学建议、概念检查题、编程练习（含参考解法和测试用例）——一次 LLM 调用。
2. **学生端讲解演示**——一套独立的 PPT 幻灯片 + 课堂动作脚本，最多包含一页 Ultra Interaction 互动组件。
3. **教师端讲解演示**——另一套完全独立的幻灯片，内容是"这堂课该怎么讲、学生容易在哪卡住"，直接把常见误区做成幻灯片摆出来，这部分学生端永远看不到。

生成完之后进入预览：可以在"学生演示 / 教师演示"两个标签之间切换，看到的分别是这两套独立生成的内容（不是同一份数据打个可见性标记）。确认无误后点"确认发布"，内容被写入磁盘，学生端 `/learn/[kpId]` 立刻能看到。

## 项目的来龙去脉（为什么长这样）

这个仓库不是从零写的，理解它的设计经历过三轮迭代，会更容易看懂现在的取舍。

### 第一轮：从 OpenMAIC 做减法

代码 fork 自 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC)（MIT 协议，版权归 THU-MAIC，LICENSE 原样保留）。OpenMAIC 本身是一个更大、更通用的"AI 直播课堂"产品——多智能体轮流发言、语音合成/识别、PPT 生成、PBL 项目式学习、视频导出、图像生成、文档解析等等。第一轮改造把这些和"知识点学习+备课"这个目标无关的部分整体删掉，只留下并复用了两块已经验证过的硬核技术：浏览器端真实执行代码（Pyodide/WASM）、多 LLM Provider 抽象。新写了知识点数据模型、判题引擎、诊断层、学生页面、教师端发布闭环。

### 第二轮：把讲解演示/课堂动作/互动组件恢复回来

第一轮做减法做过头了——把"多智能体/语音"这些真正要去掉的东西，和"幻灯片演示引擎、课堂动作（高亮/揭示/画板）、Ultra Interaction 互动组件"这些其实很有价值的交互层一起当作陪葬品删掉了，导致学生端讲解变成了纯文字滚动块。第二轮把这三块**按 OpenMAIC 原样恢复**：复用 `@openmaic/renderer` 的真实 PPT 画布、恢复全部四种 Ultra Interaction 组件类型，同时继续保持"没有语音""单一讲解者角色"这两条减法不变，并给学生端、教师端各自设计了独立的讲解演示（不是共享一份数据）。这一轮还接上了真实的多阶段 LLM 生成管线，让教师端真的能"生成"这些讲解演示，而不只是能"播放"手写的样例。

### 第三轮：页面交互与视觉打磨

前两轮做完之后，学生端整体还是"竖直滚动"的老布局——外层容器没跟着讲解演示的翻页交互一起变。第三轮把整个学生详情页改成全屏模块切换器（这份文档"学生端"一节描述的样子），并且重做了首页——原来的首页从项目一开始就是占位实现，这次参照 Claude.ai 首页的设计语言（大号友好标题 + 醒目的主操作区）补齐了视觉设计。

## 核心概念与数据模型

### `KnowledgePoint`（`lib/kp/types.ts`）

一个知识点是一份 JSON 文件（`content/knowledge-points/<id>.json`），同时是教师端的发布物和学生端的数据源：

```ts
interface KnowledgePoint {
  id: string; title: string; module: string; difficulty: 1|2|3|4|5;
  status: 'draft' | 'published';
  studentLecture: LectureDeck;   // 学生端讲解演示（独立）
  teacherLecture: LectureDeck;   // 教师端讲解演示（独立）
  explanation: ExplanationBlock[]; // 讲解文字稿；讲解演示为空时的兜底渲染
  visual?: DiagramConfig;        // 可选的流程图，并入讲解模块显示
  conceptCheck: ConceptCheckQuestion[];
  exercise: CodeConfig;          // 编程练习：起始代码/测试用例/参考解法
  teacherNotes: TeacherNotes;    // 常见误区+教学建议，只在教师端展示
}
```

### 讲解演示：`LectureDeck` / `Scene` / `Action`

一套讲解演示（`LectureDeck`）是一串 `Scene`（幻灯片场景），复用 `@openmaic/dsl` 定义的 `Scene`/`Action` 类型。每个场景要么是 `type: 'slide'`（一张真正的 PPT 画布，`content.canvas` 是一组定位好的文字/形状元素），要么是 `type: 'interactive'`（一个 Ultra Interaction 组件，`content.html` 是 LLM 生成的一整份自包含网页）。每个场景自带一串 `actions`——`speech`（字幕文字）、`spotlight`/`laser`（高亮/激光笔）、`wb_*`（打开白板、画字/画图形）、`widget_*`（给互动组件发消息）。播放器（`components/lecture/LecturePlayer.tsx`）就是把这串动作按顺序执行、支持上一步/播放/下一步的一个状态机。

### Ultra Interaction 互动组件

四种类型：`simulation`（可调参数的模拟）、`game`（小游戏）、`visualization3d`（三维可视化）、`procedural-skill`（分步骤操作练习）。每种类型对应一套专门的 LLM 提示词，生成一整份自包含 HTML 页面，跑在**沙箱 iframe** 里（`sandbox="allow-scripts allow-forms allow-popups"`，故意不给 `allow-same-origin`，防止生成的代码碰到应用自己的登录状态/数据）。这是这套系统里唯一"非确定性"的部分——同一个 prompt 每次生成的页面可能不同，这是团队已经知情并接受的权衡，和编程练习判题的"确定性优先"哲学正好相反。

## 技术架构

- **前端**：Next.js 16（App Router）+ React 19 + TypeScript + Tailwind CSS v4，shadcn 风格组件库，暖色调（米白+赤陶）视觉主题，参照 Claude.ai 的克制留白/单一强调色风格。
- **判题引擎**（`lib/code-judge/*` + `public/pyodide-worker.js`）：LLM 只负责出"题目数据"（起始代码/测试用例/参考解法），执行和判定完全是写死的确定性代码。执行环境是一个 Web Worker（不是 iframe）——超时/死循环时 `worker.terminate()` 是浏览器里唯一能可靠掐断执行又不用重新下载整个 WASM 运行时的办法。
- **讲解演示生成管线**（`lib/lecture/generation/*`）：LLM 不直接生成完整的 `Scene`/`PPTElement`（字段太多、大部分是常量），而是生成一个简化过的中间结构，由确定性代码展开成真正的类型——和判题引擎"模型出数据、代码管执行"是同一个思路。学生演示、教师演示两次生成并行发起；遇到互动组件场景会再触发一次对应类型的生成调用。任何一步失败都会降级为空讲解演示（页面自动回退到纯文字），不会拖累整个知识点生成失败。
- **LLM Provider 抽象**（`lib/ai/*`、`lib/server/*`）：支持多个 OpenAI 兼容服务商（DeepSeek/OpenAI/Anthropic/Google/Qwen/GLM/Kimi/Ollama 等），按调用场景路由模型，统一处理思维链预算、重试、用量记录。
- **存储**：没有数据库。知识点是 `content/knowledge-points/*.json`，发布即写文件，天然可以 `git diff` 审阅。

## 目录结构导览

```
app/learn/              学生端路由（列表 + 全屏模块切换详情页）
app/teach/               教师端路由（生成 → 预览 → 发布）
app/api/kp/               知识点生成/发布 API
app/api/code-diagnose/     判题失败诊断 API
app/dev/                  开发期回归验证用的隐藏路由（不接产品导航）

components/knowledge/     学生页面渲染（讲解兜底文字、图示、概念检查、模块切换器）
components/lecture/       讲解演示播放器（PPT 画布 + 课堂动作 + 互动组件宿主）
components/teach/          教师端预览（学生/教师演示切换）
components/code-judge/     判题 UI（代码编辑器 + 运行结果）

lib/kp/                   知识点数据模型（类型 + zod 校验 + 文件系统存储）
lib/lecture/               讲解演示引擎（动作执行器、播放状态机、生成管线）
lib/code-judge/            判题引擎（协议、输出归一化、运行时、诊断）
lib/ai/、lib/server/       多 LLM Provider 抽象
lib/prompts/                所有 LLM 提示词模板

packages/@openmaic/dsl/       幻灯片/动作/知识点类型契约（复用自 OpenMAIC）
packages/@openmaic/renderer/  真 PPT 画布渲染（复用自 OpenMAIC，只用只读部分）

content/knowledge-points/  已发布的知识点内容（一个文件一个知识点）
public/pyodide-worker.js   判题执行环境（Web Worker）
```

## 如何运行

```bash
corepack enable pnpm
pnpm install              # 会顺带构建 workspace 包（@openmaic/dsl 等）
cp .env.example .env.local
# 编辑 .env.local，填入至少一个 LLM Provider 的 key，例如：
#   DEEPSEEK_API_KEY=sk-...
#   DEFAULT_MODEL=deepseek:deepseek-v4-pro
pnpm dev
```

打开 `http://localhost:3000`。`pnpm test` 跑单元测试，`pnpm test:e2e` 跑端到端测试（需要 `pnpm exec playwright install chromium`），`pnpm build` 出生产构建。

## 想深入了解更多，看这些文档

- [README-zh.md](./README-zh.md) / [README.md](./README.md) — 更简短的项目介绍和快速开始。
- [DELIVERY.md](./DELIVERY.md) — 逐项交付说明：哪些代码是直接复用 OpenMAIC 的、哪些是提炼重建的、哪些是全新写的，真实 LLM 验证过程中发现并修复的具体 bug，以及如实列出的已知缺口（判题只支持 Python、教师端没有逐字段编辑器、Ultra Interaction 的非确定性权衡等）。
- `lib/prompts/README.md` — 提示词模板系统（snippet 组合、条件块、变量插值）的写法说明。
