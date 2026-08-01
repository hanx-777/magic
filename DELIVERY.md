# MAGIC — 交付说明

本仓库由 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC)（MIT，版权归 THU-MAIC）复制、做减法、改造而来，目标是把它收敛成 MAGIC 的两大部分：**学生端知识点学习** 与 **教师端备课助手**。LICENSE 与版权声明原样保留。

这份文档覆盖两轮改造：Phase 0-7（第一轮，收敛为轻量滚动页面）和 Phase R1-R6（第二轮，按用户反馈恢复 OpenMAIC 的幻灯片演示/课堂动作/Ultra Interaction 交互层）。哪些是直接复用、哪些是提炼重建、哪些是新写，以及已知缺口——不夸大完成度，凡是没有真实验证过的地方都在下面明确标出。

## 两轮改造的关系（为什么会有 R1-R6）

Phase 0-7 把讲解内容做成了纯 markdown 文本块滚动页面。用户看完实际运行效果后指出：这样减掉了 OpenMAIC 真正有价值的交互层——幻灯片式演示引擎、课堂动作（高亮/揭示/画板）、Ultra Interaction 互动组件——不应该被当作"语音/多角色"的连带牺牲品一起删掉。Phase R1-R6 把这三块**按原样恢复**，但继续保持两条已确认的减法不变：语音（TTS/ASR）不恢复、多角色课堂收敛为单一"教学助理"。用户在恢复方案的两轮确认中都选择了更忠实原版的方案（真 PPT 画布而非步进式 markdown、恢复全部四种 Ultra Interaction 类型而非只做原生渲染的子集），并明确知情接受 Ultra Interaction 组件"LLM 现场生成一整份自包含 HTML、无固定渲染骨架"这个非确定性代价。

## 两大部分现状

**第一部分 · 学生端**：`/learn` 列出已发布知识点，`/learn/[kpId]` 是统一页面——**讲解演示**（真 PPT 画布，可翻页/播放，配高亮/激光笔/白板等课堂动作，单一讲解者，无语音——讲解以字幕卡片呈现；部分知识点还包含一页 Ultra Interaction 互动组件）→ 可视化图示 → 概念检查 → 编程练习，同一页面顺序呈现，不是分开的入口。已用真实浏览器（Playwright）验证：讲解演示的翻页/高亮/激光笔/白板动作确实在动（不是静态摆设）、Ultra Interaction 组件在沙箱 iframe 里渲染并响应 `widget_highlight` 等动作、答对/答错概念检查题都正确判分、提交代码触发判题、判题结果确定性、超时/无限循环能被正确终止且不影响后续提交。旧内容（`explanation: ExplanationBlock[]` markdown，无讲解演示）会自动降级为纯文字渲染，不会白屏。

**第二部分 · 教师端**：`/teach` 输入知识点 → 单一"教学辅助"角色生成讲解结构草稿 + **两套完全独立的讲解演示**（学生会看到的、和教师自己备课预演用的——教师版把常见误区/节奏建议直接做成幻灯片，学生端不会出现）→ 预览时可以在"学生演示 / 教师演示"两个标签页之间切换 → 确认发布 → 写入 `content/knowledge-points/<id>.json`，与 `/learn/[kpId]` 读取的是同一份文件。**已用真实 LLM 验证**（Kimi K3）：完整生成过多个知识点（"二叉树的中序遍历"“二分查找”等），其中"二分查找（含互动模拟组件）"的生成结果里包含一个 LLM 现场生成的二分查找模拟器（数组可视化 + 滑动条 + 单步比较按钮），在真实浏览器里渲染并可交互，零控制台错误。这一轮验证发现并修复了若干真实 bug（见下文）。

## 直接复用（未改动或仅补充类型）

- `lib/quiz/grading.ts` —— 确定性选择题判分（52 行纯函数），概念检查直接用它。
- `lib/types/widgets.ts` 的 `DiagramConfig`/`CodeTestCase` 形状 —— 复用类型定义，`CodeConfig.language` 收窄为仅 `'python'`（Ultra Interaction 相关的 `SimulationConfig`/`GameConfig`/`Visualization3DConfig`/`ProceduralSkillConfig` 在 R3 按原样恢复）。
- `lib/ai/*`（LLM Provider 抽象）+ `lib/server/{resolve-model,model-routes,api-response,llm-error-response}.ts` —— 多 Provider 框架、按 stage 路由模型、统一错误响应。
- `components/ui/*`（shadcn 组件）、`lib/i18n/*`、`lib/store/kv-persist.ts`（`@openmaic/storage` 的 KVStore 持久化）、`middleware.ts`（访问码门禁）。
- `packages/@openmaic/dsl` —— 保留原样，是 `QuizQuestion`/`Scene`/`Action`/`Slide`/`PPTElement` 等类型的来源，被大量引用，拆分成本远高于收益。
- `packages/@openmaic/renderer`（R3 起真正被消费）—— `SlideCanvas`/`SlideElement`/高亮-聚光灯-激光笔特效组件，props-only、零 Zustand 依赖，v1 范围本就是"只读画布"。Phase 0-7 曾经把它当作死代码保留在 `postinstall` 里但应用层无消费者；R1 起 `LecturePlayer` 开始真正 import 它，同一个包既渲染幻灯片也渲染白板（白板本质是另一张 `Slide`）。只排除了它的 `editing/` 子目录（v2 可编辑画布，本产品不需要）。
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
- `content/knowledge-points/binary-search{,-widget-demo}.json`（R4/R6）—— 两个真实经由生成管线跑出来、发布出来的知识点（"二分查找"、"二分查找（含互动模拟组件）"），后者的讲解演示里有一页真实 LLM 生成的可交互模拟器。作为端到端验证证据保留在仓库里。

## 判题确定性（硬性要求，已验证，Phase 0-7）

同一份代码、同一组测试用例，连续运行结果逐字节一致——每个测试用例在新的 Python 命名空间里执行（同一 worker 复用），执行前固定 `random.seed(0)`，输出比对只做一种归一化。已用真实浏览器重复提交同一份正确解法验证。

## 由真实 LLM 验证发现并修复的问题

### Phase 0-7（Kimi K3 首轮验证）

1. **思维链模型的输出预算问题**：`kimi-k3` 强制开启思维链、无法关闭，第一次生成时推理 token 吃掉了几乎全部输出预算，返回空字符串。修复：加尽力而为的关闭思维链配置，预算提到 16000/4000。
2. **中文知识点标题生成的 id 不可用**：无条件用正则 `slugify(topic)` 覆盖模型自己生成的 id，中文标题直接退化成时间戳。修复：优先信任模型自己给的 id。
3. **概念检查多选题的 HTML 嵌套 bug**：`<button>` 套 Radix `<Checkbox>`（本身渲染成 `<button>`），非法嵌套导致 hydration 失败。修复：多选框改成纯展示用的 `<span>`。
4. **kp-author 提示词缺一条关键约束**：模型说"辅助类已提供"但没把代码真的放进 `starterCode`，判题引擎没有预置环境导致 `NameError`。修复：提示词明确写清楚、给具体例子。

### Phase R1-R6（讲解演示恢复的真实 LLM 验证）

5. **`@openmaic/dsl` 的 `validateScene` 不认得 `interactive` 场景类型**：这是包自己文档写明的设计（`SceneContent` 契约只拥有 `'slide'`/`'quiz'`，app 专属的 `'interactive'`/`'pbl'` 要求"由消费方自己校验"）。R2 写 `lib/kp/schema.ts` 时把全部场景类型无条件委托给 `validateScene`，导致它把每一个生成出来的 Ultra Interaction 场景都当成"未知场景类型"拒绝掉，**静默丢弃**——用真实生成跑通之前完全没发现，因为手写 fixture 从没有走过 zod 校验这条路径。修复：按 `type` 分支，`slide`/`quiz` 才委托给 `validateScene`，`interactive` 自己做结构校验；补了回归测试。
6. **幻灯片元素数量上限设得太紧**：`simpleElementSchema` 数组上限原定 12，真实生成"二分查找"想画一个较长数组的每一格时超了限，被 zod 拒绝、整份讲解演示回退成空。修复：上限提到 24，同时在提示词里加一条"超过 20 个格子就别逐格穷举，挑关键位置讲清楚规律"的指导。
7. **教师端演示提示词的动作格式描述太模糊**：`student-lecture` 提示词给每种动作类型都写了完整 JSON 示例，`teacher-lecture` 提示词一开始只列了动作名字没给示例——真实生成时模型自己发明了字段名/`type` 取值，全部动作都没法通过校验，`teacherLecture` 连续两次生成都是空的。修复：给 `teacher-lecture` 提示词补上和 `student-lecture` 同等详细的 JSON 示例；顺手给生成管线加了失败时记录原始返回内容的日志（之前只能看到 ZodError，看不到模型到底说了什么，排查这个问题本身就多花了一轮真实调用）。

## 已知缺口

1. **判题只支持 Python**：`CodeConfig.language` 已收窄为字面量 `'python'`。
2. **教师端没有逐字段编辑 UI**：只有"生成 → 预览（学生/教师两个演示都能看）→ 重新生成 → 确认发布"，没有针对幻灯片/动作逐项的可视化编辑器（OpenMAIC 原版 `components/edit/` 那一整套 Pro 编辑模式没有恢复，只恢复了只读播放）。
3. **幻灯片生成的元素类型只覆盖 text/shape 两种**：`@openmaic/renderer`/`ActionEngine` 本身支持 image/line/chart/table/latex/video/code 等全部 PPTElement 类型（白板动作也支持这些），但生成提示词目前只教模型用 text/shape——这是为了控制生成复杂度和校验面做的 v1 范围收窄，不是渲染能力的缺口。
4. **Ultra Interaction 组件的生成是非确定性的**：这是用户在恢复方案确认阶段已经明确知情接受的权衡——同一个 prompt 每次生成的 HTML 可能不同，和判题引擎"模型只出数据、执行走定死代码"的确定性哲学正好相反。已验证过组件能生成、能渲染、能响应动作，但没有做过"多次生成同一个知识点、比较组件质量稳定性"这类专项验证。
5. **教师端演示的具体教学建议措辞**（该强调哪几个易错点、节奏怎么安排）完全依赖模型当次生成的判断，没有额外的规则约束，质量随生成内容浮动。
6. **`packages/@openmaic/importer`、`pptxgenjs`、`mathml2omml` 三个 workspace 包仍在 `postinstall` 里构建**，应用层无消费者（`@openmaic/renderer` 在 R1 起已经是真消费者，不在此列）。未摘除原因同前：牵动 `next.config.ts` 的 `transpilePackages` 与 vendor 同步脚本，风险与收益不对等。
7. **i18n 语言文件仍保留 9 个 locale**，其中已删除功能对应的 key（tts/pdf/image/video/agent 等）尚未清理。
8. **可视化图示（`DiagramConfig`/`DiagramView`）只支持 flowchart 类型的实际渲染验证**。
9. **Claude 视觉风格是方向性还原，不是像素级对照**——讲解演示的 UI（`LecturePlayer` 控制条、字幕卡片）复用的是同一套 `app/globals.css` token，没有单独针对新增 UI 再做一轮 claude.ai 逐像素比对。
10. **Kimi K3 是本项目从头到尾唯一实测过的思维链模型**，包括这一轮讲解演示生成——没有拿 DeepSeek 或非思维链模型交叉验证过生成质量/耗时差异。
11. **多阶段生成管线的耗时明显变长**：Phase 0-7 单次调用生成一个知识点约 100 秒；R4 起变成串行/并行混合的 3-5 次真实 LLM 调用（`kp-author` → 并行 `student-lecture`/`teacher-lecture` → 视情况再加一次互动组件生成），实测单次生成 2.5-5 分钟。`/teach` 目前只有一个"生成中…"状态，没有分阶段进度提示，长时间等待时体验上容易让人以为卡死了（虽然实际没有）。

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
```
