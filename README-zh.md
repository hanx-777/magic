# MAGIC

数据结构与算法课程的可验证编程学习平台——每一次提交都被真实执行验证，每一次报错都被诊断到具体知识点。

本项目文档先只维护中文版。根目录 [README.md](./README.md) 只是中文文档入口，避免中英文说明长期不同步。

想了解「这个项目到底是什么、各部分怎么串起来」，看 [PROJECT_OVERVIEW.md](./PROJECT_OVERVIEW.md)；想了解「哪些是复用、哪些是新写、还有哪些已知缺口」，看 [DELIVERY.md](./DELIVERY.md)；想了解「相对参赛计划书还差什么、对外怎么讲」，看 [COMPETITION_ALIGNMENT.md](./COMPETITION_ALIGNMENT.md) / [COMPETITION_PITCH.md](./COMPETITION_PITCH.md)。

## 产品截图导览

先看一眼产品主流程，再往下读配置和架构会更容易对上号。

| 入口与学生学习 | 互动讲解与代码运行 |
|---|---|
| ![身份入口与记住登录](./docs/assets/screenshots/00-enter.png)<br>身份入口支持学生/教师切换，学生侧填写班级码、学号并可记住登录。 | ![知识点讲解与互动演示](./docs/assets/screenshots/02-knowledge-lecture.png)<br>知识点页把讲解演示、可视化流程、概念检查和编程练习放在同一个学习工作台。 |
| ![学生端知识点首页](./docs/assets/screenshots/01-learn-home.png)<br>学生首页展示已发布知识点，也能提交“我想学”的点播请求。 | ![Python 代码运行与用例反馈](./docs/assets/screenshots/03-code-runner.png)<br>内置编程练习在浏览器 Pyodide 中运行，给出用例级反馈，适合即时练习与调试。 |

| 自带题目入口 | 教师备课与学情 |
|---|---|
| ![学生自带题目讲解入口](./docs/assets/screenshots/04-exercise-ask.png)<br>学生可以贴题面、上传截图、补充已有思路或已有代码，让 Agent 编排讲解流程。 | ![教师端知识点生成入口](./docs/assets/screenshots/05-teach-generate.png)<br>教师输入知识点后生成讲解结构、示例、常见误区和编程练习草稿。 |
| ![教师端班级学情](./docs/assets/screenshots/06-teach-class.png)<br>教师端按知识点查看进入、讲解、概念检查和练习进展。 | ![学生自带题目的教师洞察](./docs/assets/screenshots/07-teach-questions.png)<br>学生自带题目会进入教师洞察页，用于观察班级困惑和点播需求。 |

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

## 首次体验路线

1. 访问 `/enter`，用教师码或班级码进入。学生入口需要班级码、学号和可选姓名，勾选“记住登录”后会保留 30 天会话。
2. 进入 `/learn`，点一个知识点卡片开始学习；如果暂时没有想学的内容，可以在首页底部提交“我想学”的点播请求。
3. 在 `/learn/[kpId]` 里依次体验讲解演示、可视化流程、概念检查和编程练习；代码练习会在本地 Pyodide 中运行并展示用例反馈。
4. 进入 `/learn/ask`，贴入自己卡住的题目，必要时上传截图、补充已有思路或已有代码，Agent 会按题型编排讲解、演算、动画或代码运行步骤。
5. 教师进入 `/teach` 生成并发布知识点，再到 `/teach/class` 查看班级学情，到 `/teach/class/questions` 查看学生自带题目的提问流和困惑方向。

## 身份与班级

系统有两种角色，用两个不同的进入码区分（见 `middleware.ts`、`lib/auth/session.ts`）：

| 变量 | 作用 |
|---|---|
| `TEACHER_CODE` | 开启 `/teach`（备课/发布）、`/teach/roster`（花名册）、`/teach/class`（学情） |
| `CLASS_CODE` | 开启 `/learn`；学生还需输入**学号**，且该学号必须已在花名册里 |
| `SESSION_SECRET` | 配置任一进入码时必填。签名会话 Cookie，必须跨重启和迁移保持稳定 |

签名密钥**绝不能**由任何人输入的码派生：曾经密钥就等于班级码，任何学生都能给自己签一个教师会话。现在只要配置了 `TEACHER_CODE`、`CLASS_CODE` 或旧的 `ACCESS_CODE`，就必须显式设置 `SESSION_SECRET`。如果旧设备数据库里已有历史签名密钥，运行 `pnpm auth:secret` 会优先导出它；没有时会生成一个新密钥并打印可直接写入 `.env.local` 的配置行。

**一个都不设 = 完全不设防**，任何能访问到地址的人都能触发 LLM 生成（每次真实花费）并覆盖知识点。此时页面顶部会常驻警示横幅，本地开发可以不设。

流程：教师用 `TEACHER_CODE` 进入 → `/teach/roster` 粘贴「学号,姓名」导入花名册 → 学生用 `CLASS_CODE` + 自己的学号进入。不在花名册上的学号会被拒绝（不允许自助注册，否则一个笔误就会污染班级数据）。重复导入不会产生重复学生，只更新姓名，已有答题和提交记录保持不变。移除学生是**停用**而不是删除：停用后不能再登录，但已交的作业仍保留在学情里，且可以恢复。

**学号不是防作弊机制**：它不是秘密，同学之间可以互相冒用。它只用于把一个班里配合使用的学生的作业区分并归属到人。不要在没有旁证的情况下把这些记录当作作者归属的证据来打分。

## 学生自带题目与点播

学生不再只能学老师预先发布的内容：

- **习题讲解**（`/learn/ask`）：学生把自己卡住的计算机学科题目贴进来，也可以上传截图、补充已有思路或已有代码。Agent 会先识别题型和缺失条件，再从题意拆解、概念检查、公式演算、算法状态动画、Python 代码跟踪、Python 运行、分层提示、结果验证和学习回顾中动态编排步骤。首轮讲解不直接给完整答案；完整答案通过独立请求获取，并会记录在学习事件里。
- **知识点点播**（`/learn` 页内）：学生提交「我想学 X」，同一话题会自动合并成一行并累计人数（一人一票），老师在 `/teach/requests` 按想学人数排序处理，点「生成并发布」即预填走现有生成流程，发布后该条自动标记为已发布，学生端出现「去学习」。

两个功能在**一个知识点都没有**时就能用——那正是新班级开课时的状态。

### 两点必须说清楚

- **AI 讲解可能出错。** 自带题目的浏览器代码运行和公开用例反馈只代表本地验证结果，不是可信服务端判题，也不用于正式评分。低把握内容仍应和老师或标准答案核对。
- **提示、运行和答案揭示会被记录。** 教师端 `/teach/class/questions` 不再把客户端通过说成“独立解出”，而是用于观察答案前本地通过、流程完成、提示使用和常见卡点。这不是技术封锁——封锁只会把行为赶到老师完全看不见的聊天机器人里——而是让学习过程可见。想彻底关闭完整答案这一层，设 `EXPLAIN_ALLOW_SOLUTION=false`。

## 学情

学生的每一次概念检查作答和每一次代码提交都会入库（`data/magic.db`），刷新、换设备、关掉浏览器都不会丢；重新进入知识点页面会回填上次的作答与代码。提交失败时会先存在本地并显示「未同步」角标，网络恢复后自动重试。

教师端 `/teach/class` 能看到：每个知识点的进入人数/看过讲解/概念检查均分/练习通过人数；点进某个知识点还能看到**按题的正确率与每个选项的选择分布**（直接指向下一节课要重讲什么）、**含未开始学生在内**的全员名单、以及按时间倒序的代码提交流（可展开看代码）。右上角可导出 CSV。自带题目洞察页则关注答案前本地通过率、流程完成率、平均提示层数、完整答案查看率、常见错误类型和高频困难知识点。

## 换设备与迁移

迁移时要分清三类东西：

| 内容 | 是否进 Git | 迁移方式 |
|---|---:|---|
| 项目源码、文档截图、知识点种子 JSON | 是 | `git clone` 或 `git pull` |
| `.env.local` 里的 API Key、进入码、模型配置 | 否 | 从旧设备安全复制，或在新设备重新创建 |
| 运行时数据：班级、学生、发布后的知识点、学习记录、自带题目、上传截图索引 | 否 | 复制 `data/` 目录，或备份/恢复 Docker volume |

### 新设备从零跑起来

```bash
git clone <this-repo>
cd <this-repo>
corepack enable pnpm
pnpm install
cp .env.example .env.local
```

编辑 `.env.local`，至少填：

```env
DEEPSEEK_API_KEY=sk-...
DEFAULT_MODEL=deepseek:deepseek-v4-pro
TEACHER_CODE=teacher-code
CLASS_CODE=class-code
SESSION_SECRET=<run-pnpm-auth-secret>
```

可以直接运行下面的命令生成或导出密钥：

```bash
pnpm auth:secret
```

然后运行：

```bash
pnpm dev
```

打开 `http://localhost:3000`。如果只是迁移代码、不迁移旧数据，到这里就够了；系统会用仓库里的 `content/knowledge-points/*.json` 作为启动种子重新建库。

### 迁移本地运行数据

如果要把旧设备上的班级、学情、已发布知识点、自带题目历史一起带走：

1. 在旧设备停止 `pnpm dev` 或 Node 服务，避免 SQLite WAL 还在写入。
2. 复制旧设备的 `.env.local` 到新设备同名位置。不要提交它，里面通常有 API Key、进入码和 `SESSION_SECRET`。
3. 复制整个 `data/` 目录到新设备项目根目录。
4. 在新设备运行 `pnpm install` 后启动 `pnpm dev`。

```bash
# 旧设备：停止服务后打包
tar czf magic-data.tgz data .env.local

# 新设备：在项目根目录解包
tar xzf magic-data.tgz
pnpm install
pnpm dev
```

`data/` 里最重要的是 `magic.db`，也可能包含 `magic.db-wal`、`magic.db-shm`、`usage/` 和习题截图上传目录。为了少踩坑，迁移时复制整个 `data/`，不要只拷贝单个数据库文件。学生自带题目截图本身是临时附件，默认 30 天后清理；历史里会保留提取后的结构化题面。

### 迁移 Docker 部署

容器部署时运行数据在 volume 里。旧机器备份：

```bash
docker run --rm \
  -v magic-data:/data \
  -v "$PWD":/backup \
  busybox tar czf /backup/magic-data.tgz -C /data .
```

新机器恢复：

```bash
docker volume create magic-data
docker run --rm \
  -v magic-data:/data \
  -v "$PWD":/backup \
  busybox sh -c "tar xzf /backup/magic-data.tgz -C /data"
```

之后用同一份镜像和同一组环境变量启动：

```bash
docker run -d -p 3000:3000 \
  -v magic-data:/data \
  -e DEEPSEEK_API_KEY=sk-... \
  -e DEFAULT_MODEL=deepseek:deepseek-v4-pro \
  -e TEACHER_CODE=teacher-code \
  -e CLASS_CODE=class-code \
  -e SESSION_SECRET=... \
  magic
```

### 迁移检查清单

- 新设备 Node.js 版本满足 `>=20.9.0`，用 `corepack enable pnpm` 管理 pnpm。
- 不复制 `node_modules/`、`.next/`、`packages/**/dist/`，这些由 `pnpm install` 和 `pnpm build` 重新生成。
- 不把 `.env.local`、`data/`、API Key、真实进入码提交进 Git。
- 如果配置了任一进入码但没有 `SESSION_SECRET`，登录页会提示“认证配置未完成”，登录接口和 `/api/health` 会返回 `AUTH_NOT_READY`。
- 旧浏览器登录态能否继续有效取决于 `SESSION_SECRET` 是否一致。旧项目未显式设置过时，先在旧设备运行 `pnpm auth:secret`，把导出的 `SESSION_SECRET=...` 写进新设备。
- 迁移后先跑 `pnpm exec tsc --noEmit`、`pnpm lint`、`pnpm test`，再跑 `pnpm build` 或启动容器。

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
  -e SESSION_SECRET=... \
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
instrumentation.ts     启动钩子：清理过期习题附件等后台维护任务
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
