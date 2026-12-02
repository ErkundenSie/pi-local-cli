import { mkdirSync, readFileSync, renameSync, unlinkSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

// Omitting a file provides an isolated in-memory store for embedded callers/tests.
export function createModeSettings(file) {
  let memory = {};
  const listeners = new Set();
  const notify = () => { for (const listener of listeners) listener(); };

  function readState() {
    if (!file) return memory;
    let text;
    try { text = readFileSync(file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
    let data;
    try { data = JSON.parse(text); } catch { /* Report invalid settings below. */ }
    const validMode = data?.mode === undefined || ['official', 'pi'].includes(data.mode);
    const validHandoff = data?.handoff === undefined || typeof data.handoff === 'boolean';
    if (data?.version !== 1 || !validMode || !validHandoff || (data.mode === undefined && data.handoff === undefined)) {
      throw new Error(`Invalid Local CLI global mode settings: ${file}`);
    }
    return {
      ...(data.mode !== undefined && { mode: data.mode }),
      ...(data.handoff !== undefined && { handoff: data.handoff }),
    };
  }

  function writeState(next) {
    if (file) {
      mkdirSync(dirname(file), { recursive: true });
      const temporary = `${file}.${randomUUID()}.tmp`;
      const payload = {
        version: 1,
        ...(next.mode !== undefined && { mode: next.mode }),
        ...(next.handoff !== undefined && { handoff: next.handoff }),
      };
      try {
        writeFileSync(temporary, JSON.stringify(payload) + '\n', { flag: 'wx', mode: 0o600 });
        renameSync(temporary, file);
      } finally {
        try { unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    } else memory = next;
    notify();
  }

  return {
    get() {
      return readState().mode;
    },
    set(mode) {
      if (!['official', 'pi'].includes(mode)) throw new Error('Invalid Local CLI mode.');
      const current = readState();
      writeState({ ...current, mode });
    },
    getHandoff() {
      return readState().handoff;
    },
    setHandoff(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('Invalid Local CLI handoff setting.');
      const current = readState();
      writeState({ ...current, handoff: enabled });
    },
    subscribe(listener) {
      listeners.add(listener);
      if (file) watchFile(file, { persistent: false, interval: 500 }, listener);
      return () => {
        listeners.delete(listener);
        if (file) unwatchFile(file, listener);
      };
    },
  };
}
