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
 * 当前 38 条（v0.2.7 起「连续无正文」台账与违规提醒由断言守；v0.2.11 起提醒只追加在
 * 系统段，不再往会话投递消息——投递会以用户气泡形式迟到，用户已明确否决；v0.2.13
 * 起 README 与注入文案由用例强制同步，防止再出漂移）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  DEFAULT_ORDER,
  SECTION_NAME,
  VIOLATION_STREAK,
  apply,
  buildSectionText,
  createVisibleLedger,
  hasVisibleText,
  isSubagentAssembly,
  reminderFor,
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
  assert.ok(zh.includes('「正文」指普通回复内容'), '中文文案应把「正文」定义为普通回复内容');
});

check('文案：内置文案不含 {{ }}，否则 interpolate:false 之外的地方会被误解析', () => {
  for (const language of ['zh', 'en']) {
    const t = buildSectionText(resolveConfig({ language }));
    assert.ok(!/\{\{/.test(t), `${language} 文案含 {{`);
  }
});

check('文案：内置中文文案保持在性能预算内（<= 700 字符）', () => {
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
  assert.ok(zh.includes('提醒出现时直接按它写判断'), '中文规则 1 应写「直接按提醒写判断」');
  assert.ok(!zh.includes('回一句「继续」'), '中文规则 1 不应再给「继续」这个词做回显目标');
  assert.ok(zh.includes('不要把上一段说过的判断换个说法重复'), '中文规则 2 仍应禁止复述');
  const en = buildSectionText(resolveConfig({ language: 'en' }));
  assert.ok(en.includes('After tool results'), '英文规则 1 应把锚点放在工具结果返回');
  assert.ok(en.includes('No exceptions'), '英文规则 1 应写明没有例外');
  assert.ok(en.includes('Anti-pattern'), '英文规则 1 应写明反例');
});

check('文案：README 与注入文案同步（防漂移）', () => {
  // v0.2.13：这句曾只活在 index.js，README 漏了它，用户按 README 判断时以为没有。
  // 以后两边必须同时出现；任何一边改了另一边没改，这里会红。
  const zh = buildSectionText(resolveConfig({ language: 'zh' }));
  const readme = readFileSync(new URL('./README.md', import.meta.url), 'utf8');
  assert.ok(zh.includes('提醒出现时直接按它写判断'), '注入文案应包含「直接按提醒写判断」');
  assert.ok(readme.includes('提醒出现时直接按它写判断'), 'README 应包含同一句');
  assert.ok(!zh.includes('回一句「继续」'), '注入文案不应再给「继续」做回显目标');
  assert.ok(!readme.includes('回一句「继续」'), 'README 不应再给「继续」做回显目标');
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

check('台账：新用户消息会先快照 streak 再清零；会话之间互不干扰', () => {
  const ledger = createVisibleLedger();
  ledger.noteMessage('s1', 1, [toolPart]);
  ledger.noteMessage('s1', 2, [toolPart]);
  ledger.noteMessage('s2', 1, [toolPart]);
  assert.equal(ledger.streak('s1'), 2);
  ledger.newTurn('s1');
  assert.equal(ledger.streak('s1'), 0);
  assert.equal(ledger.turnStreak('s1'), 2, '新回合应保留上一回合结束时的 streak 快照');
  assert.equal(ledger.turnStreak('s2'), 0);
  assert.equal(ledger.streak('s2'), 1);
  ledger.noteMessage('s2', 2, [toolPart]);
  ledger.forget('s2');
  assert.equal(ledger.streak('s2'), 0);
  assert.equal(ledger.turnStreak('s2'), 0, '会话销毁清掉快照');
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

check('注册：section 文本用回合开始快照，回合内不随步骤变化（端到端接线）', () => {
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
  feed(session, { type: 'user/message', data: {} });
  feed(session, assistant(1));
  feed(session, assistant(2));
  const midTurn = readText();
  assert.ok(!midTurn.includes('连续 2 次'), '回合内即使违规也不改系统段');
  feed(session, assistant(3));
  assert.equal(readText(), midTurn, '同一回合内 section 文本必须恒定');
  feed(session, { type: 'user/message', data: {} });
  assert.ok(readText().includes('连续 3 次'), '下一回合开始才带上一回合累计的提醒');
  feed(session, { type: 'user/message', data: {} });
  assert.ok(!readText().includes('连续'), '再下一回合（上一回合有正文/清零后）提醒消失');
});

check('注册：子代理默认拿到空串（由 renderPrompt 整段丢弃，零 token）', () => {
  const { ctx, registered } = makeCtx();
  apply(ctx, {});
  const text = registered[0].text;
  assert.equal(text({ agent: { options: { subagentDepth: 1 } } }), '');
  assert.ok(text({ agent: { options: {} } }).length > 0);
});

// ------------------------------------------------ 提醒只在系统段（不投递会话）

check('提醒：违规只在下一回合的 section 里追加，不往会话投递任何消息', () => {
  const { ctx, handlers, registered } = makeCtx();
  apply(ctx, {});
  const feed = handlers.get('session/event');
  feed({ id: 's1', header: {} }, { type: 'user/message', data: {} });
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
  const before = registered[0].text({ agent });
  assert.ok(!before.includes('连续'), '回合内不拼提醒，保持系统段恒定');
  feed({ id: 's1', header: {} }, { type: 'user/message', data: {} });
  const text = registered[0].text({ agent });
  assert.ok(text.includes('连续 3 次'), '下一回合系统段应带上一回合累计的提醒');
  assert.equal(calls.length, 0, '不得往会话投递任何消息（用户否决投递形态）');
  assert.ok(!text.includes('通道分工'), '通道分工段已删除');
});

check('提醒：阈值 2 起步，文案点名「下一条输出必须是判断句」', () => {
  assert.equal(reminderFor(1, 'zh'), '');
  assert.ok(reminderFor(2, 'zh').includes('下一条输出必须是判断句'));
  assert.ok(reminderFor(3, 'en').includes('next output must be a judgment line'));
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
