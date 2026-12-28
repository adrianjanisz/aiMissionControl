// The copy of Claude Code that ships with the SDK: where it is, what it runs with, and signing in.
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT } from './files.js';

export const CLAUDE = path.join(
  ROOT,
  'node_modules',
  '@anthropic-ai',
  `claude-agent-sdk-${process.platform}-${process.arch}`,
  process.platform === 'win32' ? 'claude.exe' : 'claude',
);

/** Started from inside another Claude session, the app must not borrow that session's identity or settings. */
export function agentEnv(source = process.env) {
  const env = { ...source };
  const hosted = 'CLAUDECODE' in env;
  for (const key of Object.keys(env)) {
    if (key.startsWith('ELECTRON_')) delete env[key];
    if (hosted && /^(CLAUDE|ANTHROPIC_)/.test(key)) delete env[key];
  }
  return env;
}

export class Account {
  #onChange;
  #login = null;
  #state = { state: 'checking', message: '' };

  constructor(onChange) {
    this.#onChange = onChange;
  }

  get current() {
    return this.#state;
  }

  #set(state, message = '') {
    this.#state = { state, message };
    this.#onChange(this.#state);
  }

  /** Asks Claude Code itself. Only the yes or no is kept. */
  check(message = '') {
    return new Promise((done) => {
      execFile(CLAUDE, ['auth', 'status'], { env: agentEnv(), windowsHide: true, timeout: 20_000 }, (_error, stdout) => {
        let signedIn = false;
        try {
          signedIn = JSON.parse(stdout).loggedIn === true;
        } catch {
          message ||= 'Could not check whether you are signed in.';
        }
        if (!this.#login) this.#set(signedIn ? 'in' : 'out', signedIn ? '' : message);
        done(signedIn);
      });
    });
  }

  /** Claude said the login is no longer good. */
  lost() {
    if (!this.#login) this.#set('out', this.#state.state === 'in' ? 'Your Claude sign-in has expired.' : '');
  }

  /** Opens Claude's own login page. Pressing the button again starts over. */
  signIn() {
    this.#login?.kill();
    const login = spawn(CLAUDE, ['auth', 'login', '--claudeai'], { env: agentEnv(), windowsHide: true, stdio: 'ignore' });
    this.#login = login;
    this.#set('signing-in');
    const finish = (message) => {
      if (this.#login !== login) return;
      clearTimeout(timer);
      this.#login = null;
      this.check(message);
    };
    const timer = setTimeout(() => {
      login.kill();
      finish('Signing in took too long. Try again.');
    }, 5 * 60_000);
    login.on('error', () => finish('Could not open the sign-in page.'));
    login.on('exit', () => finish('Sign-in did not finish. Try again.'));
  }

  stop() {
    this.#login?.kill();
    this.#login = null;
  }
}
