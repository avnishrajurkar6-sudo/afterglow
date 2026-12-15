import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';

const execFileAsync = promisify(execFile);

let cachedInfo = null;
let lastProbe = 0;

function candidateBins() {
  const home = os.homedir();
  const list = [];
  if (process.env.YTDLP_PATH) list.push(process.env.YTDLP_PATH);
  list.push(
    'yt-dlp',
    path.join(home, '.local', 'bin', 'yt-dlp'),
    path.join(home, 'bin', 'yt-dlp'),
    '/opt/homebrew/bin/yt-dlp',
    '/usr/local/bin/yt-dlp',
  );
  return [...new Set(list)];
}

/**
 * Find a working yt-dlp binary. Retries when it was not found before, so the
 * owner can install yt-dlp while the server is already running.
 */
export async function resolveYtDlp({ force = false } = {}) {
  if (cachedInfo && !force) return cachedInfo;
  if (!force && Date.now() - lastProbe < 4000) return null;
  lastProbe = Date.now();

  for (const bin of candidateBins()) {
    try {
      const { stdout } = await execFileAsync(bin, ['--version'], {
        timeout: 6000,
        windowsHide: true,
      });
      const version = String(stdout).trim().split(/\r?\n/)[0] || 'unknown';

      let jsRuntime = false;
      try {
        const help = await execFileAsync(bin, ['--help'], {
          timeout: 8000,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
        });
        jsRuntime = /--js-runtimes/.test(String(help.stdout));
      } catch {
        // Older yt-dlp builds do not need a JS runtime flag.
      }

      cachedInfo = { bin, version, jsRuntime };
      return cachedInfo;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

export function getYtDlpInfo() {
  return cachedInfo;
}

function tidyError(stderr) {
  const text = String(stderr || '').replace(/\r/g, '');
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const errorLine = lines.find((line) => /^ERROR:/i.test(line)) || lines[lines.length - 1] || '';
  return errorLine
    .replace(/^ERROR:\s*/i, '')
    .replace(/https?:\/\/\S+/g, '[link]')
    .slice(0, 240);
}

/** Run yt-dlp and return stdout. Adds the Node JS runtime when supported. */
export async function runYtDlp(args, { timeout = 35000, maxBuffer = 25 * 1024 * 1024 } = {}) {
  const info = await resolveYtDlp();
  if (!info) {
    const error = new Error('yt-dlp is not installed on the server machine.');
    error.code = 'YTDLP_MISSING';
    throw error;
  }

  const finalArgs = [...(info.jsRuntime ? ['--js-runtimes', 'node'] : []), ...args];
  try {
    const { stdout } = await execFileAsync(info.bin, finalArgs, {
      timeout,
      maxBuffer,
      windowsHide: true,
      encoding: 'utf8',
    });
    return stdout;
  } catch (error) {
    if (error?.killed || error?.signal === 'SIGTERM') {
      const timeoutError = new Error('YouTube took too long to answer.');
      timeoutError.code = 'YTDLP_TIMEOUT';
      throw timeoutError;
    }
    const wrapped = new Error(tidyError(error?.stderr || error?.message) || 'yt-dlp failed.');
    wrapped.code = 'YTDLP_FAILED';
    throw wrapped;
  }
}
