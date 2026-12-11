/**
 * dsh-visible-output — 让 agent 的推理过程在对话里看得见。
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
 * @module dsh-visible-output
 */

/** 插件名（与包名一致）。 */
export const name = 'dsh-visible-output'
/** 依赖 DSH 的系统提示词注册表服务。 */
export const inject = ['systemPrompt']

/** section 名称：第一方与常见第三方都不用这个前缀。 */
export const SECTION_NAME = 'output:interleave'

/** 默认顺序：persona 后缀 10200、thinking-language 10300 之后。 */
export const DEFAULT_ORDER = 10400

const TEXT_ZH = `## 输出方式：边做边说，结论看得见

用户看不到你的 reasoning 通道，只看得到工具调用和你的正文。因此：

1. **工具结果返回后，先写一行判断。** 一行就够：结果证实还是推翻了上一步判断、下一步因此怎么走；第一次动手前没有结果可读，就先写你要验证什么。没有例外——两次工具调用之间一条正文都没有，就是违规；纯执行也一样，一句话带过。自检：发下一次工具调用前，先回看上一段正文，没有就先补一行。反例：先回一句「开始做」，然后连跑十几个工具才再说话——那不算一个批次，每一步都该有判断。提醒出现时直接按它写判断，不要先应一声。
2. **结果改变判断就补一段，没改变就继续。** 工具结果确认、推翻或改变了判断时，写明是哪个具体事实导致的；没有变化就继续做，**不要把上一段说过的判断换个说法重复**，那是噪音。

「正文」指普通回复内容，不是 reasoning、不是工具返回值、不是状态行。`

const TEXT_EN = `## Output style: narrate while working, keep conclusions visible

The user cannot see your reasoning channel—only your tool calls and your message text. So:

1. **After tool results come back, write one line of judgment.** One line is enough: whether the result confirmed or overturned your previous judgment and where that leads; before the first call there is no result to read, so write what you will verify. No exceptions—two tool calls with no visible text between them is a violation; plain execution counts too, one sentence is fine. Self-check before each next tool call: if there is no visible text above, add one. Anti-pattern: one "starting now" line followed by a dozen tool calls—that is not a batch, every step needs its judgment. When this reminder appears, write the judgment; do not acknowledge it.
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
 * @returns {{enabled: boolean, language: 'zh'|'en', text: string, subagentText: string, order: number, reminder: boolean}}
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
    // 违规提醒开关。代码缺省 false（配置缺失时不开，避免把不确定的判定强加给新装用户）；
    // 随包 cordis.patch.yml 显式写 true，所以安装后默认开启。开启后的文本变化由
    // 台账的「每回合最多一次」守住（见 textFor 与 createVisibleLedger）。
    reminder: config.reminder === undefined ? false : Boolean(config.reminder),
  }
}

/**
 * 这条事件是不是「用户真正开启了一轮」。
 *
 * DSH 会在回合中途注入各类 `user/message`（`time-context`、`runtime-context`、
 * `tool-jobs`、`skill-catalog` 等），它们的 source.kind 不是 `user`。若把它们也当作
 * 新回合，插件就会在回合中途刷新 streak 快照，导致系统提示词在同一回合内反复变化——
 * 正是 0.2.16 想消除、却没消掉的抖动。
 * @param {{type?: string, data?: {source?: {kind?: string}}}} event - 会话事件。
 * @returns {boolean}
 */
export function isRealUserTurn(event) {
  if (!event || event.type !== 'user/message') return false
  return /* 真用户输入 */ event.data?.source?.kind === 'user'
}

/**
 * `turn/start` 自带的回合号；不是该事件或回合号非法时返回 null。
 *
 * 为什么还要认 `turn/start`：真实会话日志里它紧跟用户消息出现（每个回合一次），
 * 但某些入口（导入会话、API 调用）的 `user/message` 可能没有 `source.kind`。
 * 两个信号一起用，回合边界才不依赖单一字段；重复到达的同号事件由台账忽略。
 * @param {{type?: string, data?: {turn?: unknown}}} event - 会话事件。
 * @returns {number|null}
 */
export function turnNumberOf(event) {
  if (!event || event.type !== 'turn/start') return null
  const turn = event.data?.turn
  return Number.isSafeInteger(turn) ? turn : null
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

/** 连续无正文的工具步到几步就在下一次提示词里点名。2 步足够判定，不至于把偶发当违规。 */
export const VIOLATION_STREAK = 2

/**
 * 违规提醒。只在台账确认「连续 ≥ 2 步工具结果返回后没有正文」时才返回非空，
 * 正常轮次不出现——否则提醒会变成每轮都带的噪音，被模型当背景。
 * @param {number} streak - 连续无正文步数。
 * @param {'zh'|'en'} language - 文案语言。
 * @returns {string}
 */
export function reminderFor(streak, language) {
  if (!Number.isSafeInteger(streak) || streak < VIOLATION_STREAK) return ''
  return language === 'en'
    ? `**Note: the last ${streak} tool results came back with no visible text — that is a rule 1 violation. Your next output must be a judgment line; write it before calling a tool again.**`
    : `**注意：刚才连续 ${streak} 次工具结果返回后都没有可见正文——这是规则 1 的违规。下一条输出必须是判断句，写完再调工具。**`
}

/**
 * 把一段已生成的提醒拼到 section 文本末尾；空串原样返回。
 * @param {string} base - 正常文案。
 * @param {string} note - `reminderFor` 的结果，或空串。
 * @returns {string}
 */
export function textWithNote(base, note) {
  return note === '' ? base : base + '\n\n' + note
}

/**
 * 按 streak 直接拼提醒（不经过「每回合一次」的节流）。
 * 只给断言与外部复算用；`apply` 的 `textFor` 走 `ledger.noteForTurn` + `textWithNote`。
 * @param {string} base - 正常文案。
 * @param {number} streak - 当前会话连续无正文步数。
 * @param {'zh'|'en'} language - 文案语言。
 * @returns {string}
 */
export function textWithReminder(base, streak, language) {
  return textWithNote(base, reminderFor(streak, language))
}

/**
 * 这条 assistant 消息里有没有可读正文。
 * @param {unknown} content - `assistant/message` 的部件数组。
 * @returns {boolean}
 */
export function hasVisibleText(content) {
  const parts = Array.isArray(content) ? content : []
  return parts.some(
    part => part && part.type === 'text' && typeof part.text === 'string' && part.text.trim() !== '',
  )
}

/**
 * 可见正文台账：按会话记「连续多少步的 assistant 消息只有工具调用、没有正文」。
 *
 * 为什么放在模块级工厂：与 turn-cost-footer 同样的教训——闭包里的逻辑从外部测不到，
 * 只能靠复刻算法当测试，那等于没测。这里只做纯计算，事件形态由 apply 的订阅喂进来。
 * 事件形态来自会话日志实测：`assistant/message` 的 `data.message.content` 是部件数组，
 * 部件 `type` 为 `reasoning` / `text` / `tool-call` 之一。
 *
 * v0.2.18 起多一格状态：`turnNotes` 记「本回合已经用掉的那一次文本变化」。提醒因此能在
 * 回合中途出现（v0.2.16 要等下一回合，纠正不了当下），但每回合最多变一次（v0.2.13 是
 * 每步都变，正是「回合中断」的嫌疑源）。两个版本各站一头，这里取折中。
 * @returns {{
 *   noteMessage: (sessionId: string, step: number, content: unknown) => void,
 *   newTurn: (sessionId: string, turnNumber?: number) => boolean,
 *   streak: (sessionId: string) => number,
 *   noteForTurn: (sessionId: string, streak: number, language: 'zh'|'en') => string,
 *   forget: (sessionId: string) => void,
 * }}
 */
export function createVisibleLedger() {
  /** sessionId -> 连续无正文步数 */
  const streaks = new Map()
  /** sessionId -> 最近计入的 step（同一 step 的重试消息只算一次） */
  const lastSteps = new Map()
  /** sessionId -> 本回合已发出的提醒（有值即表示这一回合的「一次变化」用掉了） */
  const turnNotes = new Map()
  /** sessionId -> 最近一次 turn/start 的回合号（重复的重试事件不重置回合） */
  const turnNumbers = new Map()
  // 清 streak 不等于清「本回合已发出的提醒」：提醒一旦生成，本回合内必须保持不变
  // （v0.2.19 修复。v0.2.18 在这里连带删了 turnNotes，模型下一句正文就把提醒清掉，
  // 于是同一回合出现「有→无」两次变化——实测复现，正是要消灭的抖动）。
  const clearStreak = key => {
    streaks.delete(key)
    lastSteps.delete(key)
  }
  const clear = key => {
    clearStreak(key)
    turnNotes.delete(key)
  }
  return {
    noteMessage(sessionId, step, content) {
      const key = String(sessionId || '')
      if (key === '') return
      const parts = Array.isArray(content) ? content : []
      const hasText = hasVisibleText(parts)
      const hasTool = parts.some(part => part && part.type === 'tool-call')
      // 有正文、或这一步根本没有工具调用（纯文本收尾），都视为「这一轮说过话了」：
      // 只把连续无正文计数归零，已发出的提醒留到回合结束。
      if (hasText || !hasTool) {
        clearStreak(key)
        return
      }
      if (lastSteps.get(key) === step) return
      lastSteps.set(key, step)
      streaks.set(key, (streaks.get(key) || 0) + 1)
    },
    /**
     * 开启新回合。`turnNumber` 是 `turn/start` 自带的回合号；同一回合号重复到达
     * （重试、重放）时直接忽略，避免把本回合已用掉的那一次变化又还回去。
     * @param {string} sessionId - 会话 id。
     * @param {number} [turnNumber] - `turn/start` 的回合号；真用户消息不带。
     * @returns {boolean} 这次调用是否真的重置了回合。
     */
    newTurn(sessionId, turnNumber) {
      const key = String(sessionId || '')
      if (key === '') return false
      if (Number.isSafeInteger(turnNumber)) {
        if (turnNumbers.get(key) === turnNumber) return false
        turnNumbers.set(key, turnNumber)
      }
      clear(key)
      return true
    },
    streak(sessionId) {
      return streaks.get(String(sessionId || '')) || 0
    },
    /**
     * 本回合要拼的提醒：首次达到阈值时生成并记住它，之后整个回合原样返回。
     * 未达阈值返回空串、且不占名额——所以「违规两步、随即合规」不会留下提醒。
     * @param {string} sessionId - 会话 id。
     * @param {number} streak - 当前连续无正文步数。
     * @param {'zh'|'en'} language - 文案语言。
     * @returns {string}
     */
    noteForTurn(sessionId, streak, language) {
      const key = String(sessionId || '')
      if (key === '') return ''
      const stored = turnNotes.get(key)
      if (stored !== undefined) return stored
      const note = reminderFor(streak, language)
      if (note === '') return ''
      turnNotes.set(key, note)
      return note
    },
    forget(sessionId) {
      const key = String(sessionId || '')
      clear(key)
      turnNumbers.delete(key)
    },
  }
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
  /**
   * 只订阅、不改历史：事件用于累计「连续无正文」的步数，提醒在下一次组装 section
   * 时注入。assistant/message 的 content 是部件数组，text 部件为空就说明这一步没写字。
   * 回合边界同时认 `turn/start`（带回合号，可靠）与真用户消息（兜底）。
   */
  const ledger = createVisibleLedger()
  ctx.on('session/event', (session, event) => {
    const sid = session && session.id
    if (!sid || !event) return
    // 子代理的步骤不计：它们的读者是父代理，且我们的 section 默认不给它们文案。
    if (session.header && session.header.origin === 'subagent') return
    // 回合边界有两个信号：`turn/start` 的回合号变化，或真用户消息。注入的
    // time-context 等不算新回合；同一回合号重复到达（重试）也不重置——否则本回合
    // 已经用掉的那一次文本变化会被「还回去」，同一回合可能变两次。
    if (event.type === 'turn/start' || isRealUserTurn(event)) {
      ledger.newTurn(sid, turnNumberOf(event))
      return
    }
    if (event.type === 'assistant/message') {
      const data = event.data || {}
      const message = data.message || {}
      ledger.noteMessage(sid, data.step, message.content)
      return
    }
    if (event.type === 'session/disposed') ledger.forget(sid)
  })

  const textFor = context => {
    if (isSubagentAssembly(context)) return config.subagentText
    const agent = context && context.agent
    const sid = agent && agent.session && agent.session.id
    if (!config.reminder || !sid) return text
    // 每回合最多变一次：第一次达到阈值时生成提醒，之后整回合复用同一串文本。
    // 这样既有回合内纠偏（v0.2.16 要等下一回合），又不会像 v0.2.13 那样每步都变。
    const note = ledger.noteForTurn(sid, ledger.streak(sid), config.language)
    // 提醒只在系统段追加：不投递会话消息、不占用队列，模型每次调用前都能看到。
    return textWithNote(text, note)
  }
  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: SECTION_NAME,
        order: config.order,
        text: textFor,
        // 纯自然语言，禁止 {{...}} 变量插值，避免用户自定义 text 被误解析。
        interpolate: false,
      }),
    'dsh-visible-output:section',
  )
}

const plugin = { name, inject, apply }
export default plugin
