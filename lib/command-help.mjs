export const commandDescription = 'Local CLI：直接运行选择模式；/lc on 官方，/lc off Pi；help 查看帮助';

const argumentsList = [
  ['on', '官方模式 / Official：官方工具、MCP、技能和插件'],
  ['off', 'Pi 模式：使用 Pi 工具'],
  ['mode', '打开模式选择菜单 / Choose execution mode'],
  ['mode official', '切换到官方模式 / Official CLI mode'],
  ['mode pi', '切换到 Pi 模式 / Pi tool mode'],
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

export function localCliHelp(official) {
  return [
    `Local CLI · 当前模式 / Current mode: ${official ? 'Official（官方工具）' : 'Pi（Pi 工具）'}`,
    '/lc  →  打开模式选择菜单 / Choose mode',
    '/lc on  →  官方工具、MCP、技能和插件 / Official CLI',
    '/lc off  →  Pi 工具 / Pi tools',
    '/lc status · /lc usage · /lc stop · /lc new',
    '/lc doctor · /lc doctor probe · /lc send <输入/input>',
    '原命令仍可用 / Also: /local-cli mode official|pi',
  ].join('\n');
}
