# MAGIC

数据结构与算法课程的可验证编程学习平台——每一次提交都被真实执行验证，每一次报错都被诊断到具体知识点。

[English](./README.md)

## 这是什么

MAGIC 由两大部分组成：

1. **学生端 —— 知识点学习与习题讲解合一**：`/learn` 列出已发布的知识点，`/learn/[kpId]` 是统一页面——讲解内容 → 可视化图示 → 概念检查 → 编程练习，在同一页面顺序呈现。学生提交的 Python 代码在浏览器里真实执行（Pyodide + Web Worker），判题结果是确定性的：同一份代码、同一组测试用例，多次运行结果逐字节一致。
2. **教师端 —— 知识点解析，辅助教学**：`/teach` 让教师输入一个知识点，单一"教学辅助"AI 角色生成讲解结构、示例、常见误区和编程练习草稿，教师预览（渲染的就是学生端会看到的同一个页面）后确认发布——发布的内容立即出现在学生端对应的知识点页面。

本仓库由 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC)（MIT License，版权归 THU-MAIC）复制、做减法、改造而来，复用了它已验证的浏览器端代码执行技术方案（Pyodide/WASM）、多 LLM Provider 抽象、以及部分 UI 基础组件。删除了原产品中与本产品无关的部分：多智能体课堂生成/播放、语音（TTS/ASR）、PBL、视频导出、图像生成、文档解析等。详见 [DELIVERY.md](./DELIVERY.md)（哪些直接复用、哪些提炼重建、哪些新写、已知缺口）。

LICENSE 与版权声明完整保留（MIT，Copyright THU-MAIC）。

## 快速开始

```bash
git clone <this-repo>
cd <this-repo>
corepack enable pnpm   # 如果本机没有 pnpm
pnpm install           # 会顺带构建 6 个 workspace 包（@openmaic/dsl 等）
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

## 目录结构（与产品相关的部分）

```
app/learn/            学生端路由（列表 + 知识点详情页）
app/teach/            教师端路由（生成/预览/发布）
app/api/kp/           知识点生成/发布 API
app/api/code-diagnose 判题失败诊断 API
components/knowledge/ 学生页面渲染组件（讲解/图示/概念检查）
components/code-judge/判题 UI
lib/kp/               知识点数据模型（zod 校验 + 文件系统存储）
lib/code-judge/        判题引擎（协议/归一化/运行时/诊断）
public/pyodide-worker.js  判题执行环境（Web Worker）
content/knowledge-points/ 已发布的知识点内容（JSON，一个文件一个知识点）
lib/ai/, lib/server/   多 LLM Provider 抽象（复用自 OpenMAIC）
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
