# 上架状态 · output-interleave

> 发版机制（三件套脚本、市场判定规则、PR 与 CI 规则、凭据坑）的**唯一源**在容器里：`..\docs\发版与市场.md`。
> 本文件只记这个插件自己的状态与待办，不复制机制。

## 一、现状

| 项 | 状态 |
|---|---|
| 源码仓库 | `https://github.com/qcy-good/output-interleave`（public，`main`，MIT） |
| 安装态（本机） | `link:C:/Users/Yang/Desktop/DshPlugin/output-interleave` → 市场归为 `linked`，**永远看不到自己的「有新版本」徽标** |
| 安装串（对外） | `dsh plugin --profile web add github:qcy-good/output-interleave` |
| 仓库 topic | `dsh-plugin`、`deepseek-harness` |
| 市场条目 | `market/qcy-good__output-interleave.yml`（category `usage`），待随首次收录 PR 提交上游 `data/plugins/` |
| 收录 PR | **未提**（仓库 2026-12-09 才建，需满 1 天 CI 才转绿，见 `..\docs\发版与市场.md` 第 5 节） |
| 版本说明 | GitHub Release 跟随 `package.json` 的 `version`；当前版本见 `package.json`，本文件不复述 |
| npm | 不发布（可选；不发也能上架） |

## 二、发一版的摘要

改 `package.json` 的 `version` → 推 `main` → 建同名 Release（tag `v<version>`，正文写人话）。脚本、40 位 sha、4 KB 上限、24 小时生效延迟都在 `..\docs\发版与市场.md` 第 2 节。

## 三、本插件相关文件

| 文件 | 作用 |
|---|---|
| `market/qcy-good__output-interleave.yml` | 上游条目副本（与上游一致，不带注释） |
| `assets/icon-180.png` 等 | 市场 tile 图标（位图；`icon.svg` 只给插件页用） |
| `tools/make-icons.py` | 由 `icon.svg` 的配色生成上表位图的脚本（输出到 `assets/`） |
| `README.md` | 安装、配置与「为什么用系统提示词 section」的说明 |

## 四、待办

- 仓库满 1 天后向上游提收录 PR（条目内容以 `market/` 里这份为准）；
- 收录后复核 `awesome-dsh-plugin.com` 上的 zh 描述与图标是否与本地一致。
