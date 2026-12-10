# 上架状态 · dsh-visible-output

> 发版机制（三件套脚本、市场判定规则、PR 与 CI 规则、凭据坑）的**唯一源**在容器里：`..\docs\发版与市场.md`。
> 本文件只记这个插件自己的状态与待办，不复制机制。

## 一、现状

| 项 | 状态 |
|---|---|
| 源码仓库 | `https://github.com/qcy-good/dsh-visible-output`（public，`main`，MIT） |
| 安装态（本机） | `link:C:/Users/Yang/Desktop/DshPlugin/dsh-visible-output` → 市场归为 `linked`，**永远看不到自己的「有新版本」徽标** |
| 安装串（对外） | `dsh plugin --profile web add github:qcy-good/dsh-visible-output` |
| 仓库 topic | `dsh-plugin`、`deepseek-harness` |
| 市场条目 | `market/qcy-good__dsh-visible-output.yml`（category `usage`），已随 PR #22070 提交到上游 `data/plugins/` |
| 收录 PR | **PR #22070 已开**（2026-12-10 提交，`awesome-dsh-plugin/awesome-dsh-plugin`，`mergeable=clean`，等仓库满 1 天/审核）；v0.2.16 已发 Release |
| 版本说明 | GitHub Release 跟随 `package.json` 的 `version`；当前版本见 `package.json`，本文件不复述 |
| npm | 不发布（可选；不发也能上架） |

## 二、发一版的摘要

改 `package.json` 的 `version` → 推 `main` → 建同名 Release（tag `v<version>`，正文写人话）。脚本、40 位 sha、4 KB 上限、24 小时生效延迟都在 `..\docs\发版与市场.md` 第 2 节。

## 三、本插件相关文件

| 文件 | 作用 |
|---|---|
| `market/qcy-good__dsh-visible-output.yml` | 上游条目副本（与上游一致，不带注释） |
| `assets/icon-180.png` 等 | 市场 tile 图标（位图；`icon.svg` 只给插件页用） |
| `tools/make-icons.py` | 由 `icon.svg` 的配色生成上表位图的脚本（输出到 `assets/`） |
| `README.md` | 安装、配置与「为什么用系统提示词 section」的说明 |

## 四、待办

- 仓库满 1 天后向上游提收录 PR（条目内容以 `market/` 里这份为准）；
- 收录后复核 `awesome-dsh-plugin.com` 上的 zh 描述与图标是否与本地一致。

## 五、升级说明

- **升级前结束进行中的会话，升级后重启 DSH。** 运行中禁用/替换插件会让在途模型请求卡住（Host 行为，插件无法拒绝卸载）；空闲时升级则无此问题。
- 本插件不落盘任何状态、无定时器、无客户端代码，卸载不会留下会二次影响会话的残留。
- 本机为 `link:` 安装时，改 `version` 后需 `remove_bundle` + `install_bundle`，且**不要在会话运行中做**；运行时加载的是已注入的旧副本，必须重启才能换代码。
