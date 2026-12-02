import { mkdirSync, readFileSync, renameSync, unlinkSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

// Omitting a file provides an isolated in-memory store for embedded callers/tests.
export function createModeSettings(file) {
  let memory;
  const listeners = new Set();
  const notify = () => { for (const listener of listeners) listener(); };
  return {
    get() {
      if (!file) return memory;
      let text;
      try { text = readFileSync(file, 'utf8'); }
      catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
      let data;
      try { data = JSON.parse(text); } catch { /* Report invalid settings below. */ }
      if (data?.version !== 1 || !['official', 'pi'].includes(data.mode)) {
        throw new Error(`Invalid Local CLI global mode settings: ${file}`);
      }
      return data.mode;
    },
    set(mode) {
      if (!['official', 'pi'].includes(mode)) throw new Error('Invalid Local CLI mode.');
      if (file) {
        mkdirSync(dirname(file), { recursive: true });
        const temporary = `${file}.${randomUUID()}.tmp`;
        try {
          writeFileSync(temporary, JSON.stringify({ version: 1, mode }) + '\n', { flag: 'wx', mode: 0o600 });
          renameSync(temporary, file);
        } finally {
          try { unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
      } else memory = mode;
      notify();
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
