export const commandDescription = 'Local CLI 全局开关：/lc on 官方，/lc off Pi；session on|off 仅当前对话';

const argumentsList = [
  ['on', '全局官方模式 / Global Official：官方工具、MCP、技能和插件'],
  ['off', '全局 Pi 模式 / Global Pi：使用 Pi 工具'],
  ['mode', '打开全局模式菜单 / Choose global execution mode'],
  ['mode official', '全局切换到官方模式 / Global Official CLI mode'],
  ['mode pi', '全局切换到 Pi 模式 / Global Pi tool mode'],
  ['session', '只为当前对话选择模式 / Choose session override'],
  ['session on', '仅当前对话使用官方模式 / Official for this chat only'],
  ['session off', '仅当前对话使用 Pi 模式 / Pi for this chat only'],
  ['session default', '当前对话恢复跟随全局 / Follow global mode again'],
  ['handoff', '切换官方模式上下文交接 / Choose context handoff'],
  ['handoff on', '开启切入官方模式时自动带入上文 / Auto hand off Pi context'],
  ['handoff off', '关闭自动带入上文 / Disable Pi context handoff'],
  ['status', '查看当前任务 / Current task'],
  ['usage', '查看上下文、用量和额度 / Usage and quota'],
  ['stop', '停止官方任务 / Stop native task'],
  ['new', '下次开启新的官方会话 / New native session'],
  ['send', '提交原文 / Send raw input'],
  ['doctor', '查看 CLI 检测结果 / Diagnostics'],
  ['doctor probe', '刷新模型目录，不推理 / Probe model catalogs'],
  ['help', '查看命令帮助 / Command help'],
];

export function localCliCompletions(prefix) {
  const matches = argumentsList.filter(([value]) => value.startsWith(prefix.trimStart()))
    .map(([value, description]) => ({ value, label: value, description }));
  return matches.length ? matches : null;
}

export function localCliHelp(official, { globalMode = official ? 'official' : 'pi', sessionMode = 'default', handoff = true } = {}) {
  return [
    `Local CLI · 当前模式 / Current mode: ${official ? 'Official（官方工具）' : 'Pi（Pi 工具）'}`,
    `全局 / Global: ${globalMode === 'official' ? 'Official' : 'Pi'} · 当前对话设置 / Session: ${sessionMode} · 自动交接上文 / Handoff: ${handoff ? 'on' : 'off'}`,
    '/lc  →  打开全局模式菜单 / Choose global mode',
    '/lc on  →  全局使用官方工具、MCP、技能和插件 / Global Official',
    '/lc off  →  全局使用 Pi 工具 / Global Pi',
    '/lc session on|off  →  只设置当前对话 / This chat only',
    '/lc session default  →  当前对话恢复跟随全局 / Follow global',
    '/lc handoff on|off  →  切入官方模式时自动带入上文 / Auto context handoff',
    '/lc status · /lc usage · /lc stop · /lc new',
    '/lc doctor · /lc doctor probe · /lc send <输入/input>',
    '原命令仍可用 / Also: /local-cli mode official|pi',
  ].join('\n');
}
