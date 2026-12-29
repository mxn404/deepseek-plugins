# `dsh-mattpocock-skills-pack`

把 Matt Pocock 已发布的 Claude Code 插件
[`mattpocock/skills`](https://github.com/mattpocock/skills) 中 `skills/` 目录下的
**全部 39 个技能**（含参考文档、模板与脚本）打包进一个 dsh 原生插件，通过
`ctx.skills.registerProvider(...)` 注册成 bundled 技能。装好即用，不需要安装
Claude Code，也不依赖运行期联网下载。

- 上游：`mattpocock/skills` v1.3.2，commit
  `a4351dd7ce7ab86cc94a183efb05abaccbae2470`（详见 [UPSTREAM.md](./UPSTREAM.md)）
- 39 个技能：`engineering` 20、`in-progress` 9、`productivity` 7、`misc` 3；
  `deprecated` 无技能（仅 README）
- 仅宿主半（Host-only）：没有浏览器半、没有新增工具、没有后台进程
- 技能正文逐字保留上游原文；frontmatter 中的 `disable-model-invocation` 与
  `user-invocable` 按 dsh 语义生效

> npm 上已有同名近似包 `dsh-mattpocock-skills`（另一个作者维护、只含 25 个
> promoted 技能并改写了正文）。本包使用 **`dsh-mattpocock-skills-pack`**，包名与
> provider 名都与它及第三方 `dsh-mattpocock-skills-deck` 独立；同时安装时的技能
> 遮蔽关系见
> [与其它 Matt skills 插件的关系](#与其它-matt-skills-插件的关系)。

## 包含的技能

上游 Claude 插件 manifest 只列了 27 个 promoted 技能；本包按“目录下全部 skill”
的要求额外包含 `in-progress` 与 `misc`，共 **39** 个：

| 分类 | 数量 | 技能 |
|---|---:|---|
| `engineering` | 20 | `ask-matt`、`code-review`、`codebase-design`、`diagnosing-bugs`、`domain-modeling`、`grill-with-docs`、`implement`、`implement-spec`、`improve-codebase-architecture`、`pr`、`prototype`、`research`、`retro`、`setup-matt-pocock-skills`、`tdd`、`to-spec`、`to-tickets`、`triage`、`wayfinder`、`wizard` |
| `productivity` | 7 | `grill-me`、`grilling`、`handoff`、`teach`、`to-questionnaire`、`wait-what`、`writing-for-agents` |
| `in-progress` | 9 | `claude-handoff`、`ea`、`loop-me`、`perfect-docs`、`setup-ts-deep-modules`、`software-factory`、`writing-beats`、`writing-fragments`、`writing-shape` |
| `misc` | 3 | `git-guardrails-claude-code`、`migrate-to-shoehorn`、`scaffold-exercises` |

按上游 frontmatter 的调用策略：

- **模型可调用（15 个）**：`code-review`、`codebase-design`、`diagnosing-bugs`、
  `domain-modeling`、`pr`、`prototype`、`research`、`tdd`、`wizard`、
  `perfect-docs`、`git-guardrails-claude-code`、`migrate-to-shoehorn`、
  `scaffold-exercises`、`grilling`、`writing-for-agents`。它们会出现在模型技能目录
  中，由模型用 `skill` 工具加载，也可以由用户用 `/name` 调用。
- **仅用户可调用（24 个）**：其余技能带 `disable-model-invocation: true`，不会
  进入模型目录，只响应用户输入的 `/name`（例如 `/ask-matt`、
  `/grill-with-docs`、`/to-spec`）。这是上游有意的流程控制，不是插件漏注册；
  模型可调用的 15 个（如 `tdd`、`code-review`）既可以由模型通过 `skill` 工具
  加载，也可以由用户用 `/name` 调用。

## 安装

下面的 `dev` 示例假设它是一个 web-backed profile。首次使用前先从 `web` 模板初始化；
否则 `dsh plugin` 只会创建一个只有 base bundle 的 profile，没有 Web UI 和 `/` 技能菜单：

```sh
dsh --profile dev --from-default-profile web --dump-config
```

已有 web-backed profile（例如 `web`）时，把示例里的 `dev` 换成它即可。
本机没有全局 `dsh` 时，把命令里的 `dsh` 换成
`pnpm --dir /home/ubuntu/code/deepseek-harness dsh`。

### 从 npm（发布后）

```sh
dsh plugin --profile dev add dsh-mattpocock-skills-pack
```

装的是预构建产物（`prepare` 在发布前已运行），用户侧不需要构建授权。

### 从 git / 市场索引

未发布时，市场索引会给出 git 源安装 spec，形如：

```sh
dsh plugin --profile dev add 'git+https://github.com/mxn404/deepseek-plugins.git#<sha>&path:/packages/dsh-mattpocock-skills-pack'
```

git 安装会拉源码并在包内运行 `prepare`（`tsdown`），pnpm ≥10 会要求一次
`allowBuilds` 放行；按 dsh 插件管理器提示确认后重试即可。安装 spec 请钉 commit，
不要用分支名。

### 本地开发：link 安装

```sh
pnpm --dir /home/ubuntu/code/deepseek-harness dsh plugin --profile dev add \
  /home/ubuntu/code/deepseek-plugins/packages/dsh-mattpocock-skills-pack
pnpm --dir /home/ubuntu/code/deepseek-harness dsh --profile dev --dump-config \
  | grep '# == dsh-mattpocock-skills-pack'
```

绝对路径会被锚成 `link:` 依赖，消费的是 `lib/` 构建产物；改完源码后运行
`pnpm --filter dsh-mattpocock-skills-pack build`（或 `watch`）。

不想动现有 profile 时，用隔离的 `DSH_HOME` 建一个临时 web-backed profile：

```sh
export DSH_HOME=/tmp/dsh-mattpocock-try
pnpm --dir /home/ubuntu/code/deepseek-harness dsh --profile try \
  --from-default-profile web --dump-config
pnpm --dir /home/ubuntu/code/deepseek-harness dsh plugin --profile try add \
  /home/ubuntu/code/deepseek-plugins/packages/dsh-mattpocock-skills-pack
pnpm --dir /home/ubuntu/code/deepseek-harness dsh --profile try --no-open
```

`--from-default-profile web --dump-config` 先落盘一个 web-backed 临时 profile，再安装
本地插件；它使用独立的 `DSH_HOME`，不会读写你现有的 `~/.dsh/profiles`。若改用
`--patch`，overlay 行的 `name` 必须是插件入口文件的绝对路径
（`.../packages/dsh-mattpocock-skills-pack/lib/index.js`），不能写包名或包目录；它仍会
叠加在目标 profile 上。

## 使用

装好并重启对应 profile 后：

1. 用户可直接输入 `/ask-matt` 询问该用哪个流程；第一次使用工程流程前运行
   `/setup-matt-pocock-skills` 配置仓库的 issue tracker、triage 标签与文档布局。
2. 用户显式调用：`/grill-me`、`/grill-with-docs`、`/to-spec`、`/to-tickets`、
   `/implement`、`/triage`、`/wayfinder`、`/handoff`、`/teach`、`/wait-what` 等。
3. 模型自动调用 15 个 model-invocable 技能（`tdd`、`code-review`、
   `diagnosing-bugs`、`domain-modeling`、`codebase-design`、`grilling` 等），
   通过 dsh 的 `skill` 工具加载。
4. 每个技能目录内的相对资源（例如 `ask-matt/PHASE-BOUNDARIES.md`、
   `tdd/mocking.md`、`wizard/template.sh`、`setup-matt-pocock-skills/*.md`）
   会随包发布；加载技能时 dsh 会给出该技能目录作为 base directory，按相对路径
   读取即可。

### 优先级与覆盖

插件以 dsh 标准 bundled rank（`BUNDLED_SKILL_RANK = 600`）、`source: 'bundled'`
注册 `dsh-mattpocock-skills-pack` provider。项目技能（`.dsh/skills`、`.agents/skills`，
rank 100/200）、`customSkillDirs`（300）和用户技能（`~/.dsh/skills`、
`~/.agents/skills`，400/500）中同名的技能都会覆盖本包的同名技能。需要覆盖某个
技能时，在项目里放一个同名 `SKILL.md` 即可。

## 配置

行 id 为 `dsh-mattpocock-skills-pack`。在 profile 的 `cordis.patch.yml` 里覆盖
（patch 会**整块替换** `config`）：

```yaml
- id: dsh-mattpocock-skills-pack
  name: dsh-mattpocock-skills-pack
  config:
    skillsDir: /home/ubuntu/code/mattpocock-skills/skills
```

| 项 | 默认 | 作用 |
|---|---|---|
| `skillsDir` | 包内 `skills/` | 改从本地目录提供技能树（目录结构仍为 `<bucket>/<name>/SKILL.md`，也支持更深层嵌套）。用于本地开发或试用上游新版本；显式指定时必须是可读目录，否则插件加载失败。 |

`skillsDir` 是只读快照：替换目录内容后不会自动触发 provider 重新扫描，重启
profile 或重载插件后生效。默认包内目录不可变，因此正常使用不受影响。

## 与其它 Matt skills 插件的关系

- **`dsh-mattpocock-skills-deck`（第三方，当前 web profile 已装）**：它自带
  27 个 promoted 技能（rank 350）以及 deck/tracker 面板与工具。两者同时安装时，
  deck 的 rank 350 会盖住本包 27 个同名技能，本包仍会补上另外 12 个
  `in-progress`/`misc` 技能，最终目录仍是 39 个名字。若希望 27 个 promoted 技能
  也由本包提供，请卸载或禁用 deck 后重启 profile。
- **`dsh-mattpocock-skills`（npm 第三方，非本仓）**：只含 25 个 promoted 技能，
  并按 dsh 工具面改写了正文；本包不依赖它，也不与它共享 provider 名，因此不会因
  provider 重名而加载失败。若同时装，请用项目技能或卸载其中一个来避免同名遮蔽。

## 与 Claude Code 的差异

本包**逐字保留**上游正文，没有做 Claude→dsh 的逐技能改写（见
[UPSTREAM.md](./UPSTREAM.md)）。dsh 的技能格式、`disable-model-invocation`、
`user-invocable` 和 `/name` 用户调用都与上游兼容，但以下 Claude Code 专属内容
需要按实际环境理解：

- 正文里的 “Skill tool” 在 dsh 中对应小写工具名 `skill`；`/name` 由用户输入
  触发，模型不能靠输出 `/name` 调用模型技能。
- 正文里的 “sub-agent / background agent” 在 dsh 中对应 `subagent` 工具；
  `claude-handoff` 中的 `claude --bg` 是 Claude Code CLI 命令，在 dsh 下不可用。
- `git-guardrails-claude-code` 生成的是 `.claude/settings.json` 的 Claude Code
  hooks，不是 dsh 的 `.dsh/hooks.json`；在 dsh 里请改用
  `dsh-lifecycle-hooks` 配置等价的拦截规则。
- `/clear` 是 Claude Code 客户端命令；dsh 里请新开会话。

除这些上游原文自带的差异外，插件本身的加载、目录、资源基址、优先级和卸载都按
dsh 原生语义实现。

## 开发与校验

```sh
pnpm --filter dsh-mattpocock-skills-pack typecheck
pnpm --filter dsh-mattpocock-skills-pack test
pnpm --filter dsh-mattpocock-skills-pack build
pnpm check
```

测试覆盖：

- 39 个技能的名称、路径、`SKILL.md` SHA-256 与整棵 `skills/` 树的 SHA-256 与
  `upstream.json` 锁定值一致；
- 每个 `SKILL.md` 的解析、`disable-model-invocation` / `user-invocable` 的严格
  布尔语义、旧字段拒绝、BOM/CRLF；
- 真实 `SkillRegistry` 挂载后的目录、逐个 `get()` 加载、`metadata.category`、
  `resourceBase` 与相对资源；
- bundled rank 600 被项目级 provider 覆盖、卸载后候选清空；
- `skillsDir` 覆盖、无效目录、畸形技能跳过、缺失根目录报告 incomplete、文件
  消失后 invalidate。

更新上游技能：

以下同步命令只在**源码 checkout**中运行（npm 安装包不包含同步脚本）。同步脚本会拒绝
有未提交改动的 `--source` checkout；同步完成后请同步更新 README/UPSTREAM.md 中写死的
commit、版本与技能清单，再检查 `git diff` 并跑 `pnpm check`。

```sh
pnpm --filter dsh-mattpocock-skills-pack sync:upstream
# 或从本地 checkout 同步：
node packages/dsh-mattpocock-skills-pack/scripts/sync-upstream.mjs --source /path/to/mattpocock-skills
```

同步脚本会替换 `skills/` 与 `UPSTREAM-LICENSE`，并重写 `upstream.json` 的 commit、
版本、日期、分类计数、逐技能哈希与整树哈希。

## 许可

- 插件代码：MIT，见 [LICENSE](./LICENSE)。
- 上游技能内容：MIT，Copyright (c) 2026 Matt Pocock，见
  [UPSTREAM-LICENSE](./UPSTREAM-LICENSE)；来源与版本见
  [UPSTREAM.md](./UPSTREAM.md)。
