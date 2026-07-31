# MAGIC — 交付说明

本仓库由 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC)（MIT，版权归 THU-MAIC）复制、做减法、改造而来，目标是把它收敛成 MAGIC 的两大部分：**学生端知识点学习** 与 **教师端备课助手**。LICENSE 与版权声明原样保留。

这份文档是 Phase 7 的交付说明：哪些是直接复用、哪些是提炼重建、哪些是新写，以及已知缺口。不夸大完成度——凡是没有真实验证过的地方，都在下面明确标出。

## 两大部分现状

**第一部分 · 学生端**：`/learn` 列出已发布知识点，`/learn/[kpId]` 是统一页面——讲解 → 可视化图示 → 概念检查 → 编程练习，同一页面顺序呈现，不是分开的入口。已用真实浏览器（Playwright）验证：打开知识点、答对/答错概念检查题都正确判分、提交代码触发判题、判题结果确定性（同代码同用例连续运行结果逐字节一致）、超时/无限循环能被正确终止且不影响后续提交。

**第二部分 · 教师端**：`/teach` 输入知识点 → 单一"教学辅助"角色生成讲解结构草稿 → 预览（渲染的就是学生端会看到的同一个组件，不是仿制品）→ 确认发布 → 写入 `content/knowledge-points/<id>.json`，与 `/learn/[kpId]` 读取的是同一份文件。已验证：绕过 LLM 直接发布一份草稿后立即出现在 `/learn` 列表和详情页。**未验证**：真实 LLM 生成的内容质量——本次会话没有配置 `DEEPSEEK_API_KEY`（用户会另行提供），生成接口在无 key 时的失败路径已确认能优雅降级（返回清晰的 401 错误，不崩溃、不卡在 loading 状态），但生成出的讲解结构是否足够好，没有跑通过。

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

## 已知缺口

1. **生成内容质量未验证**：`/api/kp/generate` 和 `/api/code-diagnose` 的插件/校验/降级逻辑都验证过，但"LLM 生成的讲解结构好不好""诊断准不准"——没有配置 API key，跑不了。用户会提供 key 之后需要专门验证一轮。
2. **判题只支持 Python**：`CodeConfig.language` 已收窄为字面量 `'python'`，不再对外暗示支持 C++/Java。
3. **教师端没有逐字段编辑 UI**：只有"生成 → 预览 → 重新生成 → 确认发布"，没有针对每个字段的表单编辑器。原任务描述的动词是"确认发布"，不是"编辑每一处"，MVP 按此收窄。
4. **`packages/@openmaic/{importer,renderer}`、`pptxgenjs`、`mathml2omml` 四个 workspace 包仍在 `postinstall` 里构建**，但应用层已无消费者（belonged to 已删除的幻灯片编辑器）。未摘除的原因：牵动 `next.config.ts` 的 `transpilePackages` 与 vendor 同步脚本，风险与收益不对等，留作后续可选清理，不影响任何现有功能。
5. **i18n 语言文件仍保留 9 个 locale**，其中已删除功能对应的 key（tts/pdf/image/video/agent 等）尚未清理——`pnpm check:i18n-keys` 校验的是"9 个文件 key 集合一致"，不是"key 都还有用"，所以这些死 key 不会导致校验失败，但也没有被清干净。
6. **可视化图示只支持 flowchart 类型的实际渲染验证**（`DiagramView.tsx` 支持 mindmap/hierarchy/system 四种 diagramType，但 BFS 分层布局对复杂图的效果没有逐一验证，只验证了"两个栈实现队列"用到的 flowchart）。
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
| LLM 生成内容质量 | ❌ 未验证（无 API key，等待用户提供后需专门验证） |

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
```
