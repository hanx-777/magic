# MAGIC 项目说明

这份文档回答一个问题：**这个仓库到底是什么，为什么长成现在这个样子**。适合刚接触这个项目、或者隔了一段时间回来想快速找回全局认知的人读。想知道"怎么跑起来、核心 Agent 能力怎么对应源码"，看 [README.md](./README.md)；想深入 Agent 基础设施设计、PRD 与评测方案，看 [docs/product/agent-infrastructure-architecture.md](./docs/product/agent-infrastructure-architecture.md)、[docs/product/prd-core-workflows.md](./docs/product/prd-core-workflows.md) 与 [docs/product/evaluation-and-reliability.md](./docs/product/evaluation-and-reliability.md)；想知道"哪些是复用哪些是新写的"，看 [DELIVERY.md](./DELIVERY.md)。这份文档介于产品说明与交付清单之间，讲**产品是什么、为什么这么设计、各部分怎么串起来**。

## 一句话介绍

MAGIC 是一个面向《数据结构与算法》课程的教学平台，由两部分组成：**学生端**——一个把"看讲解、做概念检查、写代码练习"合并在同一页面里的知识点学习页；**教师端**——一个教师输入知识点、AI 生成讲解演示草稿、预览并编辑后一键发布的备课助手，外加一块看得见全班学情的面板。发布出来的内容，就是学生端看到的内容——两端共享同一份数据，不是两个各自为政的系统。

## 核心页面地图

下面这组页面是产品主流程，也是读代码时最先应该建立的路由地图。

```mermaid
flowchart LR
  Enter["/enter<br/>身份入口"] --> Learn["/learn<br/>学生知识点首页"]
  Learn --> Kp["/learn/[kpId]<br/>知识点工作台"]
  Learn --> Ask["/learn/ask<br/>学生自带题目"]
  Enter --> Teach["/teach<br/>教师备课助手"]
  Teach --> Sources["/teach/sources<br/>课程来源库"]
  Teach --> Requests["/teach/requests<br/>学生点播队列"]
  Teach --> Roster["/teach/roster<br/>花名册"]
  Teach --> Class["/teach/class<br/>班级学情"]
  Class --> Questions["/teach/class/questions<br/>学生提问洞察"]
```

![核心页面截图索引](./docs/assets/screenshots/01-learn-home.png)

学生端以 `/learn` 为起点；教师端以 `/teach` 为起点；两边都通过 `/enter` 建立角色会话。截图资产集中放在 `docs/assets/screenshots/`，只用于文档，不进入运行时 `public/` 资源。

## 这是什么产品

### 进入（`/enter`）

![身份入口与记住登录](./docs/assets/screenshots/00-enter.png)

系统使用用户名和密码注册登录，角色由数据库账号记录决定。会话使用 SQLite 数据库存储，每台设备有独立令牌，可撤销并在账号停用后立即失效；`SESSION_SECRET` 必须稳定配置。旧的教师码、班级码、ACCESS_CODE、环境变量教师账号和签名 Cookie 均不再授予权限。账号重置时保留学生历史数据，教师可通过一次性邀请码让学生按原学号重新绑定。教师角色可直接注册，因此仅适合可信内网或演示环境。

这是简单的身份隔离，不是正式身份认证或防作弊机制；缺少认证配置时服务端拒绝登录并返回 `AUTH_NOT_READY`。

**学号不是防作弊机制**：它不是秘密，同学之间可以互相冒用。它的作用是把一个班里配合使用的学生的作业区分开、归属到人，仅此而已。

### 学生端（`/learn`）

![学生端知识点首页](./docs/assets/screenshots/01-learn-home.png)

`/learn` 列出所有已发布的知识点（卡片网格，带自己的完成度角标），`/learn/[kpId]` 是每个知识点的详情页。这个详情页不是一篇长文章往下滚动看完，而是一个**全屏模块切换器**：有流程图的知识点按“流程拆解、讲解、概念检查、编程练习”拆成独立模块，没有流程图的知识点则从讲解开始。每个模块各自占满屏幕，通过顶部的上一模块/下一模块按钮切换，也可以点开“展开”直接跳到任意一个模块。

![知识点讲解与互动演示](./docs/assets/screenshots/02-knowledge-lecture.png)

- **讲解模块**：真正的 PPT 演示——可以翻页/播放的幻灯片，配合高亮、激光笔、白板书写等"课堂动作"，由单一讲解者的字幕和可选 TTS 讲解同步播放。TTS 配置独立于语言模型，保存在教师当前浏览器；没有讲解演示数据或语音资产的旧知识点会自动降级成纯文字讲解，不会白屏。
- **概念检查模块**：几道单选/多选题，提交后立即判分（没有概念检查题的知识点这一模块不存在，不会展示空白页）。
- **编程练习模块**：一段带语法高亮的 Python 代码编辑器 + Run 按钮。学生提交的代码在浏览器里通过 WebAssembly 版 Python（Pyodide）**真实执行**，不是模拟判断——同一份代码、同一组测试用例，反复提交结果逐字节一致。判题失败时还有一次 LLM 调用给出"大概错在哪"的诊断提示（只解释，不改判）。

![Python 代码运行与用例反馈](./docs/assets/screenshots/03-code-runner.png)

切换模块不会丢失状态：翻到第 3 页的讲解、敲了一半的代码，切到别的模块再切回来都还在原地。

**做过的一切都会留下来**：每一次概念检查作答、每一次代码运行都会入库，刷新、换设备、关掉浏览器都不会丢，重新进入知识点页面会回填上次的作答与代码。提交失败时先存在本地并显示「未同步」角标，网络恢复后自动重试，且重试不会产生重复记录。

### 教师端（`/teach`）

![教师端知识点生成入口](./docs/assets/screenshots/05-teach-generate.png)

教师输入一个知识点名称，点"生成讲解结构"，AI（一个"教学助理"角色，不是一群角色开会）依次生成：

1. 讲解文字稿、常见误区、教学建议、概念检查题、编程练习（含参考解法和测试用例）——一次 LLM 调用。
2. **学生端讲解演示**——一套独立的 PPT 幻灯片 + 课堂动作脚本，最多包含一页 Ultra Interaction 互动组件。
3. **教师端讲解演示**——另一套完全独立的幻灯片，内容是"这堂课该怎么讲、学生容易在哪卡住"，直接把常见误区做成幻灯片摆出来，这部分学生端永远看不到。

生成完之后进入预览：可以在"学生演示 / 教师演示"两个标签之间切换，看到的分别是这两套独立生成的内容（不是同一份数据打个可见性标记）。**每个模块都有"预览 / 编辑"两个页签**，可以直接改讲解文字、概念检查题目与正确答案、编程练习的描述/起始代码/测试用例/提示，以及教师笔记；编程练习的编辑面板是叠加式的，展开编辑不会打断已经在跑的判题。改到不符合 schema 时"确认发布"会被禁用并说明原因。确认后发布，学生端 `/learn/[kpId]` 立刻能看到。

### 学生自带题目与点播（`/learn/ask`、`/learn` 页内）

![学生自带题目讲解入口](./docs/assets/screenshots/04-exercise-ask.png)

在此之前，学生只能学老师预先发布的内容——想学的东西不在库里，系统的回答是一句「还没有发布的知识点」，没有任何出路。现在有两个入口：

- **习题讲解**：学生把自己卡住的计算机学科题目贴进来，也可以上传截图、补充已有思路和已有代码。Agent 会先识别题型、题目完整性、输入输出、约束、知识点和学生卡点，再从固定能力注册表里编排题意拆解、概念检查、公式演算、算法状态动画、Python 代码跟踪、Python 运行、分层提示、结果验证和学习回顾。初始讲解不返回完整答案；提示按层解锁，完整答案通过独立请求获取并记录。
- **知识点点播**：学生提交「我想学 X」，同一话题自动合并成一行并累计人数（一人一票是表级事实），老师在 `/teach/requests` 按人数排序处理，一键预填走现有生成流程，发布后自动关闭该条点播。

两者在**一个知识点都没有**时就能用——那正是新班级开课时的状态。

> **为什么这里允许完整答案，但不把客户端通过叫作独立解出**：自带题目首版仍使用浏览器 Pyodide 做即时运行和公开用例反馈，它适合作为学习过程里的本地验证，但不是可信服务端判题，也不用于正式评分。完整答案留在产品内、有归属、有记录，比把学生赶到老师完全看不见的聊天机器人更可观察；教师端展示的是答案前本地通过、流程完成、提示使用和错误类型，而不是“独立解出率”。

### 教师端学情（`/teach/class`、`/teach/roster`）

![教师端班级学情](./docs/assets/screenshots/06-teach-class.png)

- `/teach/roster`：粘贴「学号,姓名」导入花名册。重复导入不会产生重复学生，只更新姓名，已有记录保持不变。移除学生是**停用**而不是删除——停用后不能再登录，但已交的作业仍完整保留在学情里，且可以恢复。
- `/teach/class`：每个知识点的进入人数、看过讲解人数、概念检查均分、练习通过人数。
- `/teach/class/questions`：学生自带题目的提问流。顶部是「班级困惑热词」（点一下就能把该话题放进点播队列），并按答案前本地通过率、流程完成率、平均提示层数、完整答案查看率、常见错误类型和高频困难知识点做聚合。可按人排序。
- `/teach/class/[kpId]`：**按题的正确率与每个选项的选择分布**（直接指向下一节课要重讲什么，这个数字从总分里是恢复不出来的）、**含未开始学生在内**的全员名单（没开始的那几行恰恰是老师最需要看到的）、按时间倒序的代码提交流（可展开看代码，保留每一次而不只是最后一次——学生怎么从 WA 改到 AC 才是有教学价值的部分）。右上角可导出 CSV。

![学生自带题目的教师洞察](./docs/assets/screenshots/07-teach-questions.png)

## 项目的来龙去脉（为什么长这样）

这个仓库不是从零写的，理解它的设计经历过几轮迭代，会更容易看懂现在的取舍。

### 第一轮：做减法

早期版本是一个更大、更通用的"AI 直播课堂"产品——多智能体轮流发言、语音合成/识别、PPT 生成、PBL 项目式学习、视频导出、图像生成、文档解析等等。第一轮改造把这些和"知识点学习+备课"这个目标无关的部分整体删掉，只留下并复用了两块已经验证过的硬核技术：浏览器端真实执行代码（Pyodide/WASM）、多 LLM Provider 抽象。

### 第二轮：把讲解演示/课堂动作/互动组件恢复回来

第一轮做减法时曾移除语音和演示交互；当前版本恢复了幻灯片演示、课堂动作、Ultra Interaction 互动组件，并接入 TTS。语音只服务讲解模块，配置保存在浏览器，发布时临时提交给服务端生成音频；发布失败时保留字幕降级，不影响学生学习。多角色仍收敛为单一讲解者，并给学生端、教师端各自设计了独立的讲解演示。这一轮还接上了真实的多阶段 LLM 生成管线。

### 第三轮：页面交互与视觉打磨

学生详情页从"竖直滚动"改成全屏模块切换器，首页从占位实现改成正式设计。

### 第四轮：教师端可编辑 + 前端现代化

在此之前，AI 生成的内容一个字都改不了，只能整体重新生成或原样发布——真实备课场景里几乎总有需要微调的地方。这一轮加上了生成后的文本编辑层，并把代码框接上语法高亮、`/learn` 改成卡片网格、概念检查加上进度与动效。

### 第五轮：全项目审计 → 打地基（P0）

第一次从头到尾问"这套东西合起来是不是一个能用的产品"，结论是：**技术底座是真的，产品闭环是断的**——学生做的一切刷新即丢、教师发布后无法再修改、发布会按 id 静默覆盖学生正在看的内容、教师编辑的文字学生根本看不到。P0 打地基：文件系统存储换成 SQLite（带乐观锁与版本历史）、部署形态改成单进程容器 + 持久卷、补上全局导航、删掉约 5.6 万行零引用死代码（含 22k 行的 importer 包和 70 个未使用依赖）。

### 第六轮：身份与学习记录（P1）

让"一个真实班级用起来"成立：签名会话与双角色、花名册、概念检查与代码提交入库并回填、离线缓冲与重试、教师端学情面板。

### 第七轮：对 P0/P1 的对抗性审计与修复

对刚写的两轮做敌意审计，找到 2 个 critical、7 个 high。两个 critical 都是文档与实现不一致：按 README 部署要么完全不设防，要么签名密钥等于发给学生的班级码（学生可伪造教师会话）。同时修掉了"没有任何登出入口"（机房共用电脑上会把作业记到上一个人名下）、删除交过作业的学生会静默失败、分数会显示成「5 / 2」、并发首次访问会看到空课程列表等问题，并给这个此前零覆盖的安全边界补上了回归测试。

### 第八轮：Agent 基础设施与教学智能化升级（Phase 1–4）

在底座稳定后，沿着"知识结构化 → 证据可溯源 → 掌握度可解释 → 错因归因与推荐"完成了四阶段升级（详见 `docs/implementation/phase1~4_*_report.md`）：

- **Phase 1（知识图谱模型）**：建立 10 个课程模块、32 个知识概念、42 条前置依赖边与 13 类错误分类，教师发布新知识点须关联结构化 `conceptIds`。
- **Phase 2（课程知识库与 RAG 溯源）**：新增 `/teach/sources` 来源审核流、SQLite FTS5（`trigram`）+ BM25 检索与不可变 `EvidenceBundle`，服务端严格校验 `[S#]/[E#]` 引用并在证据不足时显式降级。
- **Phase 3（可解释知识追踪 V1）**：建立幂等学习证据事件、稀疏掌握度状态表与逐事件变化日志，支持旧数据回填与班级聚合。
- **Phase 4（确定性优先错因归因与推荐）**：代码提交后先基于执行事实规则归因，低置信度（`< 0.75`）再触发受限 LLM 归因，支持学生反馈与教师乐观锁覆盖修正，并输出下一步学习行动建议。

## 核心概念与数据模型

### `KnowledgePoint`（`lib/kp/types.ts`）

一个知识点同时是教师端的发布物和学生端的数据源：

```ts
interface KnowledgePoint {
  id: string;
  title: string;
  module: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  status: "draft" | "published";
  studentLecture: LectureDeck; // 学生端讲解演示（独立）
  teacherLecture: LectureDeck; // 教师端讲解演示（独立）
  explanation: ExplanationBlock[]; // 讲解文字稿；讲解演示为空时的兜底渲染
  visual?: DiagramConfig; // 可选的执行流程图，独立作为“流程拆解”模块显示
  conceptCheck: ConceptCheckQuestion[];
  exercise: CodeConfig; // 编程练习：起始代码/测试用例/参考解法
  teacherNotes: TeacherNotes; // 常见误区+教学建议，只在教师端展示
}
```

> **已知的设计债**：`explanation` 和 `studentLecture` 是同一份内容的两套表示——生成时先出 `explanation`，再把它压平成 markdown 重新生成为幻灯片；渲染时有讲稿就只渲染讲稿。这意味着当讲稿存在时，教师在"编辑"页签改的 `explanation` **学生看不到**。修法（让幻灯片文字直接可编辑）已排进 P2，见 DELIVERY.md 的已知缺口。

### 讲解演示：`LectureDeck` / `Scene` / `Action`

一套讲解演示（`LectureDeck`）是一串 `Scene`（幻灯片场景），复用 `@openmaic/dsl` 定义的 `Scene`/`Action` 类型。每个场景要么是 `type: 'slide'`（一张真正的 PPT 画布，`content.canvas` 是一组定位好的文字/形状元素），要么是 `type: 'interactive'`（一个 Ultra Interaction 组件，`content.html` 是 LLM 生成的一整份自包含网页）。每个场景自带一串 `actions`——`speech`（字幕文字）、`spotlight`/`laser`（高亮/激光笔）、`wb_*`（打开白板、画字/画图形）、`widget_*`（给互动组件发消息）。播放器（`components/lecture/LecturePlayer.tsx`）就是把这串动作按顺序执行、支持上一步/播放/下一步的一个状态机。

### Ultra Interaction 互动组件

四种类型：`simulation`（可调参数的模拟）、`game`（小游戏）、`visualization3d`（三维可视化）、`procedural-skill`（分步骤操作练习）。每种类型对应一套专门的 LLM 提示词，生成一整份自包含 HTML 页面，跑在**沙箱 iframe** 里（`sandbox="allow-scripts allow-forms allow-popups"`，故意不给 `allow-same-origin`，防止生成的代码碰到应用自己的登录状态/数据）。这是这套系统里唯一"非确定性"的部分——同一个 prompt 每次生成的页面可能不同，这是已知情并接受的权衡，和编程练习判题的"确定性优先"哲学正好相反。

### 学习记录（`lib/progress/*`）

- `concept_attempts` / `concept_answers`：每一次概念检查作答，**拆到题级**——"第 3 题 70% 的人选了 B"是一句 SQL，这个数字从总分里恢复不出来。最高分与它自己那一次的总题数一起记，所以面板不会出现分子大于分母的情况。
- `code_submissions`：每一次代码运行，不是只留最后一次。
- `kp_progress`：写时物化的完成度，面板与 `/learn` 角标直接读它，不做跨表聚合。

## 技术架构

- **前端**：Next.js 16（App Router）+ React 19 + TypeScript + Tailwind CSS v4，shadcn 风格组件库，暖色调（米白+赤陶）视觉主题。
- **存储**：SQLite（`better-sqlite3`，同步驱动），单文件 `data/magic.db`，手写 20 步顺序事务迁移（`lib/db/migrations.ts`，用 `PRAGMA user_version` 记录版本）。知识点带乐观锁与版本快照，可回滚；删除是软删除（归档）。`content/knowledge-points/*.json` 的角色变成了**启动种子 + 导出目标**：首次启动导入库里没有的 id，之后数据库是唯一真源，仓库里的 JSON 不会再覆盖它。
- **异步长任务管理**（`lib/generation/*`）：教师端 2.5–5 分钟的知识点生成管线拆分为独立后台任务（`kp-author → lecture-decks → done`），第一阶段完成后即写入 `partial_result`，支持轮询进度、进程内 `AbortController` + 数据库状态守卫取消与页面刷新恢复。
- **课程知识库与 RAG 溯源**（`lib/knowledge-base/*`）：基于 SQLite FTS5（`trigram`）与 `-bm25()` 排序检索经审核发布的课程来源片段，与客户端执行结果统一封装为不可变 `EvidenceBundle`，服务端校验 `[S#]`/`[E#]` 引用标签并在无证据时自动降级提示。
- **知识追踪与错因归因**（`lib/knowledge/*`、`lib/knowledge-tracing/*`、`lib/personalization/*`）：基于 10 模块 / 32 概念 / 42 前置边与 13 类错误模型，执行确定性优先的错因归因（低置信度 `< 0.75` 才触发受限 LLM 归因）、教师乐观锁复核覆盖、幂等学习证据入库与可解释掌握度追踪。
- **部署**：单进程 Node 容器 + 一块持久卷，不是 serverless。这是架构选择而非打包细节——SQLite 需要可写磁盘，而一次内容生成要跑 2.5–5 分钟，超过 serverless 函数的执行上限。
- **身份**：用户名密码注册登录；密码使用 Node `scrypt` 加盐哈希，SQLite 保存每台设备的会话令牌哈希，服务端可撤销会话并在账号停用后立即失效。学生会话主体仍使用原 `students.id`。页面布局和 API 路由在服务端校验角色，认证配置缺失时返回稳定的 `AUTH_NOT_READY`。
- **判题引擎**（`lib/code-judge/*` + `public/pyodide-worker.js`）：LLM 只负责出"题目数据"（起始代码/测试用例/参考解法），执行和判定完全是写死的确定性代码。执行环境是一个 Web Worker（不是 iframe）——超时/死循环时 `worker.terminate()` 是浏览器里唯一能可靠掐断执行又不用重新下载整个 WASM 运行时的办法。
- **讲解演示生成管线**（`lib/lecture/generation/*`）：LLM 不直接生成完整的 `Scene`/`PPTElement`（字段太多、大部分是常量），而是生成一个简化过的中间结构，由确定性代码展开成真正的类型——和判题引擎"模型出数据、代码管执行"是同一个思路。学生演示、教师演示两次生成并行发起；遇到互动组件场景会再触发一次对应类型的生成调用。任何一步失败都会降级为空讲解演示（页面自动回退到纯文字），不会拖累整个知识点生成失败。
- **LLM Provider 抽象**（`lib/ai/*`、`lib/server/*`）：支持多个 OpenAI 兼容服务商（DeepSeek/OpenAI/Anthropic/Google/Qwen/GLM/Kimi/Ollama 等），按调用场景路由模型，统一处理思维链预算、重试、用量记录。
- **TTS Provider 与音频资产**（`lib/audio/*`、`app/api/settings/tts/*`、`app/api/lecture/audio/*`）：支持 OpenAI、Qwen、GLM、MiniMax、Doubao、小米 MiMo TTS、VoxCPM、Lemonade。教师在设置页独立选择 TTS 厂商、模型、音色和语速，凭证保存在当前浏览器；发布时或设置页手动补生成时临时发送配置给服务端生成 SQLite 音频资产，`SpeechAction.audioId` 只保存稳定引用，API Key 不写入数据库。

## 目录结构导览

```
app/enter/                进入页（用户名 / 密码登录）
app/learn/                学生端路由（卡片列表 + 全屏模块切换详情页 + /ask 自带题目）
app/teach/                教师端路由（生成 → 预览/编辑 → 发布）
app/teach/sources/        课程知识库来源导入、审核与发布
app/teach/requests/       学生知识点点播队列
app/teach/roster/         花名册导入与停用/恢复
app/teach/class/          学情总表 + 单知识点学情 + 提问洞察
app/api/auth/             登录 / 当前会话 / 登出
app/api/kp/               知识点生成、异步任务状态、发布与归档
app/api/learn/            自带题目 Agent 工作台、分段讲解与事件上报
app/api/knowledge/        知识图谱概念与来源库管理 API
app/api/mastery/          个人与班级掌握度查询及重算 API
app/api/error-attributions/ 错因归因反馈与教师复核覆盖 API
app/api/progress/         学习记录写入与回填
app/api/roster/           花名册增删改查
app/api/class/            学情 CSV 导出
app/api/code-diagnose/    判题失败诊断
app/dev/                  开发期回归验证用的隐藏路由（生产环境 404）

components/knowledge/     学生页面渲染（讲解兜底文字、图示、概念检查、模块切换器、各类编辑器）
components/lecture/       讲解演示播放器（PPT 画布 + 课堂动作 + 互动组件宿主）
components/explain/       自带题目 Agent 工作台、算法动画与代码跟踪视图
components/evidence/      RAG 来源与执行证据引用展示组件
components/teach/         教师端预览（学生/教师演示切换、知识体系编辑、来源管理）
components/code-judge/    判题 UI（语法高亮编辑器 + 运行结果 + 练习编辑面板）

lib/auth/                 会话签发/验签、服务端会话读取、签名密钥解析
lib/db/                   SQLite 连接单例 + 20 步顺序事务迁移
lib/explain/              自带题目能力注册表、防泄题护栏、工作台状态持久化与学情分析
lib/generation/           异步备课任务调度、阶段性落库与中断取消控制
lib/knowledge/            课程知识图谱模型与错误分类种子/查询
lib/knowledge-base/       课程来源版本管理、SQLite FTS5 + BM25 检索与 EvidenceBundle 校验
lib/knowledge-tracing/    可解释知识追踪 V1、幂等学习证据与历史数据回填
lib/personalization/      确定性优先错因归因、教师复核覆盖与下一步推荐
lib/kp/                   知识点数据模型（类型 + zod 校验 + 库存储/版本/归档/导出）
lib/students/             花名册（解析、导入、停用/恢复）
lib/progress/             学习记录（写入、回填、离线缓冲、班级统计）
lib/lecture/              讲解演示引擎（动作执行器、播放状态机、生成管线）
lib/code-judge/           判题引擎（协议、输出归一化、运行时、诊断）
lib/ai/、lib/server/      多 LLM Provider 抽象、Zod 纠错重试与思考预算路由
lib/prompts/              所有 LLM 提示词模板

packages/@openmaic/dsl/       幻灯片/动作类型契约
packages/@openmaic/renderer/  真 PPT 画布渲染（只保留只读画布）
packages/@openmaic/storage/   KV 持久化（只用到浏览器端 KVStore 部分）

content/knowledge-points/ 知识点种子内容（启动导入 + 导出目标）
data/magic.db             运行时数据库（gitignored，容器里挂在持久卷上）
public/pyodide-worker.js  判题执行环境（Web Worker）
instrumentation.ts        启动钩子：清理过期习题附件等后台维护任务
```

## 如何运行

```bash
corepack enable pnpm
pnpm install              # 会顺带构建 3 个 workspace 包（@openmaic/dsl、storage、renderer）
cp .env.example .env.local
# 编辑 .env.local，填入至少一个 LLM Provider 的 key，例如：
#   DEEPSEEK_API_KEY=sk-...
#   DEFAULT_MODEL=deepseek:deepseek-v4-pro
# 身份配置：
#   SESSION_SECRET=...
pnpm dev
```

打开 `http://localhost:3000`。`pnpm test` 跑单元测试，`pnpm test:e2e` 跑端到端测试（需要 `pnpm exec playwright install chromium`），`pnpm build` 出生产构建。容器部署与跨设备迁移见 [docs/operations/deployment_and_migration.md](./docs/operations/deployment_and_migration.md)。

## 想深入了解更多，看这些文档

- [README.md](./README.md) — 仓库主文档：产品定位、Agent 基础设施架构、能力源码映射、快速开始与测试概览。
- [docs/product/agent-infrastructure-architecture.md](./docs/product/agent-infrastructure-architecture.md) — Agent 基础设施深度设计（Runtime、Zod 护栏、Pyodide 沙箱、RAG 溯源、异步任务与知识追踪）。
- [docs/product/prd-core-workflows.md](./docs/product/prd-core-workflows.md) — 核心产品需求文档（PRD）、竞品对照与异常降级矩阵。
- [docs/product/evaluation-and-reliability.md](./docs/product/evaluation-and-reliability.md) — 评测体系与 108 个单元测试 + 4 个 E2E 套件覆盖矩阵。
- [DELIVERY.md](./DELIVERY.md) — 逐项交付说明：复用/重建/自研边界、安全审计修复记录与已知缺口。
- `lib/prompts/README.md` — 提示词模板系统的写法说明。
