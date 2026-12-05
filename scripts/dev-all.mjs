import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const serverProc = spawn(npmCmd, ['--prefix', 'server', 'run', 'dev'], {
  stdio: 'inherit',
  shell: isWin,
});

const clientProc = spawn(npmCmd, ['run', 'dev'], {
  stdio: 'inherit',
  shell: isWin,
});

function shutdown(signal) {
  if (!serverProc.killed) serverProc.kill(signal);
  if (!clientProc.killed) clientProc.kill(signal);
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

serverProc.on('exit', (code) => {
  if (code !== null && code !== 0) {
    console.error(`[dev:all] Backend exited with code ${code}`);
    if (!clientProc.killed) clientProc.kill('SIGTERM');
    process.exit(code);
  }
});

clientProc.on('exit', (code) => {
  if (code !== null && code !== 0) {
    console.error(`[dev:all] Frontend exited with code ${code}`);
    if (!serverProc.killed) serverProc.kill('SIGTERM');
    process.exit(code);
  }
});
