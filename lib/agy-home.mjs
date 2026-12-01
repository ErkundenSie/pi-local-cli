import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export function agyHome() {
  const override = process.env.PI_LOCAL_CLI_AGY_HOME;
  if (!override) return homedir();
  let valid = false;
  try { valid = isAbsolute(override) && statSync(override).isDirectory(); } catch { /* Report one configuration error. */ }
  if (!valid) throw new Error('PI_LOCAL_CLI_AGY_HOME must name an existing absolute home directory.');
  return override;
}

export function agyEnvironment(env) {
  const home = agyHome();
  if (!process.env.PI_LOCAL_CLI_AGY_HOME) return env;
  const next = { ...env, HOME: home };
  if (process.platform === 'win32') {
    // Native Windows CLIs may use either the profile or the application-data directory.
    for (const key of Object.keys(next)) {
      if (['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA'].includes(key.toUpperCase())) delete next[key];
    }
    next.HOME = home;
    Object.assign(next, { USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') });
  }
  return next;
}

export function agyHomeDiagnostic() {
  try {
    const details = [`Antigravity home: ${JSON.stringify(agyHome())}${process.env.PI_LOCAL_CLI_AGY_HOME ? ' (PI_LOCAL_CLI_AGY_HOME)' : ' (inherited)'}`];
    for (const key of ['XDG_CONFIG_HOME', 'GEMINI_CLI_HOME']) {
      if (process.env[key]) details.push(`${key}=${JSON.stringify(process.env[key])}`);
    }
    details.push('Sign in with agy under the same home and OS user as Pi; then refresh the model catalog.');
    return details.join('\n');
  } catch (error) {
    return `Antigravity home: ${error.message}`;
  }
}
