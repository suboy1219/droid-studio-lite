import { spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { adbBinary, adbExec } from './adb';
import { hdcExec } from './hdc';
import { parseDeviceId, parseHilogLine, type RawLogEntry } from './parsers';
import type { DevicePlatform } from './deviceTypes';

export interface LogEntry {
  id: number;
  date: string;
  time: string;
  pid: number;
  tid: number;
  level: string;
  tag: string;
  message: string;
}

export interface LogcatOptions {
  platform: DevicePlatform;
  serial: string;
  buffers: string[];
}

const HEADER =
  /^(\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2}\.\d{3})\s+(\d+)\s+(\d+)\s+([VDIWEFA])\s+(.*?)\s*:\s?([\s\S]*)$/;

const HILOG_TAIL_LINES = 1500;
const HILOG_POLL_MS = 1000;

type Emit = (batch: LogEntry[]) => void;
type Status = (state: string, detail?: string) => void;

function isHilogSelfNoise(entry: RawLogEntry): boolean {
  if (!/\/PARAM$/.test(entry.tag)) return false;
  return /hilog\.debug\.on|persist\.init\.debug\.loglevel|const\.logsystem\.versiontype|SystemReadParam failed|Selinux check name (?:hilog|persist\.init\.debug|const\.logsystem)/i.test(
    entry.message
  );
}

export class LogcatSession {
  private proc: ChildProcess | null = null;
  private seq = 0;
  private pending: LogEntry[] = [];
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  private retries = 0;
  private options: LogcatOptions | null = null;
  private lastEntry: LogEntry | null = null;
  private exitTimer: NodeJS.Timeout | null = null;
  private warmupUntil = 0;
  private warmup: LogEntry[] = [];
  private warmupTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private polling = false;
  private pollFailures = 0;
  private previousSnapshot = new Set<string>();
  private generation = 0;

  constructor(
    private readonly userDataDir: string,
    private readonly emit: Emit,
    private readonly status: Status
  ) {}

  start(options: LogcatOptions) {
    this.generation += 1;
    this.options = options;
    this.stopped = false;
    this.retries = 0;
    this.pollFailures = 0;
    if (this.exitTimer) {
      clearTimeout(this.exitTimer);
      this.exitTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (options.platform === 'harmony') {
      this.startHilogPolling();
      return;
    }

    this.warmupUntil = Date.now() + 1500;
    this.warmup = [];
    if (this.warmupTimer) clearTimeout(this.warmupTimer);
    this.warmupTimer = setTimeout(() => this.endWarmup(), 1500);
    this.spawnProc();
  }

  stop() {
    this.generation += 1;
    this.stopped = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.previousSnapshot.clear();
    if (this.exitTimer) {
      clearTimeout(this.exitTimer);
      this.exitTimer = null;
    }
    if (this.warmupTimer) {
      clearTimeout(this.warmupTimer);
      this.warmupTimer = null;
    }
    this.warmup = [];
    this.flush();
    this.lastEntry = null;
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
    this.status('stopped');
  }

  isRunning() {
    return Boolean(this.proc || this.pollTimer) && !this.stopped;
  }

  private startHilogPolling() {
    this.status('running', this.options?.serial);
    this.previousSnapshot.clear();
    this.pollFailures = 0;
    void this.pollHilog();
    this.pollTimer = setInterval(() => void this.pollHilog(), HILOG_POLL_MS);
  }

  private async pollHilog() {
    if (this.stopped || this.polling || !this.options) return;
    const generation = this.generation;
    const serial = this.options.serial;
    this.polling = true;
    try {
      const result = await hdcExec(
        this.userDataDir,
        ['shell', `hilog -v time -z ${HILOG_TAIL_LINES}`],
        serial,
        8000
      );
      if (this.stopped || generation !== this.generation) return;

      const signatures = new Set<string>();
      const batch: LogEntry[] = [];
      let parsedCount = 0;
      for (const rawLine of result.stdout.split(/\r?\n/)) {
        const line = rawLine.replace(/\r$/, '');
        const entry = parseHilogLine(line);
        if (!entry) continue;
        parsedCount += 1;
        signatures.add(line);
        if (isHilogSelfNoise(entry)) continue;
        if (this.previousSnapshot.has(line)) continue;
        batch.push({ id: ++this.seq, ...entry });
      }

      const text = `${result.stdout}${result.stderr}`;
      const failed =
        result.code !== 0 ||
        /\[fail\]|connect server failed|device not found|not connected/i.test(text);
      if (failed && !parsedCount) {
        this.pollFailures += 1;
        if (this.pollFailures > 12) {
          this.status('error', '多次读取 HiLog 失败，已停止');
          if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
          }
          return;
        }
        this.status('disconnected', text.trim() || '读取 HiLog 失败');
        return;
      }

      this.previousSnapshot = signatures;
      const recovering = this.pollFailures > 0;
      this.pollFailures = 0;
      if (recovering) this.status('running', serial);
      if (batch.length) this.emit(batch);
    } catch (error) {
      if (!this.stopped && generation === this.generation) {
        this.pollFailures += 1;
        if (this.pollFailures > 12) {
          this.status('error', (error as Error).message || '多次读取 HiLog 失败，已停止');
          if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
          }
          return;
        }
        this.status('disconnected', (error as Error).message);
      }
    } finally {
      this.polling = false;
    }
  }

  private spawnProc() {
    if (!this.options) return;
    let bin: string;
    let args: string[];
    try {
      bin = adbBinary(this.userDataDir);
      args = ['-s', this.options.serial, 'logcat', '-v', 'threadtime'];
      for (const buffer of this.options.buffers) {
        args.push('-b', buffer);
      }
    } catch (error) {
      this.status('error', (error as Error).message);
      return;
    }

    const proc = spawn(bin, args, { windowsHide: true });
    this.proc = proc;
    this.status('running', this.options.serial);

    const decoder = new StringDecoder('utf8');
    let carry = '';

    const handleChunk = (text: string) => {
      const lines = (carry + text).split(/\r?\n/);
      carry = lines.pop() ?? '';
      for (const line of lines) this.consumeLine(line);
    };

    proc.stdout?.on('data', (chunk: Buffer) => handleChunk(decoder.write(chunk)));
    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = decoder.write(chunk).trim();
      if (text) this.status('stderr', text);
    });

    proc.on('error', (error) => {
      this.status('error', error.message);
    });

    proc.on('exit', (code, signal) => {
      this.proc = null;
      if (this.stopped) return;
      this.status('disconnected', `adb logcat 退出 (code=${code ?? signal ?? '?'})`);
      const delay = Math.min(1000 * 2 ** this.retries, 8000);
      this.retries += 1;
      if (this.retries > 12) {
        this.status('error', '多次重连失败，已停止');
        this.stopped = true;
        return;
      }
      this.exitTimer = setTimeout(() => {
        this.exitTimer = null;
        if (!this.stopped) this.spawnProc();
      }, delay);
    });
  }

  private consumeLine(line: string) {
    if (!line) return;
    const parsed = this.parseLogcatLine(line);
    if (!parsed) {
      if (this.lastEntry) {
        this.lastEntry.message += `\n${line}`;
      }
      return;
    }
    const entry: LogEntry = {
      id: ++this.seq,
      ...parsed
    };
    this.lastEntry = entry;
    if (Date.now() < this.warmupUntil) {
      this.warmup.push(entry);
      if (this.warmup.length > 4000) {
        this.warmup.splice(0, this.warmup.length - 4000);
      }
      return;
    }
    this.pending.push(entry);
    if (this.pending.length >= 400) {
      this.flush();
      return;
    }
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.flush();
      }, 70);
    }
  }

  private parseLogcatLine(line: string): RawLogEntry | null {
    const match = HEADER.exec(line);
    if (!match) return null;
    const [, date, time, pid, tid, level, rawTag, message] = match;
    return {
      date,
      time,
      pid: Number(pid),
      tid: Number(tid),
      level,
      tag: rawTag.trim(),
      message
    };
  }

  private flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.pending.length) return;
    const batch = this.pending;
    this.pending = [];
    this.emit(batch);
  }

  private endWarmup() {
    this.warmupTimer = null;
    this.warmupUntil = 0;
    if (!this.warmup.length) return;
    const batch = this.warmup;
    this.warmup = [];
    this.emit(batch);
  }
}

export async function clearDeviceLogs(
  userDataDir: string,
  deviceId: string
): Promise<{ ok: boolean; detail: string }> {
  const { platform, serial } = parseDeviceId(deviceId);
  const result =
    platform === 'harmony'
      ? await hdcExec(userDataDir, ['shell', 'hilog -r'], serial, 10000)
      : await adbExec(userDataDir, ['logcat', '-c'], serial, 10000);
  const detail = `${result.stdout}${result.stderr}`.trim();
  const ok = result.code === 0 && !/\[fail\]|permission denied|error/i.test(detail);
  return { ok, detail };
}
