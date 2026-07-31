# MAGIC — 交付说明

本仓库由 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC)（MIT，版权归 THU-MAIC）复制、做减法、改造而来，目标是把它收敛成 MAGIC 的两大部分：**学生端知识点学习** 与 **教师端备课助手**。LICENSE 与版权声明原样保留。

这份文档是 Phase 7 的交付说明：哪些是直接复用、哪些是提炼重建、哪些是新写，以及已知缺口。不夸大完成度——凡是没有真实验证过的地方，都在下面明确标出。

## 两大部分现状

**第一部分 · 学生端**：`/learn` 列出已发布知识点，`/learn/[kpId]` 是统一页面——讲解 → 可视化图示 → 概念检查 → 编程练习，同一页面顺序呈现，不是分开的入口。已用真实浏览器（Playwright）验证：打开知识点、答对/答错概念检查题都正确判分、提交代码触发判题、判题结果确定性（同代码同用例连续运行结果逐字节一致）、超时/无限循环能被正确终止且不影响后续提交。

**第二部分 · 教师端**：`/teach` 输入知识点 → 单一"教学辅助"角色生成讲解结构草稿 → 预览（渲染的就是学生端会看到的同一个组件，不是仿制品）→ 确认发布 → 写入 `content/knowledge-points/<id>.json`，与 `/learn/[kpId]` 读取的是同一份文件。已验证：绕过 LLM 直接发布一份草稿后立即出现在 `/learn` 列表和详情页。**已用真实 LLM 验证**（用户提供 Kimi/Moonshot key 后）：用 `kimi-k3` 完整生成过一个知识点（"二叉树的中序遍历"），内容质量本身达到可用水准（讲解准确、手动模拟示例正确、误区提醒切题、概念检查题设计合理）。这一轮验证发现并修复了三个真实 bug（见下文"由真实 LLM 验证发现并修复的问题"），修复后重新生成、发布、跑判题，讲解、概念检查（含多选题）、编程练习全部正常工作，LLM 自己写的参考解法通过了它自己出的全部 4 个测试用例（含隐藏用例）。

## 直接复用（未改动或仅补充类型）

- `lib/quiz/grading.ts` —— 确定性选择题判分（52 行纯函数），概念检查直接用它。
- `lib/types/widgets.ts` 的 `DiagramConfig`/`CodeTestCase` 形状 —— 复用类型定义，`CodeConfig.language` 收窄为仅 `'python'`。
- `lib/ai/*`（LLM Provider 抽象）+ `lib/server/{resolve-model,model-routes,api-response,llm-error-response}.ts` —— 多 Provider 框架、按 stage 路由模型、统一错误响应，默认指向 DeepSeek。
- `components/ui/*`（shadcn 组件）、`lib/i18n/*`、`lib/store/kv-persist.ts`（`@openmaic/storage` 的 KVStore 持久化）、`middleware.ts`（访问码门禁）。
- `packages/@openmaic/dsl` —— 保留原样，是 `QuizQuestion` 类型的来源，被 167 处引用，拆分成本远高于收益。

## 提炼重建（技术方案来自 OpenMAIC，代码全新）

- **判题引擎**（`lib/code-judge/*` + `public/pyodide-worker.js`）：OpenMAIC 原方案是"LLM 现场生成整份自包含 HTML"，不确定性，不适合判题。改为 LLM 只产出结构化题目数据，执行与判定走写死的确定性代码。执行环境从"沙箱 iframe"改为"Web Worker"——这是一次架构修正：`worker.terminate()` 是浏览器里唯一能可靠掐断死循环的手段，而销毁 iframe 会连带丢弃刚下载好的 10MB Pyodide 运行时。Pyodide 的 `import sys; import io; sys.stdout = io.StringIO()` + `runPythonAsync` 用法照搬自 OpenMAIC 已删除的 `code-content/system.md` 提示词模板。
- **教师端 Agent 编排**：OpenMAIC 原方案是 LangGraph + 6 个角色的多智能体课堂编排。收敛为 1 个"教学辅助"角色，且完全不用 LangGraph——单角色场景下走一次 `callLLM` + JSON 校验（`jsonrepair` + zod）就够了，不需要图编排。`postMessage` 高亮/标注协议原计划复用于教师预览，但由于学生页面最终是纯 React（无 iframe 边界），这条协议已无跨边界通信的必要，预览改为直接渲染同一个 `KnowledgePointPage` 组件——比重新发明一套通信协议更简单，也更准确。

## 新写

- `lib/kp/*`（`types.ts`/`schema.ts`/`store.ts`）—— 知识点数据模型：一份 JSON 同时驱动学生页面和教师发布物。zod 校验，文件系统存储（`content/knowledge-points/*.json`）。
- `lib/code-judge/{protocol,normalize,runner,diagnose}.ts` —— 判题生命周期管理（spawn/terminate/超时/respawn）、输出归一化（唯一允许"模糊"的地方）、失败诊断（一次 LLM 调用，只解释不改判）。
- `components/knowledge/*` —— `ExplanationBlocks`（markdown 讲解）、`DiagramView`（原生 React 渲染流程图，非 LLM 生成 HTML）、`ConceptCheck`（轻量概念检查，无持久化）、`KnowledgePointPage`（四段式组合）。
- `components/code-judge/PyodideRunner.tsx` —— 判题 UI（纯 textarea 编辑器，本仓库没有 CodeMirror/Monaco 依赖，MVP 用 textarea 足够，升级是后续可选项）。
- `app/learn/*`、`app/teach/*`、`app/api/{code-diagnose,kp/generate,kp/publish}/*` —— 全部路由与 API。
- `content/knowledge-points/two-stack-queue.json` —— 第一个真实发布的知识点（"两个栈实现队列"），手写内容。`magic/skills/computer_science/knowledge_base/` 里没有这个知识点的现成内容，只有题库里一行题干，讲解、图示、概念检查题、测试用例、参考解法都是本次新写。

## 判题确定性（硬性要求，已验证）

同一份代码、同一组测试用例，连续运行结果逐字节一致——每个测试用例在**新的 Python 命名空间**里执行（同一 worker 复用，不重新加载 Pyodide），执行前固定 `random.seed(0)`，输出比对只做一种归一化（统一换行符、去尾空白、去尾空行），不做任何模糊匹配。已用真实浏览器重复提交同一份正确解法验证。

## 由真实 LLM 验证发现并修复的问题

用户提供 Kimi API key 后做的专项验证——不是走查代码，是真的生成、发布、跑判题——发现了三个只有真实调用才能暴露的 bug，已全部修复并重新验证通过：

1. **思维链模型的输出预算问题**：`kimi-k3` 是强制开启思维链的模型（`thinking.toggleable: false`），无法关闭。第一次生成时，`maxOutputTokens: 4096` 的预算被推理 token 吃掉了 4093 个，只剩 3 个 token 给实际答案，导致返回空字符串、JSON 解析失败——这不是猜测，是从 `data/usage/*.jsonl` 的真实用量记录里直接读出来的（`outputTokens:4096, reasoningTokens:4093`）。修复：两个路由（`kp/generate`、`code-diagnose`）都加上尽力而为的关闭思维链配置，并把预算分别提到 16000 / 4000 作为安全余量。
2. **中文知识点标题生成的 id 不可用**：`/api/kp/generate` 之前无条件用自己的 `slugify(topic)` 覆盖模型自己生成的 id——但正则式 slugify 处理不了中文，"二叉树的中序遍历"这种全中文标题会直接退化成时间戳 `kp-1785...`。而 prompt 里本来就要求模型自己翻译生成一个英文 slug，这是 LLM 擅长、正则做不到的事。修复：改为优先信任模型自己给的 id（校验格式后），只有缺失或格式不对时才退回 slugify/时间戳。
3. **概念检查多选题的 HTML 嵌套 bug**：`ConceptCheck.tsx` 里每个选项是一个可点击的 `<button>`，多选题选项内部还塞了一个 shadcn 的 `<Checkbox>`——而 Radix 的 Checkbox 本身渲染成 `<button role="checkbox">`，button 套 button 是非法 HTML，导致 React hydration 失败、每次概念检查都要整棵树重新客户端渲染一次。这个 bug 一直没被发现，是因为手写的"两个栈实现队列"内容只用了单选题；这次 Kimi 生成的内容里有一道多选题，第一次真正触发了这条渲染路径。修复：多选框改成纯展示用的方块（点击逻辑本来就在外层 button 上，Checkbox 自身的交互性从来没被用到）。
4. **kp-author 提示词缺一条关键约束**：模型在练习描述里写"TreeNode 类已提供，无需重新定义"，但从没把 TreeNode 的代码真的放进 `starterCode`——而判题引擎没有"预置环境"这个概念（不像 LeetCode），只会执行 `starterCode` 和 `testCases[].input`，于是全部测试用例都因为 `NameError: name 'TreeNode' is not defined` 而失败。修复：在提示词里明确写清楚判题引擎没有预置环境，辅助类必须完整写进 `starterCode`，并给了一个具体例子。

## 已知缺口

1. **判题只支持 Python**：`CodeConfig.language` 已收窄为字面量 `'python'`，不再对外暗示支持 C++/Java。
2. **教师端没有逐字段编辑 UI**：只有"生成 → 预览 → 重新生成 → 确认发布"，没有针对每个字段的表单编辑器。原任务描述的动词是"确认发布"，不是"编辑每一处"，MVP 按此收窄。
3. **`packages/@openmaic/{importer,renderer}`、`pptxgenjs`、`mathml2omml` 四个 workspace 包仍在 `postinstall` 里构建**，但应用层已无消费者（belonged to 已删除的幻灯片编辑器）。未摘除的原因：牵动 `next.config.ts` 的 `transpilePackages` 与 vendor 同步脚本，风险与收益不对等，留作后续可选清理，不影响任何现有功能。
4. **i18n 语言文件仍保留 9 个 locale**，其中已删除功能对应的 key（tts/pdf/image/video/agent 等）尚未清理——`pnpm check:i18n-keys` 校验的是"9 个文件 key 集合一致"，不是"key 都还有用"，所以这些死 key 不会导致校验失败，但也没有被清干净。
5. **可视化图示只支持 flowchart 类型的实际渲染验证**（`DiagramView.tsx` 支持 mindmap/hierarchy/system 四种 diagramType，但 BFS 分层布局对复杂图的效果没有逐一验证，只验证了两个真实知识点都用到的 flowchart）。
6. **只用一个思维链模型（Kimi K3）验证过真实生成**：修复后没有再拿 DeepSeek 或非思维链模型交叉验证——理论上 `{mode:'disabled', enabled:false}` 对可关闭思维链的模型应该更省 token、更快，但没有实测确认。
7. **Claude 视觉风格是方向性还原，不是像素级对照**：本次会话没有可用的浏览器工具截图对比 claude.ai 真实界面（Chrome 插件被拒绝，WebFetch 对 claude.ai 返回 403 且即便成功也会把 CSS 转成纯文字）。色值基于对 Claude 设计语言的既有认知，已用 Playwright 截图验证暖色调、克制强调色、深色模式保暖等方向性要求，但不是逐像素对照的结果。

## 验证方式一览

| 项目 | 状态 |
|---|---|
| 判题确定性 | ✅ 已验证（同代码同用例多次运行结果一致） |
| 学生端合一页面 | ✅ 已验证（讲解/概念检查/编程练习同页顺畅衔接） |
| 教师发布 → 学生页面打通 | ✅ 已验证（绕过 LLM 直接发布一份草稿，立即出现在 /learn） |
| 教师端仅一个角色 | ✅ 已验证（grep 全仓确认无多角色课堂残留） |
| 无语音功能残留 | ✅ 已验证（Phase 7 补删了 provider-config.ts 里遗留的 TTS/ASR 服务端脚手架） |
| LICENSE / 版权 | ✅ 完整保留 |
| Claude 视觉风格 | ⚠️ 方向性验证（见已知缺口 7） |
| LLM 生成内容质量 | ✅ 已用真实 Kimi K3 验证（发现并修复 3 个真实 bug，见上文） |

## 提交历史

每个阶段一个独立 commit，删除与新增分开提交：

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
```
