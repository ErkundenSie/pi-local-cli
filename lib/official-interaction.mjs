import { boundedText } from './session/common.mjs';

const detail = value => boundedText(typeof value === 'string' ? value : JSON.stringify(value ?? {}), 6000);

// Render native requests, rather than turning them into Pi tool calls. No UI
// means no consent; a server-side client must never silently accept a request.
export async function officialInteraction(ctx, method, params, signal) {
  const select = async (title, choices) => {
    if (!ctx.hasUI || signal.aborted || !choices.length) return undefined;
    const labels = choices.map((choice, i) => `${i + 1}. ${choice.label}`);
    const picked = await ctx.ui.select(title, labels, { signal });
    return choices[labels.indexOf(picked)];
  };
  const input = async (title, hint) => ctx.hasUI && !signal.aborted
    ? ctx.ui.input(title, hint, { signal }) : undefined;

  if (method === 'session/request_permission') {
    const choices = (params.options ?? []).filter(option =>
      ['allow_once', 'allow_always', 'reject_once', 'reject_always'].includes(option.kind))
      .map(option => ({ id: option.optionId, label: detail(option.name) }));
    const picked = await select(`${detail(params.toolCall?.title) || 'Official CLI approval'}\n${detail(params.toolCall?.rawInput)}`, choices);
    return { outcome: picked ? { outcome: 'selected', optionId: picked.id } : { outcome: 'cancelled' } };
  }
  if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(method)) {
    const offered = params.availableDecisions ?? ['accept', 'decline'];
    const labels = { accept: 'Allow once', acceptForSession: 'Allow for this native session', decline: 'Decline', cancel: 'Cancel' };
    const choices = Object.keys(labels).filter(id => offered.includes(id)).map(id => ({ id, label: labels[id] }));
    const picked = await select(`Official Codex approval\n${detail({ command: params.command, reason: params.reason, grantRoot: params.grantRoot })}`, choices);
    return { decision: picked?.id ?? 'decline' };
  }
  if (method === 'item/permissions/requestApproval') {
    const picked = await select(`Official Codex permissions\n${detail(params.permissions)}`, [
      { id: 'deny', label: 'Decline' }, { id: 'allow', label: 'Allow these permissions for this turn' },
    ]);
    return { permissions: picked?.id === 'allow' ? (params.permissions ?? {}) : {}, scope: 'turn' };
  }
  if (method === 'item/tool/requestUserInput') {
    const answers = {};
    for (const question of (params.questions ?? []).slice(0, 16)) {
      const title = `${detail(question.header)}\n${detail(question.question)}`;
      let answer;
      if (question.options?.length) {
        const choices = question.options.map(option => ({ id: option.label, label: `${detail(option.label)} — ${detail(option.description)}` }));
        if (question.isOther !== false) choices.push({ id: null, label: 'Enter a different answer' });
        const picked = await select(title, choices);
        answer = picked?.id === null ? await input(title, '') : picked?.id;
      } else answer = await input(title, '');
      if (answer === undefined) return { answers: {} };
      answers[question.id] = { answers: [answer] };
    }
    return { answers };
  }
  if (method === 'mcpServer/elicitation/request') {
    // The official client owns validation; show the native schema and return
    // only user-supplied content. URL-mode requests require the user's browser.
    const request = params.request ?? params;
    if (request.mode === 'url') {
      const picked = await select(`Complete the official MCP browser step yourself, then continue.\n${detail(request.message)}\n${detail(request.url)}`, [
        { id: 'decline', label: 'Decline' }, { id: 'accept', label: 'I completed the browser step' },
      ]);
      return { action: picked?.id ?? 'cancel' };
    }
    const picked = await select(`Official MCP request\n${detail(request.message)}`, [
      { id: 'decline', label: 'Decline' }, { id: 'accept', label: 'Enter requested form values' },
    ]);
    if (picked?.id !== 'accept') return { action: 'decline' };
    const text = await input(`Enter JSON for the official MCP form\n${detail(request.requestedSchema)}`, '{}');
    if (text === undefined) return { action: 'cancel' };
    try {
      const content = JSON.parse(text);
      if (!content || typeof content !== 'object' || Array.isArray(content)) throw new Error('object required');
      return { action: 'accept', content };
    } catch {
      ctx.ui.notify('The MCP form needs a JSON object. Request declined.', 'warning');
      return { action: 'decline' };
    }
  }
  return undefined;
}
