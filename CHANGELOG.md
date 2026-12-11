# dsh-visible-output 变更记录

## v0.2.19（2026-12-11）

- **修复：提醒在同一回合内被自己的正文清掉**（v0.2.18 的真实缺陷）。`noteMessage` 在模型写出正文时调用 `clear()`，而 `clear()` 连带删除 `turnNotes`——于是「提醒出现 → 模型写一句判断 → 下一组装提醒消失」，同一回合出现两次文本变化，正是「每回合最多变一次」要消灭的抖动。改为 `clearStreak()`：正文只把连续无正文计数归零，本回合已发出的提醒保留到回合结束；`clear()` 仍用于 `newTurn` / `forget`。
- **定位过程**：临时调试日志显示同一 sid 下 `streak=2 note=yes` 之后一步变成 `streak=0 note=no`，中间没有 `newTurn`；同一回合多次复现。修复后同一日志路径不再出现 `REMINDER → base`。
- **selftest 46 → 48 条**：新增「正文只清 streak、不清本回合提醒」的单元断言与端到端断言。
- **实测**：连续 3 步静默 → 提醒出现（23:59:27）→ 写正文后多次组装仍保持 REMINDER，直到下一回合；`check-all` 8 组全绿。


## v0.2.18（2026-12-11，`_24`）

- **违规提醒改为「回合内最多变一次」**。v0.2.13 每步实时读 streak，系统提示词在回合内反复变化，是「回合中断」的嫌疑源；v0.2.16 改成回合开始快照后不再抖，但提醒被推到下一回合、纠正不了当下。v0.2.18 取折中：台账新增 `turnNotes`，首次达到阈值（连续 2 步无正文）时生成提醒并记住，之后整个回合原样复用——**每回合恰好最多一次文本变化**，既能在当回合纠偏，又不会回到每步都变。移除 `turnSnapshots` / `turnStreak`。
- **回合边界双信号**：新增导出 `turnNumberOf`，`newTurn(sessionId, turnNumber)` 同时接受 `turn/start` 的回合号与真用户消息；同一回合号重复到达（重试、重放）直接忽略，避免把本回合已用掉的那一次变化「还回去」。
- **配置**：代码层 `reminder` 仍缺省 `false`（配置缺失时不强推），随包 `cordis.patch.yml` 显式写 `reminder: true`，安装后默认开启；关掉即恢复全程静态。
- **selftest 40 → 46 条**：新增「每回合最多一次变化」的变化次数上界断言、回合号防重放、同回合提醒复用、`reminder:false` 全程静态、`textWithNote` 拼接。
- **验证**：`node --check`、selftest 46 条全绿、容器 `check-all` 8 组全绿、重挂载后 `list_bundles` 显示 0.2.18。

## v0.2.17（2026-12-11，`_23`）

- **违规提醒默认关闭**（`reminder: false`）。用真实会话日志回放发现：本运行时（DSH 会话 `session.v4.jsonl.zstd`）的 `assistant/message` 只有 `reasoning` + `tool-call`，**没有 `text` 部件**——正文并不落进这段日志。按「有无 text 部件」判断，等于把每一步都算成「没写正文」：260 条实际系统提示词里 180 条带着违规提醒、streak 一路涨到 5，提醒从偶发变成每轮噪音。现在默认只保留引导段落；需要时在 config 里显式 `reminder: true` 打开。
- **回合边界只看真用户消息**：`newTurn` 改为仅 `event.data.source.kind === 'user'` 时触发（新增导出 `isRealUserTurn`）。注入的 `time-context` / `runtime-context` / `tool-jobs` / `skill-catalog` 不再重置快照——此前它们会在回合中途刷新 streak，导致系统提示词在同一回合内反复变化（实测 turn 31：提醒 5→无→2→无…）。
- **selftest 40 条全绿**（原 38 条，新增 reminder 默认值、`isRealUserTurn` 注入消息分类各一条）。
- **验证**：`node selftest.mjs` 40/40；快照 `备份\dsh-visible-output_23`。

## v0.2.16（2026-12-11，`_22`）

- **违规提醒改为「回合开始快照」。** 原先 `textFor` 每次组装都实时读 `ledger.streak`，同一回合里违规步数上涨会改写 section 文本——每步的系统提示词都不一样。用户反馈此举与 DSH 回合边界互相干扰（回合中途提示词变化被当成新上下文、触发「上轮未完成」式中断）。改为：`user/message` 到来时先把当时的 streak 存进 `turnSnapshots`，再清零台账；`textFor` 只读快照。效果：整个回合 section 文本恒定，提醒在**下一回合开始**出现一次（语义仍是「上一回合结束时累计 ≥2 步无正文」）。
- **代价**：提醒晚一个回合生效；功能语义不变。`selftest.mjs` 三条断言改写（台账快照、端到端回合内恒定、违规只在下一回合追加），仍 38 条全绿。
- **验证**：`node --check`、`selftest.mjs` 38 条全绿；快照 `备份\dsh-visible-output_22`。用户 m03112「现在就改」。

## v0.2.14（2026-12-10，`_20`）

- **全量改名 `dsh-visible-output`。** 仓库 `qcy-good/visible-output` → `qcy-good/dsh-visible-output`（旧地址 301）、本地目录、`package.json` 的 `name` 与三处仓库地址、加载 id（`cordis.patch.yml`）、`index.js` 的 `name`/`@module`/section 前缀、README、PUBLISHING、市场条目文件名与 url/icon，全部同步。
- **为什么**：用户 m05441 要求全改；「visible-output」语序不自然，搜「输出可见」也命中不了。
- **代价**：安装 id 变化 → 必须重装；市场条目换文件名 → PR 重新提交；旧备份目录与历史条目保留旧名不回写。
- **验证**：行为与文案不变；`node --check` + selftest 38 条全绿；快照 `C:\Users\Yang\Desktop\DshPlugin\dsh-visible-output\备份\dsh-visible-output_20`。

## v0.2.13

- **规则 1 去掉「继续」引语。** 原句「提醒出现时不要回一句『继续』」把触发词写进提示词，等于给模型一个可回显的模板词；改为「提醒出现时直接按它写判断，不要先应一声」。
- **README 同步。** 同一句补进 README 规则 1；新增 `selftest.mjs` 用例强制两侧一致——任一侧缺句或再出现「回一句「继续」」都会红。
- 文案 427 → 404 字符（CJK 322 → 307）；selftest 37 → 38 条。
## v0.2.12（2026-12-09）

- **定义行统一为「正文」**：规则 1/2 都写「正文」，定义行却写「可见正文」，被定义的词在规则里没出现（用户 m04699 指出）。改为「「正文」指普通回复内容，不是 reasoning、不是工具返回值、不是状态行」。
- 规则 1/2 不动；文案 429 → 427 字符（CJK 324 → 322）；`selftest.mjs:107` 断言锚点同步。
- 验证：`node --check` + selftest 37 条全绿 + 容器 `check-all` 8 组全绿。

# dsh-visible-output · CHANGELOG

逐版本记录：改了什么、为什么。接手读 `交接文档.md`；本文件只记历史，不记当前形态。

## v0.1.0（`_01`）

往系统提示词注册一条全局 section（`output:interleave`，order 10400）：要求模型动手前给判断、工具之间交替给结论、收尾给可见总结。当时规则 2 是「每 2～3 次工具调用之后插入一小段可见正文」的强制配额。

为什么用 system-prompt section 而不是 `AGENTS.md` / `user/message`：后两者进会话历史，会被上下文压缩吞掉（用户抱怨过「一更新全没了」）；section 每次请求重新渲染、不写历史，且只依赖一个公开服务，DSH 升级不易失效。为什么 `interpolate: false`：纯自然语言文案，禁止 `{{...}}` 变量插值，避免用户自定义 `text` 被误解析。

## v0.2.0（`_02`）

四改合一轮：

1. **子代理不再注入**：`text` 改函数形式 + `isSubagentAssembly`（读 `agent.options.subagentDepth` 与 `agent.session.header.delegationDepth` 取较大值），子代理返回空串由 `renderPrompt` 的 filter 整段丢弃；新增 `subagentText` 配置键，默认空。原因：section 在 global 层，每个 subagent scope 都渲染一次，原来每派一个子代理白付 200～300 token，且文案首句「用户看不到 reasoning 通道」对子代理语义是错的（读者是父代理）。
2. **规则 2 改为「有新信息才补」**：原措辞强制配额，模型在无新信息时只能靠复述计划凑数，用户实测反馈「你现在开始重复的思考」。文案 347 → 336 字符。
3. 补 `selftest.mjs`（22 条）：引入判定逻辑，按容器第 8 节自检门槛必须断言。
4. 文案微压缩。

用户已否决「删掉规则 2 换取省 token」与「改成只留最终总结」两条路线：前者等于删掉插件存在的理由，后者会让会话视觉长度爆炸。

## v0.2.1（`_03`）

**规则 1 收窄为「有取舍」才先说**。原文「本轮第一次工具调用之前，用一两句话说明判断」对纯执行轮次（读一个文件、跑一条已知命令）也要求前言，而这类轮次没有判断可说，只能产出「我先看一下」式空话；实测单工具调用轮次占 8%，等于白加一句。新措辞见 `index.js` 的 `TEXT_ZH`。规则 2（有新信息才补、禁复述）与规则 3（收尾给总结）不变——强制配额已在 v0.2.0 删除，不要加回。文案 319 → 359 字符（CJK 219 → 253）；`selftest.mjs` 加一条锚点断言（23 条）。版本 +1 因 `package.json` 改动，按第 8.1 节必须 `remove_bundle` + `install_bundle`。

## 只改文档（`_03`，2026-12-08）

无代码。两轮：

1. 订正字符数（336 → 319）与第 10 节体量、补齐容器级登记（入口表 / 容器 `CHANGELOG.md` / `check-all.ps1`），留痕见 `交接文档.md` 第 11 节 03；
2. 文档结构重构：275 行压到 211 行；历史叙述迁入本文件；第 12 节并入第 0 节；已知坑与核心规则去重；第 0 节加「按读者路径查」；根目录白名单补本文件。留痕见第 11 节 05。
## v0.2.2（`_04`，2026-12-09）

规则 1 改回**必说**：每个工具批次开头必须写一行判断，没有例外；连续两个工具批次之间一条可见正文都没有即违规，纯执行也一样一句话带过。规则 2（结果改变判断才补、禁复述）与规则 3（收尾总结）不变。

为什么：用户 m01652 反馈 v0.2.1 的「有取舍才先说」被模型当成沉默许可证——上一轮几乎只剩工具行、可见正文为零，插件等同于失效（m01655：「你是需要处理的」）。为什么按「批次」而不是「每次工具调用」收口：完全强制每轮必说会退回 v0.1 的配额 filler（模型无新信息时只能复述凑数）；批次粒度由模型自己控制，既不留沉默窗口也不逼出复述。

文案 359 → 340 字符（CJK 253 → 234）；`selftest.mjs` 断言改为锚点「每个工具批次开头 / 没有例外 / 不要把上一段说过的判断换个说法重复」（23 条全绿）。版本 +1 → `remove_bundle` + `install_bundle` 重装生效。
## v0.2.3（`_05`，2026-12-09）

删掉**规则 3（收尾必须有总结）**。用户 m01945 判定这句与原生模型自带的收尾指导重复——DSH 系统提示词已有「Prefer showing the primary results within your final response alongside a brief explanation」与「不要给只复述的最终答案」两条，决定「就靠原生模型兜底」实测。插件只保留规则 1（每个工具批次开头必说一行判断）与规则 2（结果改变判断才补、禁复述），「过程可见」仍是插件的唯一职责。

为什么删而不是改写：改写只是把同一件事说两遍（插件 + 原生），还会让 `TEXT_ZH` 继续变长；用户要的是「试试看原生够不够」，所以这次是实测而非权衡。

文案 340 → 284 字符（CJK 234 → 203）；`selftest.mjs` 无收尾断言，23 条不变。恢复路径：若实测收尾又消失，把本文件 v0.2.2 条目的收尾句补回 `TEXT_ZH` 即可，不改结构。版本 +1 → `remove_bundle` + `install_bundle` 重装生效。

## v0.2.4（`_06`）

**规则 1 改为「每个工具批次开头必写一行判断」。** 用户 m02288 实测 v0.2.3 后反馈：仍有工具批次之间一条正文都没有（读文件、跑命令这类纯执行批次最容易漏）。v0.2.3 的规则 1「先给判断」被模型当成一次性前言，写完第一段就不再补。新措辞：「每个工具批次开头，先写一行判断。一行就够：你此刻要验证什么、为什么值得验证。没有例外——连续两个工具批次之间一条正文都没有，就是违规；纯执行也一样，一句话带过。」

为什么不改回「每次工具调用后必说」：那会退回 v0.1 的配额 filler。收口在「批次」这一层，模型自己决定批次粒度，既不留沉默窗口，也不逼出复述。

规则 2（结果改变判断才补、禁复述）不变；规则 3（收尾）仍由原生模型兜底。文案仍 284 字符（CJK 203）——本版是替换措辞，不是新增句子。`selftest.mjs` 断言锚点改为「每个工具批次开头」与「没有例外」，23 条全绿。版本 +1 → `remove_bundle` + `install_bundle` 重装生效。
## v0.2.5（`_07`）

**规则 1 末尾加自检句。** 用户 m02619 要求给「每批次开头必写一行判断」再加一道自检提醒。新句：「自检：发下一次工具调用前，先回看上一段正文，没有就先补一行。」规则 1 语义不变，只是把「怎么发现自己漏了」写成可执行动作；规则 2、规则 3（原生兜底）均不变。

为什么加自检而不是再加长规则：连续两轮实测（v0.2.3、v0.2.4）显示，模型漏写正文的时机都在「刚从工具结果切回下一个工具调用」的瞬间，加一句「先回看」比再加规范更贴近这个瞬间。文案 284 → 314 字符（CJK 203 → 229）；`selftest.mjs` 增加「自检」锚点，23 条全绿。版本 +1 → `remove_bundle` + `install_bundle` 重装生效。
## v0.2.6（`_08`）

规则 1 的锚点从「每个工具批次开头」换成「工具结果返回后」。用户 m03046 采纳建议时明确「只借 A 的锚点，不借它的字数」：结果返回是模型每轮必然经过的事件，比模型自定义的批次更硬；措辞仍保持一行判断，不引入事后流水账。文案 314 → 341 字符（CJK 229 → 254）；`selftest.mjs` 断言锚点同步改为「工具结果返回后 / 没有例外 / 自检」（23 条全绿）。

## v0.2.7（`_10`）

**加「违规提醒」台账：固定文案管不住模型时，由插件在下一轮把违规点名。** 起因是 2026-12-09 上架准备那一轮：模型把一次多步上架当成「一个批次」，`m03323` 之后连跑 17 次工具、一条可见正文都没有，直接跳到最终总结（用户 m03406 抓到）。规则 1 已经写了「没有例外」，但模型仍能靠「批次」这个词自我解释——所以这次不靠文案加码，改为把「无正文步」做成可观测状态，由宿主判断并注入。

实现：新增 `createVisibleLedger`（模块级纯逻辑，按 session 记连续无正文步，同一 step 去重；有非空 `text` 部件、新的 `user/message` 或 `session/disposed` 即清零）、`reminderFor` / `textWithReminder`（阈值 2 步，中英各一句）、`apply` 里 `ctx.on('session/event', …)` 订阅并在 `textFor` 拼接。判定依据是查证过的真实结构：`assistant/message` 的 `data.message.content` 是部件数组（`reasoning` / `text` / `tool-call`），只有 `tool-call` 的步算「无正文」；子代理不注入、不计数。

为什么不是每次调用前都拦：那要改 agent loop，插件没有这个权限；在 section 组装时追加是插件能拿到的唯一「下一次请求前」时机，代价是只会出现在下一次请求的提示词里（本轮已发出的请求无法追回）。台账只在 Host 进程内存，重挂载/重启后从 0 开始——只能抓本进程内的违规，历史会话不追溯。

规则 1 文案顺手加反例：「先回一句『开始做』，然后连跑十几个工具才再说话——那不算一个批次，每一步都该有判断。」文案 341 → 386 字符（CJK 254 → 291）；`selftest.mjs` 23 → 31 条（台账阈值/去重/清零、提醒拼接、端到端订阅各一组）。验证：`node --check`、selftest 31 条全绿、容器 `check-all` 8 组全绿、重挂载后连续两步无正文 → 第三步 system 段真实出现提醒句。版本 +1 → `remove_bundle` + `install_bundle` 重装生效。

## v0.2.8（未发版）

两件事，第二件是线上事故的修复。

**1. 通道分工写进文案 + 提醒改走 next-turn。** 规则 1 补「提醒出现时不要回一句『继续』」的反例——只加提醒不加这句时，模型会把提醒当成聊天回一句「继续」，正文照样是零。同时新增 `## 通道分工` 一节（聊天/催办走 next-turn，状态与判断走正文，等用户回答走 next-step，系统事实走 system/event），因为「该在哪说话」比「说多少」更常被模型判断错。代码侧新增 `reminderTarget(streak)`：连续 2 步用系统区，连续 ≥3 步改走 `agent.inbox.prepend('next-turn', …)`，由下一轮用户消息送达。

**2. 修复「会话一发送就整轮失败」（2026-12-09 事故）。** 症状：三个会话能打开、能看历史，但每次发送都红字 `本轮运行失败 format v4 message requires a producer-owned source kind`，重开、恢复上下文都无效。取证：`dsh-session-format-v3-to-v4` 的 `source()` 明确拒绝 `source.kind === 'plugin'`（`format v4 message requires a producer-owned source kind`），写入路径（`dsh-session-persistence-jsonl` 的 worker）在 append 前也会跑 `assertV4SourceRowAdmission`；而 v0.2.7 的 next-turn 提醒消息字面量写了 `{ kind: 'plugin', form: 'notice', plugin: name }`。凡是台账累计到连续 3 步无正文的会话，下一次组装提示词时就会再次 prepend 这条非法消息，写入被拒 → 整轮失败 → 失败后模型没跑、台账不清零 → 下一轮再 prepend，形成永久失败循环。没到过 3 步的会话不受影响，所以只有那几个会话「坏了」。

修法：`source` 改成 v4 规范的生产者 kind `plugin:<插件名>`，即 `plugin:visible-output`（与迁移器 `producerKind()` 把旧 `{kind:'plugin', plugin}` 改写成的一致），并按 `form: 'notice'` 的契约补一行 `summary`（上限同 `dsh-llm` 的 `CONTEXT_SUMMARY_MAX_CHARS = 120`）；`plugin` 字段不再写。新增导出 `SOURCE_KIND` / `SUMMARY_MAX_CHARS` / `reminderMessage(streak, language)`，把消息组装从投递里拆出来，好让自检直接断言 source 形状。`selftest.mjs` 31 → 35 条：source 必须是 `plugin:visible-output`、`form`/`summary` 合法（这条直接守本次事故）、阈值、next-turn 投递端到端、`inbox.prepend` 抛错时退回系统区提醒。

为什么不是「把提醒删掉」：删掉就没有 next-turn 这条最硬的通道，规则 1 只剩自律；根因是 source 写法，不是通道本身。为什么仍然保留 try/catch：同步抛错能兜住（退回系统区提醒，会话照常），异步写入被拒兜不住——所以 source 必须一次写对，这是这次教训的落地方式。

## v0.2.9（未发版）

**提醒每轮只投一次。** 用户 m04067 截图「3 条排队消息」：同一轮违规在 streak 3、4、5 时各排了一条 next-turn。根因是 v0.2.8 的去重写成 `delivered.get(sid) === streak`——违规持续时这个数值每步都变，等于没去重。这跟第 9 节坑 9 是同一类错：锁错了对象，前一次锁的是「消息 source 的写法」，这次锁的是「当时的计数」。

修法：去重键改为「本轮是否已投」的布尔。投递成功置真；`user/message`、含正文的 `assistant/message`、`session/disposed` 时清掉。已投后 `textFor` 直接返回基础文案，系统段不再拼一遍（避免同一句话走两个通道）；只有在 prepend 抛错、没法投递时才回退系统段。另导出 `hasVisibleText(content)`，台账与去重共用同一判定（`text` 部件非空才算正文）。`selftest.mjs` 35 → 39 条，覆盖 text、只有 reasoning、只有 tool-call、空白 text 四种边界。

预防也写进了文档，不只写在这段：第 9 节补坑 10（去重 key 不能是计数）和坑 11（会话运行中禁止 `remove_bundle` + `install_bundle`）；容器 `docs\规则.md` 同步加「插件改动先拍快照、会话在跑时只改文件不重装、重启后开新会话验证」。

验证：`node --check`、selftest 39 条全绿、容器 `check-all` 8 组全绿、快照 `_12`。本轮用重启加载，不在会话中重装。

## v0.2.10（未发版）

- 提醒通道从 `next-turn` 改为 `next-step`：`next-turn` 要等用户下一轮开口才送达，这时本轮已经结束，提醒等于事后旁白；`next-step` 在下一步模型调用前注入，才能当场约束（用户 m04276）。
- `reminderTarget(streak)`：streak ≥ 3 时返回 `'next-step'`，否则 `'system'`；写入端从 `inbox.prepend('next-turn', …)` 改为 `'next-step'`。
- 投递去重不变：同一轮违规只投一次，出现正文或新用户消息即清。`selftest.mjs` 仍 39 条（断言目标改为 `next-step`）。
- 验证：`node --check`、selftest 39 条、容器 `check-all` 8 组、快照 `_13`。

## v0.2.11（未发版）

- 提醒回到「只追加在系统段」：删除 v0.2.8–v0.2.10 的 `next-turn` / `next-step` 投递、`delivered` 去重与 `reminderMessage` / `reminderTarget` / `SOURCE_KIND` / `SUMMARY_MAX_CHARS`；`reminderFor` 阈值 2，`textFor` 只做 `textWithReminder`（用户 m04452 定案）。
- 删除 `## 通道分工` 段：它描述的是投递机制，机制撤回后留着只会误导模型。
- `selftest.mjs` 39 → 37 条：删掉 source 形状断言，新增「提醒只追加、不投递」负向断言；`node --check` 通过。
- 验证：selftest 37 条全绿、容器 `check-all` 8 组全绿、快照 `_14`。
