# MAGIC

数据结构与算法课程的可验证编程学习平台——每一次提交都被真实执行验证，每一次报错都被诊断到具体知识点。

[English](./README.md)

想了解「这个项目到底是什么、各部分怎么串起来」，看 [PROJECT_OVERVIEW.md](./PROJECT_OVERVIEW.md)；想了解「哪些是复用、哪些是新写、还有哪些已知缺口」，看 [DELIVERY.md](./DELIVERY.md)；想了解「相对参赛计划书还差什么、对外怎么讲」，看 [COMPETITION_ALIGNMENT.md](./COMPETITION_ALIGNMENT.md) / [COMPETITION_PITCH.md](./COMPETITION_PITCH.md)。

## 这是什么

MAGIC 由两大部分组成：

1. **学生端 —— 知识点学习与习题讲解**：`/learn` 列出已发布的知识点，`/learn/[kpId]` 是统一页面——真 PPT 讲解演示（可翻页/播放，配高亮、激光笔、白板等课堂动作，单一讲解者，无语音——讲解以字幕形式呈现）→ 可视化图示 → 概念检查 → 编程练习，在同一页面顺序呈现。部分知识点的讲解演示里还包含一页 Ultra Interaction 互动组件（模拟/游戏/3D/程序性技能，LLM 现场生成的自包含可交互页面，跑在沙箱 iframe 里）。学生提交的 Python 代码在浏览器里真实执行（Pyodide + Web Worker），判题结果是确定性的：同一份代码、同一组测试用例，多次运行结果逐字节一致。
2. **教师端 —— 知识点解析，辅助教学**：`/teach` 让教师输入一个知识点，单一"教学辅助"AI 角色生成讲解结构、示例、常见误区、编程练习草稿，以及**两套完全独立的演示**——学生会看到的演示，和教师自己备课/预演用的演示（把常见误区、节奏建议直接做成幻灯片，学生端不会出现）。教师可以在预览里切换"学生演示 / 教师演示"两个标签页，确认后发布——发布的内容立即出现在学生端对应的知识点页面。

本仓库由 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC)（MIT License，版权归 THU-MAIC）复制、做减法、改造而来。第一轮改造复用了它已验证的浏览器端代码执行技术方案（Pyodide/WASM）、多 LLM Provider 抽象、以及部分 UI 基础组件，删除了语音（TTS/ASR）、PBL、视频导出、图像生成、文档解析、多智能体课堂角色等。用户反馈第一轮减法把 OpenMAIC 真正有价值的交互层也一并减掉了——幻灯片演示引擎、课堂动作（高亮/揭示/画板）、Ultra Interaction 互动组件——于是第二轮改造把这三块**按原样恢复**（复用 `@openmaic/renderer` 的真实 PPT 画布，恢复全部四种互动组件类型），但继续保持语音不恢复、多角色收敛为单一"教学助理"，并让学生端和教师端各自拥有独立的演示流程。详见 [DELIVERY.md](./DELIVERY.md)（哪些直接复用、哪些提炼重建、哪些新写、已知缺口）。

LICENSE 与版权声明完整保留（MIT，Copyright THU-MAIC）。

## 快速开始

```bash
git clone <this-repo>
cd <this-repo>
corepack enable pnpm   # 如果本机没有 pnpm
pnpm install           # 会顺带构建 3 个 workspace 包（@openmaic/dsl、storage、renderer）
cp .env.example .env.local
```

编辑 `.env.local`，填入至少一个 LLM Provider 的 API Key。默认 Provider 是 DeepSeek：

```env
DEEPSEEK_API_KEY=sk-...
DEFAULT_MODEL=deepseek:deepseek-v4-pro
```

也支持其它 OpenAI 兼容服务商（OpenAI、Anthropic、Google、Qwen、GLM、Ollama 等），见 `lib/ai/providers.ts`。

```bash
pnpm dev
```

打开 `http://localhost:3000`，进入"学生端：知识点学习"或"教师端：备课助手"。

## 身份与班级

系统有两种角色，用两个不同的进入码区分（见 `middleware.ts`、`lib/auth/session.ts`）：

| 变量 | 作用 |
|---|---|
| `TEACHER_CODE` | 开启 `/teach`（备课/发布）、`/teach/roster`（花名册）、`/teach/class`（学情） |
| `CLASS_CODE` | 开启 `/learn`；学生还需输入**学号**，且该学号必须已在花名册里 |
| `SESSION_SECRET` | 可选。签名会话 Cookie；不设时首次启动自动生成并存入数据库 |

只设 `TEACHER_CODE` 和 `CLASS_CODE` 就够了——签名密钥会在首次启动时随机生成并存进数据库，学生无从读取。它**绝不会**由任何人输入的码派生：曾经密钥就等于班级码，任何学生都能给自己签一个教师会话。

**一个都不设 = 完全不设防**，任何能访问到地址的人都能触发 LLM 生成（每次真实花费）并覆盖知识点。此时页面顶部会常驻警示横幅，本地开发可以不设。

流程：教师用 `TEACHER_CODE` 进入 → `/teach/roster` 粘贴「学号,姓名」导入花名册 → 学生用 `CLASS_CODE` + 自己的学号进入。不在花名册上的学号会被拒绝（不允许自助注册，否则一个笔误就会污染班级数据）。重复导入不会产生重复学生，只更新姓名，已有答题和提交记录保持不变。移除学生是**停用**而不是删除：停用后不能再登录，但已交的作业仍保留在学情里，且可以恢复。

**学号不是防作弊机制**：它不是秘密，同学之间可以互相冒用。它只用于把一个班里配合使用的学生的作业区分并归属到人。不要在没有旁证的情况下把这些记录当作作者归属的证据来打分。

## 学生自带题目与点播

学生不再只能学老师预先发布的内容：

- **习题讲解**（`/learn/ask`）：学生把自己卡住的题（作业、考题）贴进来。**第一层**给题意复述、考点、思路、分步做法与自检问题，**不给最终答案**；想不出来时可以单独点一次「看完整解答」拿到完整过程。两层是服务端强制的，不是前端折叠。每条提问都会保存，学生能回看，老师也能看到。
- **知识点点播**（`/learn` 页内）：学生提交「我想学 X」，同一话题会自动合并成一行并累计人数（一人一票），老师在 `/teach/requests` 按想学人数排序处理，点「生成并发布」即预填走现有生成流程，发布后该条自动标记为已发布，学生端出现「去学习」。

两个功能在**一个知识点都没有**时就能用——那正是新班级开课时的状态。

### 两点必须说清楚

- **AI 讲解可能出错。** 自带的题没有判题器可以验证（内置编程练习有）。讲解会显示把握程度，低把握时会提示务必和老师或标准答案核对。
- **「看完整解答」是被记录的。** 教师端 `/teach/class/questions` 会显示「只看讲解 N · 看了完整解答 M」以及按人统计。这不是技术封锁——封锁只会把行为赶到老师完全看不见的聊天机器人里——而是让它可见。想彻底关闭这一层，设 `EXPLAIN_ALLOW_SOLUTION=false`。

## 学情

学生的每一次概念检查作答和每一次代码提交都会入库（`data/magic.db`），刷新、换设备、关掉浏览器都不会丢；重新进入知识点页面会回填上次的作答与代码。提交失败时会先存在本地并显示「未同步」角标，网络恢复后自动重试。

教师端 `/teach/class` 能看到：每个知识点的进入人数/看过讲解/概念检查均分/练习通过人数；点进某个知识点还能看到**按题的正确率与每个选项的选择分布**（直接指向下一节课要重讲什么）、**含未开始学生在内**的全员名单、以及按时间倒序的代码提交流（可展开看代码）。右上角可导出 CSV。

## 部署

MAGIC 以**单进程 Node 容器 + 一块持久卷**的形式部署，不是 serverless。这是架构选择而非打包细节：知识点存在 SQLite 里（需要可写磁盘），而一次内容生成要跑 2.5–5 分钟（超过 serverless 函数的执行上限）。

```bash
docker build -t magic .
docker volume create magic-data
docker run -d -p 3000:3000 \
  -v magic-data:/data \
  -e DEEPSEEK_API_KEY=sk-... \
  -e DEFAULT_MODEL=deepseek:deepseek-v4-pro \
  -e TEACHER_CODE=教师码 \
  -e CLASS_CODE=班级码 \
  magic
```

**必须挂载 `/data`**，否则每次重启都会退回到仓库里的种子内容，教师发布的一切丢失。数据库路径由 `MAGIC_DB_PATH` 控制（容器内默认 `/data/magic.db`，本地开发默认 `./data/magic.db`）。

`content/knowledge-points/*.json` 的角色是**启动种子 + 导出目标**：首次启动时，库里不存在的 id 会被导入；之后数据库是唯一真源，仓库里的 JSON 不会再覆盖它。

## 目录结构（与产品相关的部分）

```
app/enter/             进入页（教师码 / 班级码+学号）
app/learn/             学生端路由（卡片列表 + 全屏模块切换详情页）
app/teach/             教师端路由（生成/预览/编辑/发布）
app/teach/roster/      花名册导入与停用/恢复
app/teach/class/       学情总表 + 单知识点学情
app/api/auth/          登录/当前会话/登出
app/api/kp/            知识点生成/发布 API
app/api/progress/      学习记录写入与回填
app/api/roster/        花名册 API
app/api/class/         学情 CSV 导出
app/api/code-diagnose  判题失败诊断 API
components/knowledge/  学生页面渲染组件（讲解/图示/概念检查 + 各类编辑器）
components/lecture/    讲解演示播放器（PPT 画布 + 课堂动作 + 互动组件）
components/teach/      教师端预览（学生演示/教师演示切换、教师笔记编辑）
components/code-judge/ 判题 UI（语法高亮编辑器 + 练习编辑面板）
lib/auth/              会话签发/验签、签名密钥解析
lib/db/                SQLite 连接与顺序迁移
lib/kp/                知识点数据模型（zod 校验 + 库存储/版本/归档）
lib/students/          花名册
lib/progress/          学习记录与班级统计
lib/lecture/           讲解演示引擎（动作执行器/播放状态机/生成管线）
lib/code-judge/        判题引擎（协议/归一化/运行时/诊断）
lib/ai/, lib/server/   多 LLM Provider 抽象（复用自 OpenMAIC）
public/pyodide-worker.js  判题执行环境（Web Worker）
content/knowledge-points/ 知识点种子内容（启动导入 + 导出目标）
data/magic.db          运行时数据库（gitignored，容器里挂在持久卷上）
instrumentation.ts     启动钩子：把会话密钥注入进程环境供 Edge middleware 使用
packages/@openmaic/renderer  真 PPT 画布渲染（复用自 OpenMAIC，本 fork 只保留只读画布）
packages/@openmaic/dsl       幻灯片/动作类型契约（复用自 OpenMAIC）
```

## 测试

```bash
pnpm test        # 单元测试（vitest）
pnpm test:e2e     # 端到端测试（playwright，需要先 npx playwright install chromium）
pnpm lint
pnpm build
```

## 授权

MIT License，Copyright (c) 2026 THU-MAIC。见 [LICENSE](./LICENSE)。
