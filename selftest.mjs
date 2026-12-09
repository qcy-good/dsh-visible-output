/**
 * 判定逻辑自检（小项目规范第 125 条）。
 *
 * 本插件原先「产出是一段固定文案」，所以没有这个文件。现在它按组装上下文
 * 决定注不注入（子代理拿空串），属于「按会话状态动态生成文案」——交接文档
 * 第 8 节要求引入这类逻辑必须补自检，故有此文件。
 *
 * 只测纯函数：配置归一化、文案选择、子代理判定。不启动 Host、不发请求、
 * 不读会话文件——任何机器上秒级跑完。
 *
 *   node selftest.mjs
 *
 * 红了就不要发版。每修一个判定类 bug，就往这里补一条用例，只增不减。
 * 当前 35 条（v0.2.7 起「连续无正文」台账与违规提醒也由断言守；v0.2.8 起 next-turn
 * 提醒的 source 形状也由断言守——写错 source 会让宿主整轮持久化失败，插件自己 catch 不住）。
 */
import assert from 'node:assert/strict';

import {
  DEFAULT_ORDER,
  SECTION_NAME,
  SOURCE_KIND,
  SUMMARY_MAX_CHARS,
  VIOLATION_STREAK,
  apply,
  buildSectionText,
  createVisibleLedger,
  hasVisibleText,
  isSubagentAssembly,
  reminderFor,
  reminderMessage,
  resolveConfig,
  textWithReminder,
} from './index.js';

let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  PASS  ' + name);
  } catch (error) {
    failures.push({ name, message: error.message });
    console.log('  FAIL  ' + name);
  }
}

// ---------------------------------------------------------------- 配置归一化

check('配置：全缺省时启用、中文、内置文案、order 10400', () => {
  const c = resolveConfig(undefined);
  assert.equal(c.enabled, true);
  assert.equal(c.language, 'zh');
  assert.equal(c.text, '');
  assert.equal(c.subagentText, '');
  assert.equal(c.order, DEFAULT_ORDER);
});

check('配置：null 与非法类型按缺省处理，不抛错', () => {
  for (const input of [null, 42, 'x', true, []]) {
    const c = resolveConfig(input);
    assert.equal(c.enabled, true, `输入 ${JSON.stringify(input)}`);
    assert.equal(c.language, 'zh');
  }
});

check('配置：enabled 显式 false 时为 false', () => {
  assert.equal(resolveConfig({ enabled: false }).enabled, false);
  // 非布尔真值按 Boolean() 收，与旧行为一致。
  assert.equal(resolveConfig({ enabled: 0 }).enabled, false);
});

check('配置：language 只认 zh/en，其它回退 zh', () => {
  assert.equal(resolveConfig({ language: 'en' }).language, 'en');
  assert.equal(resolveConfig({ language: 'zh' }).language, 'zh');
  assert.equal(resolveConfig({ language: 'ja' }).language, 'zh');
  assert.equal(resolveConfig({ language: null }).language, 'zh');
});

check('配置：order 非法时回退 10400，合法 0 要保留', () => {
  assert.equal(resolveConfig({ order: 123 }).order, 123);
  assert.equal(resolveConfig({ order: 0 }).order, 0);
  assert.equal(resolveConfig({ order: -1 }).order, DEFAULT_ORDER);
  assert.equal(resolveConfig({ order: NaN }).order, DEFAULT_ORDER);
  assert.equal(resolveConfig({ order: Infinity }).order, DEFAULT_ORDER);
  assert.equal(resolveConfig({ order: '9000' }).order, 9000);
});

check('配置：text / subagentText 非字符串当空串，字符串去首尾空白', () => {
  assert.equal(resolveConfig({ text: '  hi  ' }).text, 'hi');
  assert.equal(resolveConfig({ text: 123 }).text, '');
  assert.equal(resolveConfig({ subagentText: ' x ' }).subagentText, 'x');
  assert.equal(resolveConfig({ subagentText: null }).subagentText, '');
});

// ---------------------------------------------------------------- 文案选择

check('文案：text 非空时完全替换内置文案', () => {
  const c = resolveConfig({ text: '自定义' });
  assert.equal(buildSectionText(c), '自定义');
});

check('文案：text 为空时按 language 取内置文案', () => {
  const zh = buildSectionText(resolveConfig({ language: 'zh' }));
  const en = buildSectionText(resolveConfig({ language: 'en' }));
  assert.ok(zh.length > 0 && en.length > 0);
  assert.notEqual(zh, en);
  assert.ok(zh.includes('可见正文'), '中文文案应含「可见正文」');
});

check('文案：内置文案不含 {{ }}，否则 interpolate:false 之外的地方会被误解析', () => {
  for (const language of ['zh', 'en']) {
    const t = buildSectionText(resolveConfig({ language }));
    assert.ok(!/\{\{/.test(t), `${language} 文案含 {{`);
  }
});

check('文案：内置中文文案保持在性能预算内（<= 700 字符，含通道分工）', () => {
  // 交接文档 7.1：每轮 system 段约 200~300 token。字符数是最直接的上界，
  // 超了就该问「这段是不是每轮都得带」。
  const t = buildSectionText(resolveConfig({ language: 'zh' }));
  assert.ok(t.length <= 700, `实际 ${t.length} 字符`);
});

check('文案：规则 1 要求每个工具批次开头必给一行判断，不可省略', () => {
  // v0.2.2：用户反馈上一版「有取舍才说」被模型当成沉默许可证，整段只剩工具行；
  // 规则 1 改为每批次开头必说一行，并用锚点词守住，防止再退回成可选。
  // v0.2.5：再加自检句——发工具调用前先回看上一段正文，模型照做才不容易滑回工具行。
  // v0.2.6：锚点从「批次开头」换成「工具结果返回」——结果返回是每轮必然经过的事件，
  // 比模型自定义的批次更硬；只换锚点，不加字数。
  const zh = buildSectionText(resolveConfig({ language: 'zh' }));
  assert.ok(zh.includes('工具结果返回后'), '中文规则 1 应把锚点放在工具结果返回');
  assert.ok(zh.includes('没有例外'), '中文规则 1 应写明没有例外');
  assert.ok(zh.includes('自检'), '中文规则 1 应带自检句，提醒发工具调用前回看正文');
  assert.ok(zh.includes('反例'), '中文规则 1 应点名「先回一句开始做再连跑十几步」这个绕法');
  assert.ok(zh.includes('不要把上一段说过的判断换个说法重复'), '中文规则 2 仍应禁止复述');
  const en = buildSectionText(resolveConfig({ language: 'en' }));
  assert.ok(en.includes('After tool results'), '英文规则 1 应把锚点放在工具结果返回');
  assert.ok(en.includes('No exceptions'), '英文规则 1 应写明没有例外');
  assert.ok(en.includes('Anti-pattern'), '英文规则 1 应写明反例');
});

// -------------------------------------------------------------- 可见正文台账

const textPart = { type: 'text', text: '先写一行判断' };
const emptyTextPart = { type: 'text', text: '   ' };
const toolPart = { type: 'tool-call', id: 'call_1', name: 'read' };
const reasoningPart = { type: 'reasoning', text: '想一下' };

check('台账：带正文的步清零，纯工具步开始累计', () => {
  const ledger = createVisibleLedger();
  ledger.noteMessage('s1', 1, [toolPart]);
  assert.equal(ledger.streak('s1'), 1);
  ledger.noteMessage('s1', 2, [reasoningPart, textPart, toolPart]);
  assert.equal(ledger.streak('s1'), 0, '有 text 部件的步应清零');
});

check('台账：只有空白 text 部件不算可见正文', () => {
  const ledger = createVisibleLedger();
  ledger.noteMessage('s1', 1, [emptyTextPart, toolPart]);
  assert.equal(ledger.streak('s1'), 1);
});

check('台账：同一步的重试消息只算一次', () => {
  const ledger = createVisibleLedger();
  ledger.noteMessage('s1', 3, [toolPart]);
  ledger.noteMessage('s1', 3, [toolPart]);
  assert.equal(ledger.streak('s1'), 1);
  ledger.noteMessage('s1', 4, [toolPart]);
  assert.equal(ledger.streak('s1'), 2);
});

check('台账：没有工具也没有正文的步不计（避免空消息抬计数）', () => {
  const ledger = createVisibleLedger();
  ledger.noteMessage('s1', 1, [reasoningPart]);
  assert.equal(ledger.streak('s1'), 0);
});

check('台账：新用户消息 / 会话销毁会清零；会话之间互不干扰', () => {
  const ledger = createVisibleLedger();
  ledger.noteMessage('s1', 1, [toolPart]);
  ledger.noteMessage('s1', 2, [toolPart]);
  ledger.noteMessage('s2', 1, [toolPart]);
  assert.equal(ledger.streak('s1'), 2);
  ledger.newTurn('s1');
  assert.equal(ledger.streak('s1'), 0);
  assert.equal(ledger.streak('s2'), 1);
  ledger.noteMessage('s2', 2, [toolPart]);
  ledger.forget('s2');
  assert.equal(ledger.streak('s2'), 0);
});

check('提醒：阈值以下不出，阈值起按步数点名，语言分开', () => {
  assert.equal(VIOLATION_STREAK, 2);
  assert.equal(reminderFor(0, 'zh'), '');
  assert.equal(reminderFor(1, 'zh'), '');
  assert.ok(reminderFor(2, 'zh').includes('连续 2 次'));
  assert.ok(reminderFor(5, 'zh').includes('连续 5 次'));
  assert.ok(reminderFor(2, 'en').includes('last 2 tool results'));
});

check('提醒：拼到原文末尾，原文不变', () => {
  const base = buildSectionText(resolveConfig({ language: 'zh' }));
  assert.equal(textWithReminder(base, 0, 'zh'), base);
  const withNote = textWithReminder(base, 2, 'zh');
  assert.ok(withNote.startsWith(base));
  assert.ok(withNote.includes('规则 1 的违规'));
});

// -------------------------------------------------------------- 子代理判定

check('子代理：空上下文 / 无 agent / agent 为 null 都判否', () => {
  assert.equal(isSubagentAssembly({}), false);
  assert.equal(isSubagentAssembly({ scope: {} }), false);
  assert.equal(isSubagentAssembly({ agent: null }), false);
  assert.equal(isSubagentAssembly({ agent: 'x' }), false);
  assert.equal(isSubagentAssembly(undefined), false);
  assert.equal(isSubagentAssembly(null), false);
});

check('子代理：深度 0（顶层）判否', () => {
  assert.equal(isSubagentAssembly({ agent: { options: {}, session: { header: {} } } }), false);
  assert.equal(isSubagentAssembly({
    agent: { options: { subagentDepth: 0 }, session: { header: { delegationDepth: 0 } } },
  }), false);
});

check('子代理：运行时 options.subagentDepth >= 1 判是', () => {
  assert.equal(isSubagentAssembly({ agent: { options: { subagentDepth: 1 } } }), true);
  assert.equal(isSubagentAssembly({ agent: { options: { subagentDepth: 3 } } }), true);
});

check('子代理：持久化 session.header.delegationDepth >= 1 判是', () => {
  // 恢复出来的子代理带新 options（深度可能为 0），只能靠 header 认。
  assert.equal(isSubagentAssembly({
    agent: { options: { subagentDepth: 0 }, session: { header: { delegationDepth: 2 } } },
  }), true);
});

check('子代理：两处来源取较大值，非法值当 0', () => {
  assert.equal(isSubagentAssembly({
    agent: { options: { subagentDepth: -1 }, session: { header: { delegationDepth: 1 } } },
  }), true);
  assert.equal(isSubagentAssembly({
    agent: { options: { subagentDepth: 1.5 }, session: { header: { delegationDepth: 0 } } },
  }), false);
  assert.equal(isSubagentAssembly({
    agent: { options: { subagentDepth: '2' }, session: { header: { delegationDepth: NaN } } },
  }), false);
});

check('子代理：agent 缺 session / options 时不抛错', () => {
  assert.equal(isSubagentAssembly({ agent: {} }), false);
  assert.equal(isSubagentAssembly({ agent: { session: {} } }), false);
  assert.equal(isSubagentAssembly({ agent: { session: { header: null } } }), false);
});

// ------------------------------------------------------------------ 注册行为

/** 最小 ctx 桩：记录注册到的 section 与事件订阅，并立即执行 effect。 */
function makeCtx() {
  const registered = [];
  const handlers = new Map();
  return {
    registered,
    handlers,
    ctx: {
      effect(fn) { fn(); },
      on(type, handler) { handlers.set(type, handler); },
      systemPrompt: {
        section(section) { registered.push(section); return () => {}; },
      },
    },
  };
}

check('注册：enabled:false 时完全不注册 section', () => {
  const { ctx, registered } = makeCtx();
  apply(ctx, { enabled: false });
  assert.equal(registered.length, 0);
});

check('注册：正常配置注册一个 section，名字与 order 正确', () => {
  const { ctx, registered } = makeCtx();
  apply(ctx, {});
  assert.equal(registered.length, 1);
  assert.equal(registered[0].name, SECTION_NAME);
  assert.equal(registered[0].order, DEFAULT_ORDER);
  assert.equal(registered[0].interpolate, false);
});

check('注册：text 与 subagentText 都为空时不注册（内置文案非空，故仍注册）', () => {
  // 内置文案存在，所以 text 为空也注册；这条守的是「不会误判成空」。
  const { ctx, registered } = makeCtx();
  apply(ctx, { text: '', subagentText: '' });
  assert.equal(registered.length, 1);
});

check('注册：text 是函数，按上下文返回人看的文案或子代理文案', () => {
  const { ctx, registered } = makeCtx();
  apply(ctx, { text: '给人看', subagentText: '给子代理看' });
  const section = registered[0];
  assert.equal(typeof section.text, 'function');
  // 顶层
  assert.equal(section.text({ agent: { options: {} } }), '给人看');
  // 子代理
  assert.equal(section.text({ agent: { options: { subagentDepth: 1 } } }), '给子代理看');
});

check('注册：订阅 session/event，两步无正文后 section 文本带违规提醒（端到端接线）', () => {
  const { ctx, handlers, registered } = makeCtx();
  apply(ctx, {});
  const feed = handlers.get('session/event');
  assert.equal(typeof feed, 'function', '应订阅 session/event');
  const session = { id: 's1', header: {} };
  const assistant = step => ({
    type: 'assistant/message',
    data: { step, message: { content: [{ type: 'tool-call', id: 'c' + step, name: 'read' }] } },
  });
  const readText = () =>
    registered[0].text({ agent: { options: {}, session: { id: 's1', header: {} } } });
  assert.ok(!readText().includes('连续 2 次'), '未违规时不应出现提醒');
  feed(session, assistant(1));
  assert.ok(!readText().includes('连续 2 次'), '一步未到阈值');
  feed(session, assistant(2));
  assert.ok(readText().includes('连续 2 次'), '连续两步无正文应点名');
  feed(session, { type: 'user/message', data: {} });
  assert.ok(!readText().includes('连续 2 次'), '新用户消息应清零');
});

check('注册：子代理默认拿到空串（由 renderPrompt 整段丢弃，零 token）', () => {
  const { ctx, registered } = makeCtx();
  apply(ctx, {});
  const text = registered[0].text;
  assert.equal(text({ agent: { options: { subagentDepth: 1 } } }), '');
  assert.ok(text({ agent: { options: {} } }).length > 0);
});

// ------------------------------------------------------- 下一步消息（next-step）投递

check('投递：消息 source 是合法的生产者 kind，绝不是裸 plugin（2026-12-09 事故）', () => {
  const message = reminderMessage(3, 'zh');
  assert.equal(message.role, 'user');
  assert.equal(message.source.kind, SOURCE_KIND);
  assert.equal(message.source.kind, 'plugin:visible-output');
  assert.notEqual(message.source.kind, 'plugin', 'v4 准入会拒绝裸 plugin，会话会整轮失败');
  assert.equal(message.source.form, 'notice');
  assert.ok(
    typeof message.source.summary === 'string'
      && message.source.summary.length > 0
      && message.source.summary.length <= SUMMARY_MAX_CHARS,
    'notice 必须带一行摘要且不超上限',
  );
  assert.equal(message.content[0].text, reminderFor(3, 'zh'));
  assert.equal(typeof message.id, 'string');
  assert.ok(message.id.length > 0);
});

check('投递：不足阈值不产出消息', () => {
  assert.equal(reminderMessage(0, 'zh'), undefined);
  assert.equal(reminderMessage(1, 'zh'), undefined);
  assert.equal(reminderMessage(2, 'zh').source.kind, 'plugin:visible-output');
  assert.ok(reminderMessage(2, 'en').source.summary.length <= SUMMARY_MAX_CHARS);
});

check('投递：连续 3 步无正文时改走 inbox.prepend(next-step)，系统区不再重复提醒', () => {
  const { ctx, handlers, registered } = makeCtx();
  apply(ctx, {});
  const feed = handlers.get('session/event');
  for (const step of [1, 2, 3]) {
    feed({ id: 's1', header: {} }, {
      type: 'assistant/message',
      data: { step, message: { content: [{ type: 'tool-call', id: 'c' + step, name: 'read' }] } },
    });
  }
  const calls = [];
  const agent = {
    options: {},
    session: { id: 's1', header: {} },
    inbox: { prepend(target, message) { calls.push({ target, message }); } },
  };
  const text = registered[0].text({ agent });
  assert.equal(calls.length, 1, '应投递一次');
  assert.equal(calls[0].target, 'next-step');
  assert.equal(calls[0].message.source.kind, 'plugin:visible-output');
  assert.ok(!text.includes('连续 3 次'), '已改投 next-step，系统区不该再带同一句');
  // 同一 streak 不重复投递
  registered[0].text({ agent });
  assert.equal(calls.length, 1, '同一 streak 只投一次');
});

check('投递：inbox 抛错时退回系统区提醒，不把异常抛给提示词组装', () => {
  const { ctx, handlers, registered } = makeCtx();
  apply(ctx, {});
  const feed = handlers.get('session/event');
  for (const step of [1, 2, 3]) {
    feed({ id: 's2', header: {} }, {
      type: 'assistant/message',
      data: { step, message: { content: [{ type: 'tool-call', id: 'c' + step, name: 'read' }] } },
    });
  }
  const agent = {
    options: {},
    session: { id: 's2', header: {} },
    inbox: { prepend() { throw new Error('boom'); } },
  };
  const text = registered[0].text({ agent });
  assert.ok(text.includes('连续 3 次'), '投递失败应退回系统区提醒');
});

// -------------------------------------------------------------- 预算守门

check('预算：子代理空串意味着 renderPrompt 的 filter 会丢掉整段', () => {
  // 复刻 renderPrompt 的关键一步：空文本不进最终提示词。
  const sections = [
    { text: '前一段' },
    { text: '' },
    { text: '后一段' },
  ];
  const rendered = sections.map(s => s.text).filter(t => t.length > 0).join('\n\n');
  assert.equal(rendered, '前一段\n\n后一段');
});

check('hasVisibleText：含非空 text 部件算有正文', () => {
  assert.equal(hasVisibleText([{ type: 'reasoning', text: '想' }, { type: 'text', text: '判断' }]), true);
});

check('hasVisibleText：只有 reasoning 不算正文', () => {
  assert.equal(hasVisibleText([{ type: 'reasoning', text: '想' }, { type: 'tool-call' }]), false);
});

check('hasVisibleText：只有 tool-call 不算正文', () => {
  assert.equal(hasVisibleText([{ type: 'tool-call' }]), false);
});

check('hasVisibleText：空白 text 不算正文', () => {
  assert.equal(hasVisibleText([{ type: 'text', text: '   ' }]), false);
});

console.log('');
if (failures.length > 0) {
  console.log(`${failures.length} 条失败，${passed} 条通过：`);
  for (const f of failures) console.log(`  - ${f.name}: ${f.message}`);
  process.exit(1);
}
console.log(`全部通过（${passed} 条）。`);
