# MAGIC 部署、身份配置与跨设备迁移指南

本文档汇总 MAGIC 的本地环境初始化、身份与 TTS 配置、Docker 单进程持久卷部署以及跨设备数据迁移步骤。产品概览与架构说明请见根目录 [README.md](../../README.md)。

---

## 1. 环境准备与本地启动

- **Node.js**：`>= 20.9.0`
- **包管理器**：`pnpm`（使用 `corepack enable pnpm` 启用）

```bash
git clone https://github.com/hanx-777/magic.git
cd magic
corepack enable pnpm
pnpm install          # 自动构建 @openmaic/dsl、@openmaic/storage、@openmaic/renderer
cp .env.example .env.local
```

编辑 `.env.local`，至少配置一个 LLM Provider 与 `SESSION_SECRET`：

```env
DEEPSEEK_API_KEY=sk-...
DEFAULT_MODEL=deepseek:deepseek-v4-pro
SESSION_SECRET=<replace-with-a-random-secret>
```

也支持 OpenAI、Anthropic、Google、Qwen、GLM、MiniMax、Kimi、小米、Ollama 等服务商（详见 `lib/ai/providers.ts`）。启动开发环境：

```bash
pnpm dev
```

首次启动且数据库为空时，系统会用仓库里的 `content/knowledge-points/*.json` 作为启动种子建库；之后 SQLite 数据库是唯一真源，仓库 JSON 不会再次覆盖已发布内容。

---

## 2. 身份、班级与 TTS 配置

系统使用用户名与密码登录，密码采用服务端 `scrypt` 加盐哈希存储，会话令牌哈希保存在 SQLite 数据库中（详见 `middleware.ts`、`lib/auth/session.ts`）：

| 环境变量 | 作用 |
| --- | --- |
| `SESSION_SECRET` | **必填**。数据库会话的稳定签名配置，必须跨重启和迁移保持一致；缺失时登录接口与 `/api/health` 返回 `AUTH_NOT_READY` |
| `TTS_<PROVIDER>_*` | **可选**。服务端托管 TTS 的兜底配置（支持 OpenAI、Qwen、GLM、MiniMax、Doubao、小米 MiMo TTS、VoxCPM、Lemonade） |
| `EXPLAIN_ALLOW_SOLUTION` | **可选**。设为 `false` 可全局关闭自带题目工作台中的“查看完整答案”入口 |
| `MAGIC_DB_PATH` | **可选**。自定义 SQLite 数据库路径（本地默认 `./data/magic.db`，容器内默认 `/data/magic.db`） |

### 关键安全与运维说明

- **TTS 凭证边界**：教师通常直接在设置页选择 TTS 厂商、模型、音色和语速；TTS API Key 仅保存在当前浏览器，发布或批量补生成音频时临时传给服务端生成 SQLite 音频资产，不写入服务器数据库。未配置 TTS 或某段语音合成失败时，不影响知识点发布，学生端自动降级为纯字幕学习。
- **小米 MiMo TTS 说明**：使用 `mimo-v2.5-tts` 与 `https://api.xiaomimimo.com/v1`，目标文本按官方协议置于 `assistant` 消息中，预置支持冰糖、茉莉、苏打、白桦、Mia、Chloe、Milo、Dean 等音色。
- **花名册与账号停用**：在 `/teach/roster` 导入「学号,姓名」不会重复建档，只会更新姓名；移除学生采用**停用**而非物理删除，已交作业与学情完整保留，且支持通过一次性邀请码重新绑定恢复历史数据。
- **定位说明**：学号与登录用于课堂场景下的身份隔离与记录归属，不替代正式考试防作弊机制。

---

## 3. Docker 容器部署

MAGIC 采用**单进程 Node 容器 + 持久卷**部署，不适用于短超时 Serverless 函数：SQLite 需要本地可写磁盘，而完整备课生成管线约需 2.5–5 分钟。

```bash
docker build -t magic .
docker volume create magic-data
docker run -d -p 3000:3000 \
  -v magic-data:/data \
  -e DEEPSEEK_API_KEY=sk-... \
  -e DEFAULT_MODEL=deepseek:deepseek-v4-pro \
  -e SESSION_SECRET=... \
  magic
```

> **必须挂载 `/data`**：否则容器重建后运行时数据库丢失，会退回到仓库自带的 3 个种子知识点。

---

## 4. 换设备与运行数据迁移

迁移时区分三类文件：

| 内容 | 是否进 Git | 迁移方式 |
| --- | :---: | --- |
| 源码、文档截图、知识点种子 JSON | 是 | `git clone` 或 `git pull` |
| `.env.local` 中的 API Key、`SESSION_SECRET`、模型配置 | 否 | 安全复制到新设备或重新创建 |
| 运行时数据（`data/`：SQLite 数据库、WAL/SHM、用量、临时截图） | 否 | 打包复制 `data/` 目录，或备份恢复 Docker volume |

### 本地开发数据迁移

1. 先停止旧设备上的 `pnpm dev` 或 Node 进程，避免 SQLite WAL 文件仍在写入；
2. 打包 `data/` 与 `.env.local`（切勿提交进 Git）；
3. 在新设备解包后执行安装并启动：

```bash
# 旧设备（停服后）
tar czf magic-data.tgz data .env.local

# 新设备（项目根目录）
tar xzf magic-data.tgz
pnpm install
pnpm dev
```

> `data/` 中除 `magic.db` 外，可能还包含 `magic.db-wal`、`magic.db-shm`、`usage/` 与学生上传的临时习题截图（默认 30 天后由 `instrumentation.ts` 清理，结构化题面保留在库内）。请整体复制 `data/`，不要只拷贝单个 `.db` 文件。

### Docker 持久卷迁移

```bash
# 旧机器备份
docker run --rm \
  -v magic-data:/data \
  -v "$PWD":/backup \
  busybox tar czf /backup/magic-data.tgz -C /data .

# 新机器恢复
docker volume create magic-data
docker run --rm \
  -v magic-data:/data \
  -v "$PWD":/backup \
  busybox sh -c "tar xzf /backup/magic-data.tgz -C /data"
```

恢复后使用相同镜像与一致的 `SESSION_SECRET` 启动容器。

---

## 5. 迁移与上线前检查清单

- [ ] Node.js 满足 `>= 20.9.0`，已通过 `corepack enable pnpm` 启用 pnpm；
- [ ] 未手动拷贝 `node_modules/`、`.next/`、`packages/**/dist/`（均由新环境重新构建）；
- [ ] 未将 `.env.local`、`data/` 与真实密钥提交至 Git；
- [ ] 已保持 `SESSION_SECRET` 一致，访问 `/api/health` 确认认证就绪；
- [ ] 已运行验证命令：`pnpm exec tsc --noEmit`、`pnpm lint`、`pnpm test`、`pnpm build`。
