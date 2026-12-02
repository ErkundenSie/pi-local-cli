import { displayError } from './rpc.mjs';

// Pi's message events are only the display/persistence transport. No API
// request, Pi prompt, tool schema or tool result is sent to the native agent.
export function officialMessageStream(createStream, runner, model, request, options, { save, interact, onTool, onFinish, handoff }) {
  const stream = createStream();
  const message = {
    role: 'assistant', api: model.api, provider: model.provider, model: model.id,
    content: [], stopReason: 'stop', timestamp: Date.now(),
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
  const slots = new Map();
  const tools = new Map();
  let stats;
  const append = (type, delta) => {
    if (!delta) return;
    let index = slots.get(type);
    if (index === undefined) {
      index = message.content.length;
      slots.set(type, index);
      message.content.push(type === 'text' ? { type, text: '' } : { type, thinking: '' });
      stream.push({ type: `${type}_start`, contentIndex: index, partial: message });
    }
    message.content[index][type === 'text' ? 'text' : 'thinking'] += delta;
    stream.push({ type: `${type}_delta`, contentIndex: index, delta, partial: message });
  };
  queueMicrotask(async () => {
    stream.push({ type: 'start', partial: message });
    try {
      if (!request || options.disableContinuation) {
        throw new Error('Official mode only runs newly submitted user input. Pi background inference and automatic retries are disabled.');
      }
      const ready = await runner.run({ ...request, modelId: model.id, signal: options.signal,
        onState: state => { if (state.status !== 'ready') save(state); }, interact,
        onEvent(event) {
          if (event.type === 'text') append('text', event.text);
          else if (event.type === 'thought') append('thinking', event.text);
          else if (event.type === 'usage') {
            stats = event;
            const u = event.usage;
            if (u) {
              const cacheRead = u.prompt_tokens_details?.cached_tokens ?? 0;
              const cacheWrite = u.prompt_tokens_details?.cache_write_tokens ?? 0;
              Object.assign(message.usage, { input: Math.max(0, u.prompt_tokens - cacheRead - cacheWrite),
                output: u.completion_tokens, cacheRead, cacheWrite, totalTokens: u.total_tokens });
            }
          } else if (event.type === 'tool') {
            if (tools.size < 128 || tools.has(event.id)) tools.set(event.id, { title: event.title, status: event.status });
            onTool?.(event);
          }
        },
      });
      for (const [type, contentIndex] of slots) stream.push({ type: `${type}_end`, contentIndex,
        content: message.content[contentIndex][type === 'text' ? 'text' : 'thinking'], partial: message });
      save({ ...ready, tools: [...tools.values()], usage: stats, ...(handoff && { handoff }), at: Date.now() });
      message.responseId = ready.nativeSessionId;
      message.rawStopReason = ready.stopReason;
      message.stopReason = ['max_tokens', 'max_turn_requests'].includes(ready.stopReason) ? 'length' : 'stop';
      stream.push({ type: 'done', reason: message.stopReason, message });
    } catch (error) {
      message.stopReason = options.signal?.aborted ? 'aborted' : 'error';
      message.errorMessage = displayError(error.message);
      stream.push({ type: 'error', reason: message.stopReason, error: message });
    } finally {
      try { onFinish?.(); } catch { /* The UI may already have closed during cancellation. */ }
      finally { stream.end(message); }
    }
  });
  return stream;
}
