/**
 * output-interleave — 让 agent 的推理过程在对话里看得见。
 *
 * 只做一件事：往系统提示词里注册**一条全局 section**，要求模型在动手与说话之间
 * 交替——有取舍时给判断、工具之间给阶段性结论、收尾给可见总结。
 *
 * 规则 1 只要求「有取舍、要判断方向」时先说一句：读一个文件、跑一条已知命令
 * 这类纯执行直接动手，把话留到结果出来后的那一段，避免简单任务也付一句前言。
 *
 * 为什么是这个扩展点（而不是别的）：
 *   - `systemPrompt.section()` 是 system 角色，**每次请求重新渲染**，不写入会话历史，
 *     因此不会被上下文压缩吞掉（m06933 抱怨的「一更新全没了」正是历史类注入的死因）；
 *   - 它不依赖任何内置预设的内部结构，只依赖一个公开服务，DSH 升级时不易失效；
 *   - 它不动身份句、不动 persona、不动工具集，纯粹追加一段输出规范。
 *
 * 兼容性：
 *   - standard / ptc / 自定义预设（persona 非 complete 模式）都会带上本 section；
 *   - minimal 极简模式使用 complete 固定系统提示，会抑制所有额外 section，
 *     因此极简模式下本插件不生效（README 已注明）。
 *
 * 子代理：这段文案的读者是**人**，而子代理的消费者是**父代理**。默认不给子代理
 * 注册任何文本（section 返回空串，`renderPrompt` 会整段丢弃，零 token 开销）。
 * 需要时可用 `subagentText` 显式给子代理另一套文案。
 *
 * @module output-interleave
 */

/** 插件名（与包名一致）。 */
export const name = 'output-interleave'

/** 依赖 DSH 的系统提示词注册表服务。 */
export const inject = ['systemPrompt']

/** section 名称：第一方与常见第三方都不用这个前缀。 */
export const SECTION_NAME = 'output:interleave'

/** 默认顺序：persona 后缀 10200、thinking-language 10300 之后。 */
export const DEFAULT_ORDER = 10400

const TEXT_ZH = `## 输出方式：边做边说，结论看得见

用户看不到你的 reasoning 通道，只看得到工具调用和你的正文。因此：

1. **工具结果返回后，先写一行判断。** 一行就够：结果证实还是推翻了上一步判断、下一步因此怎么走；第一次动手前没有结果可读，就先写你要验证什么。没有例外——两次工具调用之间一条正文都没有，就是违规；纯执行也一样，一句话带过。自检：发下一次工具调用前，先回看上一段正文，没有就先补一行。
2. **结果改变判断就补一段，没改变就继续。** 工具结果确认、推翻或改变了判断时，写明是哪个具体事实导致的；没有变化就继续做，**不要把上一段说过的判断换个说法重复**，那是噪音。

「可见正文」指普通回复正文，不是 reasoning、不是工具返回值、不是状态行。`

const TEXT_EN = `## Output style: narrate while working, keep conclusions visible

The user cannot see your reasoning channel—only your tool calls and your message text. So:

1. **After tool results come back, write one line of judgment.** One line is enough: whether the result confirmed or overturned your previous judgment and where that leads; before the first call there is no result to read, so write what you will verify. No exceptions—two tool calls with no visible text between them is a violation; plain execution counts too, one sentence is fine. Self-check before each next tool call: if there is no visible text above, add one.
2. **When a result changes your judgment, add a paragraph; otherwise keep going.** Name the concrete fact that confirmed, overturned, or changed it. If nothing changed, keep working—**do not restate the judgment you already gave**, reworded. That is noise.

"Visible text" means ordinary message text—not reasoning, not tool output, not a status line.`

const LANGUAGES = ['zh', 'en']

/** 取一个合法枚举值，非法或缺失时回退到默认值。 */
function pick(value, choices, fallback) {
  return choices.includes(value) ? value : fallback
}

/**
 * 归一化插件配置。
 * @param {unknown} input - cordis.patch.yml 里的 config。
 * @returns {{enabled: boolean, language: 'zh'|'en', text: string, subagentText: string, order: number}}
 */
export function resolveConfig(input) {
  const config = input !== null && typeof input === 'object' ? input : {}
  const order = Number(config.order)
  return {
    enabled: config.enabled === undefined ? true : Boolean(config.enabled),
    language: pick(config.language, LANGUAGES, 'zh'),
    text: typeof config.text === 'string' ? config.text.trim() : '',
    // 子代理默认不带文案：读者是父代理，不是人。
    subagentText: typeof config.subagentText === 'string' ? config.subagentText.trim() : '',
    order: Number.isFinite(order) && order >= 0 ? order : DEFAULT_ORDER,
  }
}

/**
 * 生成注入系统提示词的文本；空字符串表示不注册 section。
 * @param {{enabled: boolean, language: 'zh'|'en', text: string, subagentText: string, order: number}} config - 归一化配置。
 * @returns {string}
 */
export function buildSectionText(config) {
  if (config.text !== '') return config.text
  return config.language === 'en' ? TEXT_EN : TEXT_ZH
}

/**
 * 判断一次提示词组装是否属于子代理。
 *
 * `assembleContextFor(agent, signal)` 会同时设置 `agent` 与 `scope`，因此 section
 * 的函数形式能拿到发起这次组装的 agent。委派深度有两处来源，取较大值：
 * 运行时的 `options.subagentDepth`，以及持久化的 `session.header.delegationDepth`
 * （后者是权威且单调的，恢复出来的子代理不会因为拿到新 options 而被当作顶层）。
 * @param {{agent?: unknown}} context - 一次组装的上下文。
 * @returns {boolean}
 */
export function isSubagentAssembly(context) {
  const agent = context === null || typeof context !== 'object' ? undefined : context.agent
  if (agent === null || typeof agent !== 'object') return false
  const runtime = agent.options?.subagentDepth
  const persisted = agent.session?.header?.delegationDepth
  const depth = Math.max(
    Number.isSafeInteger(persisted) ? persisted : 0,
    Number.isSafeInteger(runtime) ? runtime : 0,
  )
  return depth > 0
}

/**
 * 插件入口：注册输出方式 section。
 * @param {object} ctx - Cordis 插件上下文。
 * @param {unknown} rawConfig - cordis.patch.yml 里的 config。
 */
export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  if (!config.enabled) return
  const text = buildSectionText(config)
  if (text === '' && config.subagentText === '') return
  // 按组装上下文取文本：子代理拿到 subagentText（默认空串，被 renderPrompt 丢弃）。
  const textFor = context => (isSubagentAssembly(context) ? config.subagentText : text)
  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: SECTION_NAME,
        order: config.order,
        text: textFor,
        // 纯自然语言，禁止 {{...}} 变量插值，避免用户自定义 text 被误解析。
        interpolate: false,
      }),
    'output-interleave:section',
  )
}

const plugin = { name, inject, apply }
export default plugin
