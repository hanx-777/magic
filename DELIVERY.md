# MAGIC — 交付说明

本仓库由 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC)（MIT，版权归 THU-MAIC）复制、做减法、改造而来，目标是把它收敛成 MAGIC 的两大部分：**学生端知识点学习** 与 **教师端备课助手**。LICENSE 与版权声明原样保留。

这份文档覆盖至今的全部改造：Phase 0-7（收敛为轻量滚动页面）、Phase R1-R6（按用户反馈恢复 OpenMAIC 的幻灯片演示/课堂动作/Ultra Interaction 交互层）、全屏模块化与视觉改版、教师端可编辑，以及审计驱动的 P0（存储与部署地基）、P1（身份与学习记录）、审计修复三轮。哪些是直接复用、哪些是提炼重建、哪些是新写，以及已知缺口——不夸大完成度，凡是没有真实验证过的地方都在下面明确标出。

## 各轮改造的关系（为什么会有 R1-R6，以及后来的 P0/P1）

Phase 0-7 把讲解内容做成了纯 markdown 文本块滚动页面。用户看完实际运行效果后指出：这样减掉了 OpenMAIC 真正有价值的交互层——幻灯片式演示引擎、课堂动作（高亮/揭示/画板）、Ultra Interaction 互动组件——不应该被当作"语音/多角色"的连带牺牲品一起删掉。Phase R1-R6 把这三块**按原样恢复**，但继续保持两条已确认的减法不变：语音（TTS/ASR）不恢复、多角色课堂收敛为单一"教学助理"。用户在恢复方案的两轮确认中都选择了更忠实原版的方案（真 PPT 画布而非步进式 markdown、恢复全部四种 Ultra Interaction 类型而非只做原生渲染的子集），并明确知情接受 Ultra Interaction 组件「LLM 现场生成一整份自包含 HTML、无固定渲染骨架」这个非确定性代价。

此后又有四轮，性质与前两轮不同：前两轮是「加/减功能」，后四轮是**让这些功能合起来成为一个能用的产品**。第三轮把学生详情页从竖直滚动改成全屏模块切换并重做首页；第四轮补上生成后的文本编辑层（此前 AI 生成的内容一个字都改不了）。第五轮做了第一次全项目审计，结论是「技术底座是真的，产品闭环是断的」——学生做的一切刷新即丢、教师发布后无法再修改、发布会按 id 静默覆盖学生正在读的内容——于是 P0 打地基（SQLite + 容器部署 + 删死代码）、P1 补身份与学习记录。第七轮对 P0/P1 自身做对抗性审计，找出 2 个 critical、7 个 high 并修复（见下文）。

## 两大部分现状

**第一部分 · 学生端**：`/learn` 列出已发布知识点，`/learn/[kpId]` 是统一页面——**讲解演示**（真 PPT 画布，可翻页/播放，配高亮/激光笔/白板等课堂动作，单一讲解者，无语音——讲解以字幕卡片呈现；部分知识点还包含一页 Ultra Interaction 互动组件）→ 可视化图示 → 概念检查 → 编程练习，同一页面顺序呈现，不是分开的入口。已用真实浏览器（Playwright）验证：讲解演示的翻页/高亮/激光笔/白板动作确实在动（不是静态摆设）、Ultra Interaction 组件在沙箱 iframe 里渲染并响应 `widget_highlight` 等动作、答对/答错概念检查题都正确判分、提交代码触发判题、判题结果确定性、超时/无限循环能被正确终止且不影响后续提交。旧内容（`explanation: ExplanationBlock[]` markdown，无讲解演示）会自动降级为纯文字渲染，不会白屏。

**第二部分 · 教师端**：`/teach` 输入知识点 → 单一「教学辅助」角色生成讲解结构草稿 + **两套完全独立的讲解演示**（学生会看到的、和教师自己备课预演用的——教师版把常见误区/节奏建议直接做成幻灯片，学生端不会出现）→ 预览时可以在"学生演示 / 教师演示"两个标签页之间切换 → 每个模块都能在「预览 / 编辑」页签之间切换，直接改讲解文字、概念检查题目与答案、编程练习与教师笔记 → 确认发布 → 写入 SQLite（`data/magic.db`），与 `/learn/[kpId]` 读取的是同一份数据。教师端另有 `/teach/roster`（花名册）与 `/teach/class`（学情：按题正确率与选项分布、含未开始学生的全员名单、代码提交流、CSV 导出）。**已用真实 LLM 验证**（Kimi K3）：完整生成过多个知识点（"二叉树的中序遍历"“二分查找”等），其中"二分查找（含互动模拟组件）"的生成结果里包含一个 LLM 现场生成的二分查找模拟器（数组可视化 + 滑动条 + 单步比较按钮），在真实浏览器里渲染并可交互，零控制台错误。这一轮验证发现并修复了若干真实 bug（见下文）。

## 直接复用（未改动或仅补充类型）

- `lib/quiz/grading.ts` —— 确定性选择题判分（52 行纯函数），概念检查直接用它。
- `lib/types/widgets.ts` 的 `DiagramConfig`/`CodeTestCase` 形状 —— 复用类型定义，`CodeConfig.language` 收窄为仅 `'python'`（Ultra Interaction 相关的 `SimulationConfig`/`GameConfig`/`Visualization3DConfig`/`ProceduralSkillConfig` 在 R3 按原样恢复）。
- `lib/ai/*`（LLM Provider 抽象）+ `lib/server/{resolve-model,model-routes,api-response,llm-error-response}.ts` —— 多 Provider 框架、按 stage 路由模型、统一错误响应。
- `components/ui/*`（shadcn 组件；P0 删掉了其中 16 个零引用的）、`lib/i18n/*`、`lib/store/kv-persist.ts`（`@openmaic/storage` 的 KVStore 持久化）。`middleware.ts` 原本是复用的单一访问码门禁，P1 已重写为双角色签名会话，见「新写」。
- `packages/@openmaic/dsl` —— 保留原样，是 `QuizQuestion`/`Scene`/`Action`/`Slide`/`PPTElement` 等类型的来源，被大量引用，拆分成本远高于收益。
- `packages/@openmaic/renderer`（R3 起真正被消费）—— `SlideCanvas`/`SlideElement`/高亮-聚光灯-激光笔特效组件，props-only、零 Zustand 依赖，v1 范围本就是"只读画布"。Phase 0-7 曾经把它当作死代码保留在 `postinstall` 里但应用层无消费者；R1 起 `LecturePlayer` 开始真正 import 它，同一个包既渲染幻灯片也渲染白板（白板本质是另一张 `Slide`）。P0 把它的 `editing/`（v2 可编辑画布）与 `snapshot/`（`slideToPng`，含专为其存在的 KaTeX 字体内嵌构建步骤）两个子目录连同各自的包导出一并删除——共 4364 行，本 fork 只消费只读画布，两者零引用。删除后重新构建，并在浏览器里确认幻灯片、形状元素、播放控制、白板叠层全部照常渲染。
- `lib/prompts/templates/{simulation,game,visualization3d,procedural-skill}-content/{system,user}.md` —— OpenMAIC 原版 Ultra Interaction 四种组件的生成提示词，原样搬回，未改生成逻辑。
- `lib/utils/iframe.ts` 的 `patchHtmlForIframe`（→ `lib/lecture/patch-html.ts`）—— 沙箱 iframe 的存储 shim + 报错捕获 shim，纯字符串处理，原样搬回。
- `lib/choreography/timing.ts` 的动作时长常量 + 无语音场景下的阅读时长估算公式（→ `lib/lecture/timing.ts`）—— 原样搬回，本就是零依赖的纯函数。

## 提炼重建（技术方案来自 OpenMAIC，代码全新或大幅改写）

- **判题引擎**（`lib/code-judge/*` + `public/pyodide-worker.js`，Phase 0-7）：OpenMAIC 原方案是"LLM 现场生成整份自包含 HTML"，不确定性，不适合判题。改为 LLM 只产出结构化题目数据，执行与判定走写死的确定性代码，执行环境是 Web Worker（`worker.terminate()` 是浏览器里唯一能可靠掐断死循环的手段）。
- **课堂动作执行器**（`lib/lecture/action-engine.ts`，R1）：OpenMAIC 原版 `lib/action/engine.ts`（835 行）直接读写应用级 Zustand 全局单例（`useCanvasStore`/`useWhiteboardHistoryStore`/一个"当前课堂"专用的 `stageAPI`），假设全局只有一间"教室"。本产品需要学生演示、教师演示两份独立数据可能同时存在，于是改成一个吃 `LectureActionHost`（一组普通回调）的类，宿主是单个 `LecturePlayer` 实例自己的 React state——同一套 20 种 `Action` 执行语义（spotlight/laser/wb_*/widget_*），但不再假设唯一全局教室。`speech` 动作永不接 TTS，只设置字幕文字，配阅读时长估算做自动推进。`discussion` 动作类型保留（维持 `@openmaic/dsl` 契约完整），但不实现执行——生成管线也从不产出这个类型。
- **播放状态机**（`lib/lecture/playback-engine.ts`，R1）：参考 OpenMAIC 原版 `lib/playback/engine.ts`（899 行，耦合 TTS 音频同步和 `discussion` 实时切多 agent）的"当前 scene 索引/当前 action 索引/播放状态"形状，重新写一份更小的（约 130 行），去掉音频同步和多 agent 分支。
- **播放器 UI**（`components/lecture/LecturePlayer.tsx`，R1/R3）：不是照搬 OpenMAIC 原版 1679 行的 `PlaybackChromeRoot`（单体大组件），而是新写一个精简版：`<SlideCanvas>` + 播放控制条 + 字幕卡片 + 白板叠层（复用同一个 `SlideCanvas` 渲染一张"空白 Slide"）；`interactive` 类型场景改渲染沙箱 iframe。
- **Ultra Interaction 宿主**（R3）：OpenMAIC 原版 `InteractiveIframeHost.tsx` 是一套 portal + 池化机制，专门解决"教室级 Pro 编辑模式切换时 iframe 不能被卸载重建"的问题——本产品没有这个编辑模式，改成每个互动场景直接内联一个 iframe，简化掉整套 portal/池化/keep-alive 逻辑，只保留安全相关的部分（sandbox 属性不带 `allow-same-origin`、postMessage 通信协议）。
- **生成管线**（`lib/lecture/generation/*`，R4）：不是照搬 OpenMAIC 原版 `lib/generation/scene-generator.ts`（1916 行，覆盖 slide/quiz/interactive/pbl 四种 outline 分支的完整两阶段管线），而是新写一套裁剪版：LLM 不直接产出完整的 `Scene`/`PPTElement`/`Action`（字段太多、多是常量/渲染细节），而是产出一个更窄的简化结构，由 `assemble.ts` 确定性展开——与判题引擎"模型只出数据，执行走定死代码"是同一个思路。

## 新写

- `lib/kp/*`（`types.ts`/`schema.ts`/`store.ts`，Phase 0-7，R2 扩展）—— 知识点数据模型：一份 JSON 同时驱动学生页面和教师发布物。R2 新增 `studentLecture`/`teacherLecture: LectureDeck` 两个独立字段。
- `lib/code-judge/{protocol,normalize,runner,diagnose}.ts` —— 判题生命周期管理、输出归一化、失败诊断。
- `components/knowledge/*` —— `ExplanationBlocks`、`DiagramView`、`ConceptCheck`、`KnowledgePointPage`（R2 起讲解部分改接 `LecturePlayer`，`explanation` 降级为兜底）。
- `components/code-judge/PyodideRunner.tsx` —— 判题 UI。
- `components/teach/TeachPreview.tsx`（R5）—— 教师端"学生演示/教师演示"标签页切换，从 `app/teach/page.tsx` 抽出，便于独立复用/验证。
- `lib/lecture/generation/sanitize.ts`（R4）—— LLM 生成的幻灯片文字/形状标签 HTML 会通过 `dangerouslySetInnerHTML` 渲染在学生页面**自己的 origin** 上（不像 Ultra Interaction 组件的 HTML 那样跑在沙箱 iframe 里）——这是发布前才发现的一个真实存储型 XSS 风险点，用已经装在 `package.json` 里但此前完全没被用到的 `sanitize-html` 依赖堵上。
- `app/learn/*`、`app/teach/*`、`app/api/{code-diagnose,kp/generate,kp/publish}/*` —— 全部路由与 API。
- `app/dev/{lecture-demo,teach-preview-demo}/*`（R1/R5）—— 不接产品导航的开发期回归验证路由：前者是手写 fixture（验证动作执行器/播放器不依赖任何 LLM 输出即可正确工作），后者复用 `TeachPreview` 组件渲染磁盘上已发布的真实生成内容（验证教师预览切换不用每次都花一次真实 LLM 调用）。保留在仓库里作为后续回归检查的工具，不是废弃的调试代码。
- `content/knowledge-points/two-stack-queue.json` —— 第一个真实发布的知识点（"两个栈实现队列"），Phase 0-7 手写内容，预留了讲解演示恢复之前的内容，`studentLecture`/`teacherLecture` 为空（用旧的 `explanation` 兜底渲染），验证"新旧内容共存不冲突"。
- `components/knowledge/{ExplanationBlocksEditor,ConceptCheckEditor,ModuleTabs}.tsx`、`components/code-judge/{ExerciseEditor,ExerciseEditPanel,CodeEditor}.tsx`、`components/teach/TeacherNotesEditor.tsx`（第四轮）—— 生成后的文本编辑层。全部是受控组件（`{value,onChange}`），编辑值经 immer recipe 回流到 `app/teach/page.tsx` 持有的草稿；发布按钮由 `knowledgePointSchema.safeParse` 实时把关。`CodeEditor` 是「透明 textarea 叠在 shiki 高亮的 `<pre>` 上」，把此前装了却完全没用的 `shiki` 依赖接上。编程练习的编辑面板刻意做成叠加式 `Collapsible` 而不是页签切换——`PyodideRunner` 必须全程保持挂载，否则展开编辑会丢掉已经敲的代码和跑出的结果。
- `lib/db/*`（P0）—— SQLite 连接单例 + 手写顺序迁移（`PRAGMA user_version`，每个迁移单独事务，连续性断言）。取代原先的文件系统存储：后者的写路径需要可写磁盘（serverless 上不可用），且无法表达版本、锁和「这个 id 已存在」——发布就是一个裸 `writeFile`，对同一主题重新生成会静默摧毁学生正在读的内容。
- `lib/auth/*`、`app/api/auth/*`、`app/enter/*`、`instrumentation.ts`（P1 + 审计修复）—— 双角色签名会话。签名密钥要么外部提供，要么首次启动随机生成并存进数据库，**绝不由任何人输入的码派生**；`instrumentation.ts` 在启动时把它注入进程环境，供读不了 SQLite 的 Edge middleware 使用。
- `lib/students/*`、`app/api/roster/*`、`app/teach/roster/*`（P1）—— 花名册。不允许自助注册（不在册的学号一律拒绝），移除是可恢复的停用而非删除。
- `lib/progress/*`、`app/api/progress/*`（P1）—— 学习记录：题级作答、每一次代码提交、写时物化的完成度，客户端带 localStorage 缓冲与幂等重试。
- `app/teach/class/*`、`app/api/class/*`（P1）—— 学情面板与 CSV 导出。按人看的表格从 `students` 左连接而非从进度表，所以没开始的学生也会出现。
- `content/knowledge-points/binary-search{,-widget-demo}.json`（R4/R6）—— 两个真实经由生成管线跑出来、发布出来的知识点（"二分查找"、"二分查找（含互动模拟组件）"），后者的讲解演示里有一页真实 LLM 生成的可交互模拟器。作为端到端验证证据保留在仓库里。

## 判题确定性（硬性要求，已验证，Phase 0-7）

同一份代码、同一组测试用例，连续运行结果逐字节一致——每个测试用例在新的 Python 命名空间里执行（同一 worker 复用），执行前固定 `random.seed(0)`，输出比对只做一种归一化。已用真实浏览器重复提交同一份正确解法验证。

## 由真实验证与审计发现并修复的问题

### Phase 0-7（Kimi K3 首轮验证）

1. **思维链模型的输出预算问题**：`kimi-k3` 强制开启思维链、无法关闭，第一次生成时推理 token 吃掉了几乎全部输出预算，返回空字符串。修复：加尽力而为的关闭思维链配置，预算提到 16000/4000。
2. **中文知识点标题生成的 id 不可用**：无条件用正则 `slugify(topic)` 覆盖模型自己生成的 id，中文标题直接退化成时间戳。修复：优先信任模型自己给的 id。
3. **概念检查多选题的 HTML 嵌套 bug**：`<button>` 套 Radix `<Checkbox>`（本身渲染成 `<button>`），非法嵌套导致 hydration 失败。修复：多选框改成纯展示用的 `<span>`。
4. **kp-author 提示词缺一条关键约束**：模型说"辅助类已提供"但没把代码真的放进 `starterCode`，判题引擎没有预置环境导致 `NameError`。修复：提示词明确写清楚、给具体例子。

### Phase R1-R6（讲解演示恢复的真实 LLM 验证）

5. **`@openmaic/dsl` 的 `validateScene` 不认得 `interactive` 场景类型**：这是包自己文档写明的设计（`SceneContent` 契约只拥有 `'slide'`/`'quiz'`，app 专属的 `'interactive'`/`'pbl'` 要求"由消费方自己校验"）。R2 写 `lib/kp/schema.ts` 时把全部场景类型无条件委托给 `validateScene`，导致它把每一个生成出来的 Ultra Interaction 场景都当成"未知场景类型"拒绝掉，**静默丢弃**——用真实生成跑通之前完全没发现，因为手写 fixture 从没有走过 zod 校验这条路径。修复：按 `type` 分支，`slide`/`quiz` 才委托给 `validateScene`，`interactive` 自己做结构校验；补了回归测试。
6. **幻灯片元素数量上限设得太紧**：`simpleElementSchema` 数组上限原定 12，真实生成"二分查找"想画一个较长数组的每一格时超了限，被 zod 拒绝、整份讲解演示回退成空。修复：上限提到 24，同时在提示词里加一条"超过 20 个格子就别逐格穷举，挑关键位置讲清楚规律"的指导。
7. **教师端演示提示词的动作格式描述太模糊**：`student-lecture` 提示词给每种动作类型都写了完整 JSON 示例，`teacher-lecture` 提示词一开始只列了动作名字没给示例——真实生成时模型自己发明了字段名/`type` 取值，全部动作都没法通过校验，`teacherLecture` 连续两次生成都是空的。修复：给 `teacher-lecture` 提示词补上和 `student-lecture` 同等详细的 JSON 示例；顺手给生成管线加了失败时记录原始返回内容的日志（之前只能看到 ZodError，看不到模型到底说了什么，排查这个问题本身就多花了一轮真实调用）。

### P0/P1 对抗性安全审计（第七轮）

对 P0/P1 刚写完的代码做敌意审计，找到 2 个 critical、7 个 high。两个 critical 都是**文档与实现不一致**，按 README 部署必然踩中，且单靠跑测试和构建发现不了：

8. **签名密钥等于发给学生的班级码**：`sessionSecret()` 是 `SESSION_SECRET || ACCESS_CODE`，而 `ACCESS_CODE` 同时被当作班级码，README 的 Docker 示例正是这么写的。任何知道班级码的学生都能签出 `role:'teacher'` 的 cookie。修复：密钥要么外部提供，要么首次启动随机生成存进数据库，绝不由任何人输入的码派生。
9. **只设 `TEACHER_CODE`+`CLASS_CODE`（README 主推的配置）时全站零门禁**：`authDisabled()` 当时是 `sessionSecret() === null`，而这两个变量都不参与密钥解析，于是门禁读作「未启用」，middleware 放行一切。修复：是否设防只由进入码决定，与签名密钥彻底解耦；密钥缺失时 middleware 失败关闭（503）而不是放行。
10. **全站没有任何登出入口**且 cookie 30 天：`/api/auth/session` 的 DELETE 早就实现了但零调用方。机房共用电脑上，第二节课学生的作答与代码全部记到上一个学生名下——直接摧毁 P1 唯一的价值主张。修复：header 常显当前身份 + 退出按钮。
11. **四个运维接口对学生开放**，其中 `/api/verify-model` 会拿调用方给的 `baseUrl` 发外部请求且**没有 SSRF 防护**（同目录的 `probe-models` 有）。修复：加入 `TEACHER_PREFIXES`，补上 SSRF 守卫。
12. **`/api/kp/generate|publish` 路由内零鉴权**，只靠 middleware 一层前缀匹配；而价值更低的 `/api/roster`、`/api/class/*` 反而做了二次校验——保护强度与风险完全倒挂。修复：两条路由内补 `requireRole`。
13. **删除交过作业的学生撞外键 RESTRICT 抛 500**，而前端连 `res.ok` 都不看——教师点删除，行不消失，无任何提示，且只对「已经交过作业」的学生失败，即最需要处理的那些。修复：改为可恢复的停用，保留全部记录；停用学生的旧 cookie 拿到终态 403 而非会被无限重试的 500。
14. **`concept_total` 被最近一次作答无条件覆盖**而 `concept_best` 取最大 → 面板与 CSV 会显示「5 / 2」。修复：分母只在本次刷新了最高分时才更新，保证分子分母同属一次作答。
15. **种子标志在第一个 `await` 之前就置位**：并发请求会立刻返回并读到空表——开学第一次全班同时打开 `/learn` 正好命中，学生看到空课程列表且无报错。另有一处：种子循环里的 `JSON.parse` 在错误处理之外，一个坏文件会让该进程**永久半种子**。修复：缓存 Promise 而非布尔；每个文件独立 try/catch。

这一轮还确认 `lib/auth/**`、`middleware.ts`、`/api/auth/*`、`lib/students/*` **零测试覆盖**——一个全新的安全边界在没有任何回归测试的情况下上线了。补齐后，上述 8、9 两条的回归测试对着当时已部署的代码是必然失败的。

### P2（内容闭环）

16. **新写入路径引入的存储型 XSS 隐患**：`SlideTextEditor` 让教师浏览器把任意 HTML 回写进 `studentLecture`/`teacherLecture`，而 `sanitizeSlideHtml` 此前只在 `assemble.ts` 生成内容时调用一次——一份手改草稿从不经过 `assemble.ts`。修复：`/api/kp/publish` 在校验通过后、写库之前，用新增的 `sanitizeLectureDeck`（`lib/lecture/sanitize.ts`）对 `studentLecture`/`teacherLecture` 的每个文字/形状元素重新过滤一遍，作为最后一道防线；`speech` 旁白刻意不过滤（`LecturePlayer` 用纯 JSX 文本渲染字幕，从不 `dangerouslySetInnerHTML`，过滤反而会把老师故意打的 `<` 弄坏）。

### P2/P3 代码审计（第八轮）

对刚做完的 P2/P3/P4 代码做只读审计（不含之前已审过的 P0/P1），找到 1 个真实 bug、1 个真实可用性缺口：

17. **归档不参与版本号，乐观锁对它"隐身"**：`archiveKnowledgePoint`/`restoreKnowledgePoint` 只改 `status`，不递增 `version`；`updateKnowledgePoint` 的乐观锁只比对 `version`，不检查 `status`。一个开着旧编辑标签页的教师，可以在另一位教师归档某知识点之后，凭一份"归档前"的 `expectedVersion` 把它悄悄改回 `published`——学生端会重新看到一个已被下架的知识点，双方都不会收到任何错误提示。修复：`archiveKnowledgePoint`/`restoreKnowledgePoint` 现在和其它真实变更一样递增 `version`，让归档天然参与乐观锁；`updateKnowledgePoint` 额外加了一条不依赖版本号巧合的防御——`status==='archived'` 时直接拒绝，无论 `expectedVersion` 是否匹配。已用两个浏览器 context 复现过时序，确认修复后教师 A 的发布请求收到 `VersionConflictError`（`expected version 1, found 2`），而不是把已归档内容复活。
18. **生成任务卡死无法恢复**：`generation_tasks` 没有类似点播队列 `GENERATING_STALE_MS`/`isStaleGenerating` 的过期检测——进程重启会让某个任务永久停在 `running`，客户端轮询没有超时会无限等待，`/teach/points` 也不展示任务行，教师完全看不到、无从恢复。修复：新增 `GENERATION_STALE_MS`（10 分钟）+ `isGenerationTaskStale`，`GET` 轮询响应带上 `stale` 字段；客户端检测到 `stale:true` 时停止轮询，调用已有的 `DELETE`（`requestCancel`）把这一行正式标记为 `cancelled`，提示教师可以重新生成。已用真实浏览器验证：手动插入一条"卡在 running 超过阈值"的任务行，客户端在下一次轮询（2 秒内）就检测到、退回输入界面，且数据库里那一行确实变成了 `cancelled`，不再是无人问津的 `running`。

## 已知缺口

1. **判题只支持 Python**：`CodeConfig.language` 已收窄为字面量 `'python'`。
2. ~~幻灯片文字仍不可编辑~~ —— **P2 已修**：`KnowledgePointPage`「讲解」模块的编辑标签页现在按 `studentLecture.scenes.length` 二选一——有讲解演示时渲染 `SlideTextEditor`（编辑真实的幻灯片文字元素 + 形状文字 + 旁白，见 `components/knowledge/SlideTextEditor.tsx`），没有时才回退到 `ExplanationBlocksEditor`，两者严格互斥，与渲染路径判据同一条件。已在浏览器里验证：编辑幻灯片文字 → 保存并发布 → 刷新学生页面确实看到改动。OpenMAIC 原版 `components/edit/` 那一整套 Pro 编辑模式仍未恢复，也不打算恢复。
3. ~~已发布的知识点还不能在界面上重新打开编辑，也没有生成前的 id 查重~~ —— **P2 已修**：新增 `/teach/points`（`listKnowledgePointRecords` 已就绪，只是没有页面消费），列出全部草稿/已发布/已归档知识点；点「编辑」跳到 `/teach?editId=<id>`，服务端用 `getKnowledgePointRecord` 解析出文档与 `version`；`/api/kp/publish` 按请求体是否带 `expectedVersion` 分流到 `createKnowledgePoint`（首次发布，id 冲突是真 409）或 `updateKnowledgePoint`（重新编辑，乐观锁，版本冲突 409），彻底取代了原来那个不检查版本的静默 upsert。`/api/kp/generate` 现在也会在返回草稿前用 `knowledgePointExists` 查重并自动加数字后缀（`stack-queue` → `stack-queue-2`），教师端会看到一行提示；防的是同一个话题被重新生成两次、或两个话题翻译成同一个 slug 时，旧的静默 upsert 会不声不响覆盖掉一个无关的已发布知识点。同时补了 `/api/kp/archive`（归档/恢复，复用早已存在但从未接线的 store 函数）。
4. ~~生成仍是一次 2.5–5 分钟的阻塞请求：`kp-author` → 并行 `student-lecture`/`teacher-lecture` → 视情况再加一次互动组件生成，实测 3–5 次真实 LLM 调用。`/teach` 只有一个「生成中…」状态，没有分阶段进度、不能取消、刷新即断~~ —— **P3 已修**：`/api/kp/generate` 任务化。POST 现在只做一件事——建一行 `generation_tasks` 并立即返回 `taskId`；真正的管线（`lib/generation/run-task.ts`，从原路由整体搬出）在这次请求的响应发出之后仍继续跑（部署形态是单一常驻 Node 进程而不是 serverless，一个没有被 await 的 promise 可以跑到自然结束）。`/teach` 轮询 `GET ?taskId=` 显示当前阶段（"正在生成讲解结构…"/"正在生成讲解演示…"），并把 `taskId` 同步进 URL——刷新页面或用别人发来的链接都能通过 `initialTaskId` 接着看同一个任务，这就是「刷新即断」真正被修掉的地方。`kp-author` 一结束就把结果落库（`savePartialResult`）——这是「阶段性落库」：讲解演示那一步再慢或被取消，已经生成的讲解结构、概念检查、编程练习都不会丢。取消是 `DELETE ?taskId=`：数据库状态是唯一权威判据（每个阶段边界都读一次，不依赖某次调用是否抛错），配合一个进程内的 `AbortController` 注册表尽量让正在进行的那次调用提前中断而不是干等它自己结束。已用真实浏览器 + 真实 Kimi 账号验证过整条链路（含刷新恢复、取消、真实的失败态）。~~`callLLM` 的重试参数六个调用点全传 `undefined`，所以 zod 校验一失败就整轮作废~~ —— **P3 已修**：`callLLM` 的 `validate()` 现在可以返回一个字符串而不只是布尔值，返回的字符串会被当作纠错反馈拼进下一次重试的 prompt（而不是拿同一个 prompt 赌模型这次运气好）。`zodRetryValidate`（`lib/ai/schema-retry.ts`）把这套机制包成一行调用给任意 zod schema 用；六个调用点（`kp-author`、`student-lecture`、`teacher-lecture`、widget 内容生成、`exercise-explain`、`exercise-solution`）都接上了 `retries: 1` + 对应的校验反馈。
5. **幻灯片生成的元素类型只覆盖 text/shape 两种**：`@openmaic/renderer`/`ActionEngine` 本身支持 image/line/chart/table/latex/video/code 等全部 PPTElement 类型（白板动作也支持这些），但生成提示词目前只教模型用 text/shape——这是为了控制生成复杂度和校验面做的 v1 范围收窄，不是渲染能力的缺口。~~同理，19 种课堂动作里生成端只产出 7 种~~ —— **P4 部分修复**：生成端动作从 7 种扩到 10 种，新增 `wb_draw_line`/`wb_clear`/`wb_delete`——三者和已有的 `wb_draw_text`/`wb_draw_shape` 是同一族"白板画/擦"动作，`action-engine.ts` 早就能执行，只是生成侧从没教模型用过。`wb_draw_line` 的 `elementId` 在生成层收窄成必填（DSL 本身是可选），这样 `wb_delete` 才总有东西可引用。`student-lecture`/`teacher-lecture` 两份提示词都补了对应说明和示例。剩下没做的（`wb_draw_chart`/`wb_draw_latex`/`wb_draw_table`/`wb_draw_code`/`wb_edit_code`，参数明显更复杂；`discussion`/`play_video` 架构上不适用——分别需要多智能体和真实视频素材，产品都没有）留给以后。这一批新增没有真实 LLM 验证过生成质量（Kimi 账号余额不足），只验证了 schema 校验与 assemble.ts 展开的正确性（`tests/lecture/action-coverage.test.ts`）。
6. **Ultra Interaction 组件的生成是非确定性的**：这是用户在恢复方案确认阶段已经明确知情接受的权衡——同一个 prompt 每次生成的 HTML 可能不同，和判题引擎「模型只出数据、执行走定死代码」的确定性哲学正好相反。已验证过组件能生成、能渲染、能响应动作，但没有做过「多次生成同一个知识点、比较组件质量稳定性」这类专项验证。
7. **教师端演示的具体教学建议措辞**（该强调哪几个易错点、节奏怎么安排）完全依赖模型当次生成的判断，没有额外的规则约束，质量随生成内容浮动。
8. ~~三个未被消费的 workspace 包仍在 `postinstall` 里构建~~ —— **P0 已删除**：`@openmaic/importer`（22,133 行）、`pptxgenjs`、`mathml2omml`，连同 vendor 同步脚本、构建阻断 assert 与 `transpilePackages` 配置。构建脚本的注释曾声称应用会在运行时从 `/vendor/maic-importer/index.js` 加载解析器，实测全仓无此引用——那段说明本身就是过期的。
9. **i18n 语言文件仍保留 9 个 locale**，其中 1404/1513 个 key 无引用（tts/pdf/image/video/agent/pbl/edit 等已删除功能的遗留）。按「只删完全无引用的」这条边界，i18n 系统本身是活的（11 个 importer），故保留；但 `/learn`、`/teach` 的文案是硬编码中文，语言切换实际只影响设置弹窗（P4 新增的 `settings.notWiredNotice` 一条已补齐九种 locale，属于「设置弹窗」范围内，不是这条缺口）。**P4 评估后决定不做**：`/learn`/`/teach` 及其十几个子组件（`KnowledgePointPage`、`ExplanationBlocks`、`ConceptCheck`、`PyodideRunner`、`AskModule`、`SlideTextEditor`、`TeachPreview`、`/teach/points`、`/teach/requests`……）硬编码的中文文案有几百处，逐条抽取工作量本身接近独立一个阶段，且抽出来的 9 种 locale 翻译质量无法逐个人工核对；产品定位是中文课堂工具，没有多语言使用的实际需求信号。只做一半（部分文件抽了、大部分没抽）比不做更差——语言切换会变成"导航是别的语言、正文还是中文"的半吊子状态，不比现状更好。留作纯记录，不排期。
10. ~~SettingsDialog 与 provider 注册表（约 4000 行）当前不生效：没有任何客户端发送 `x-model`/`x-api-key` 等请求头，模型永远来自服务端环境变量。教师在设置里换模型、点「测试连接」甚至会成功，然后生成时用的还是服务端配置——这是会主动误导人的假功能~~ —— **第一次修复（P4，选择「明示失效」这一支）**：`ProviderConfigPanel` 顶部加了一条常驻提示，明确写清楚这里选的模型/凭据不影响实际生成。**第二次修复（顶部快捷模型切换按钮这一轮，补上了"接请求头"这半）**：新增 `lib/client/model-headers.ts`（`getModelRequestHeaders()`），从设置 store 读当前选中的 provider/model，拼出 `x-model`/`x-api-key`/`x-base-url`/`x-provider-type`；三处会触发生成的客户端请求——`app/teach/client.tsx`（`/api/kp/generate`）、`app/learn/(sidebar)/ask/client.tsx`（`/api/learn/ask`）、`lib/code-judge/diagnose.ts`（`/api/code-diagnose`）——现在都带上这些头。讲解演示的三个子生成（student-lecture/teacher-lecture/互动组件）复用 `/api/kp/generate` 这一次请求里已经解析好的同一个模型对象，不需要单独接线。顶部新增的 `ModelQuickSwitcher`（`components/global-controls.tsx`）和设置弹窗共用同一个 `useSettingsStore` 的 `providerId`/`modelId`，两处切换互相同步。`ProviderConfigPanel` 的提示随之改写并改名为 `settings.modelRouteOverrideNotice`（九种 locale 都已更新）：现在说的是"这里选的模型会用于生成请求，但运维在服务端为某个阶段单独配置的 `MODEL_ROUTES` 仍然会覆盖这里的选择"——如实反映 `resolveModel` 一直就有的"阶段路由 > x-model > `DEFAULT_MODEL`"优先级，不是又一个假开关。
11. **判题结果是学生端自报的**：`code_solved` 取自客户端提交的 `verdict`，服务端不重判。与「学号不是防作弊机制」的定位一致，但意味着学情面板的「练习通过」列是自报值，不是服务端认定的。
12. **`listKpClassSummaries` 不按 `class_id` 过滤**，而同页的花名册计数按单班统计——只有一个班时无影响，出现第二个班时分母会不对。已记录，未修（产品目前只有一个班的概念）。
13. ~~可视化图示（`DiagramConfig`/`DiagramView`）不画连线：有真实的 BFS 分层布局和逐步揭示，但全文件没有任何 `<svg>`，节点关系靠底下一个文字列表表达~~ —— **P4 已修**：布局从 flexbox 换成固定网格（`lib/diagram/layout.ts`，拆成纯函数便于单测），每个节点有确定的像素坐标；节点上叠一层 `<svg>`，真的画线——同层级/回边用向右弧线（`start`→`check`→...→`check` 的循环回边不会穿过中间节点），跨层前向边直线连接，箭头用 SVG `marker`，有文字的边把 label 画在线中点。逐步揭示不再把未揭示的节点整个从布局里摘掉（那样每揭示一个都会重新居中、边也要跟着重算），而是保留网格位置、淡入——网格因此从头到尾稳定，边的坐标只算一次。已用真实浏览器截图验证（二分查找知识点的判定流程图，含一条回边）。`diagramType` 四种取值渲染仍然相同、`node.position` 仍被忽略——这两条不在本次修复范围内，`diagramType` 目前只是一个未使用的分类标签，`node.position` 从未被生成提示词要求过，永远是 `undefined`。
14. **Claude 视觉风格是方向性还原，不是像素级对照**——讲解演示的 UI（`LecturePlayer` 控制条、字幕卡片）复用的是同一套 `app/globals.css` token，没有单独针对新增 UI 再做一轮 claude.ai 逐像素比对。
15. **学生自带的题没有判题器可以验证**：内置编程练习安全，是因为 Pyodide 判题器才是正确性权威、LLM 只解释一个它推翻不了的结论。习题讲解里 **LLM 就是权威**，它会自信地答错，尤其在题目引用了图表而学生贴不进来时（没有上传通道）。缓解：题意复述放在最前面（读错题第一句就被抓到）、把握程度做成显眼横幅、固定免责行、给自检问题。**未缓解**：学生信了一个错误的完整解答并因此失分。
16. **「作业代做」只做可见不做阻断**：两层展开 + 记录「看了完整解答」并不能阻止学生用它写作业，只能让这件事在 `/teach/class/questions` 上可见（「只看讲解 N · 看了完整解答 M」+ 按人统计）。这是刻意选择——技术封锁只会把行为赶到教师完全看不见的聊天机器人里。残余风险：教师从不打开那一页，则风险为满。`EXPLAIN_ALLOW_SOLUTION=false` 是唯一的硬开关。
17. **学生侧 LLM 入口没有配额**：习题讲解移除了「必须先交一次失败代码」这个既有门槛——现在学生在输入框里打字就能花钱。本轮只做了入参长度上限、输出 token 上限、每题最多 4 轮，**没有**人均配额、没有限流，`data/usage/*.jsonl` 也仍不记录是谁调的。这是本轮明确记录的决定，不是遗漏。唯一的成本杠杆是 `MODEL_ROUTES` 把 `exercise-explain` 路由到便宜模型。
18. **点播的近义话题仍会漏**：归一化键 + 输入联想 + 教师合并能压低，但短于每次提交调一次 LLM 无法根治——而那正是要避免的成本。
19. **Kimi K3 是本项目从头到尾唯一实测过的思维链模型**——没有拿 DeepSeek 或非思维链模型交叉验证过生成质量/耗时差异。该账号目前余额不足，e2e 日志里的 `CodeDiagnose` 报错即来源于此（诊断是尽力而为，失败不影响判题结果，测试仍全绿）。

## 验证方式一览

| 项目 | 状态 |
|---|---|
| 判题确定性 | ✅ 已验证（同代码同用例多次运行结果一致） |
| 学生端合一页面 | ✅ 已验证（讲解演示/图示/概念检查/编程练习同页顺畅衔接） |
| 讲解演示真交互 | ✅ 已验证（翻页/高亮/激光笔/白板动作在浏览器里可见地触发，Playwright 截图逐步骤确认） |
| Ultra Interaction 组件 | ✅ 已验证（真实 LLM 生成的二分查找模拟器在沙箱 iframe 渲染并响应 `widget_highlight`） |
| 两套独立演示流程 | ✅ 已验证（教师端"学生演示/教师演示"标签页渲染的是两份不同的真实生成内容） |
| 教师发布 → 学生页面打通 | ✅ 已验证（真实生成 → 发布 → `/learn` 列表和详情页立即出现） |
| 教师端仅一个角色 | ✅ 已验证（grep 全仓确认无多角色课堂残留） |
| 无语音功能残留 | ✅ 已验证（含本轮新增的 `lib/lecture/*`/生成管线/prompt 模板，grep 确认干净） |
| LICENSE / 版权 | ✅ 完整保留 |
| Claude 视觉风格 | ⚠️ 方向性验证（见已知缺口 9） |
| LLM 生成内容质量 | ✅ 已用真实 Kimi K3 验证两轮（Phase 0-7 讲解文字稿 + R4 讲解演示/互动组件），共发现并修复 7 个真实 bug |
| 教师端生成后可编辑 | ✅ 已验证（改讲解文字/概念检查/测试用例后预览同步更新；编辑练习不打断已挂载的判题器） |
| 存储与容器部署 | ✅ 已验证（真实 `docker build` + 挂卷启动，发布一个知识点 → 重启容器 → 内容仍在） |
| 身份与学习记录 | ✅ 已验证（硬刷新/换设备后作答与代码回填；学生 B 看不到学生 A 的任何数据；花名册外学号被拒） |
| 学情面板 | ✅ 已验证（按题正确率与手工 SQL 一致；未开始的学生出现在名单里；CSV 含全员） |
| 离线提交缓冲 | ✅ 已验证（断网提交显示「未同步」，恢复后 30 秒内自动同步，且不产生重复行） |
| 会话不可伪造 | ✅ 已验证（用班级码手工签的 teacher token 被 `/teach` 与 `/api/kp/publish` 拒绝；README 配置真的会拦人；重启后密钥仍有效） |
| 角色隔离 | ✅ 已验证（学生会话访问四个运维接口全部 403；`verify-model` 传内网地址被 SSRF 守卫拦下） |
| 归档参与乐观锁 | ✅ 已验证（两个浏览器 context 复现"编辑器开着、另一人归档、旧标签页发布"的时序，确认收到 409 而非复活） |
| 生成任务卡死检测 | ✅ 已验证（手动插入卡死任务行，轮询在下一次 tick 内检测并自动清理为 `cancelled`） |

## 提交历史

每个阶段一个独立 commit：

```
90e5759 chore: unmodified OpenMAIC snapshot (MIT, THU-MAIC)
0ab528b chore: verify baseline install/build/dev, add .env.example
6d9bdc0 refactor: remove OpenMAIC's live-classroom generation/playback product surface
e794905 feat(code-judge): deterministic Python judge via Pyodide-in-worker
51240cc feat(code-judge): LLM-based failure diagnosis, advisory only
768048a feat(learn): assemble the unified student knowledge-point page
0d0ed1c feat(teach): single-agent authoring workspace, publish -> student page
7f6254f style: warm Claude-inspired theme (ivory + terracotta), not OpenMAIC's violet
        refactor: remove remaining voice/multi-modal server-side residue
        docs: delivery notes, rewrite README for MAGIC
        fix: three real bugs found by verifying against a real LLM (Kimi K3)
9f8b77c feat(lecture): restore ActionEngine + real PPT slide playback (Phase R1)
74df9bd feat(kp): wire LecturePlayer into the student page (Phase R2)
9cd595d feat(lecture): restore all four Ultra Interaction widget types (Phase R3)
75c28b2 feat(kp): multi-stage lecture generation pipeline + teacher preview toggle (Phase R4/R5)
ea5e82a feat(learn): full-screen module switcher instead of one scrolling page
5649b4c style(home): redesign landing page in Claude's visual language
3b15d7d docs: add PROJECT_OVERVIEW.md — what this project is and how it fits together
341b7ff chore: remove OpenMAIC-specific docs/resources with no MAGIC relevance
4014250 fix(server): distinguish insufficient-balance from real rate limits
4815667 fix: address findings from full-project security/quality audit
992fae2 feat: teacher-side content editing + frontend visual modernization
aa8ce32 refactor(P0): SQLite-backed store, container deployment, dead-code removal
2127038 feat(P1): student identity, durable learning records, class dashboard
e313b3c fix: security and correctness defects found auditing P0/P1
```

## 后续路线

审计阶段确定的分期计划（按「先让产品自洽，再让产品变大」排序）：

- ~~P2 · 内容闭环~~ **已完成**（`/teach/points` 知识点清单、`/teach?editId=` 重新编辑已发布内容、`/api/kp/generate` 生成前 id 查重、**幻灯片文字直接可编辑**且与讲解文本编辑器互斥）。见「已知缺口」2/3 与「P2」验证小节。
- ~~P3 · 生成任务化~~ **已完成**（后台任务 + 阶段性落库 + 轮询进度 + 取消；`callLLM` 接上重试并把校验错误回灌进 prompt）。见「已知缺口」4。
- **P4 · 质量补齐**（非试用准入项）：3/4 完成。~~`DiagramView` 补连线~~✅、~~扩展生成端的 action 覆盖面~~✅（7→10 种）、~~让 SettingsDialog 真正生效或明示失效~~✅（选了「明示失效」）。`/learn`/`/teach` 文案抽 i18n **评估后决定不做**——见「已知缺口」9。
