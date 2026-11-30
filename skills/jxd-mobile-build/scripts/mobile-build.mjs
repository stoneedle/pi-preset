import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export async function main(args = process.argv.slice(2)) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法: node mobile-build.mjs <build|check> [--project <仓库>]\n构建执行项目的 build/android-build.mjs；check 只做预检。初始化由显式调用技能的 agent 完成。');
    return;
  }
  const command = args.shift();
  if (!['build', 'check'].includes(command)) throw new Error('支持 build、check；首次初始化或修复请显式调用 jxd-mobile-build 技能，不自动创建配置。');
  let project = process.cwd();
  while (args.length) {
    const option = args.shift();
    if (option !== '--project' || !args[0] || args[0].startsWith('--')) throw new Error('参数仅支持 --project <仓库>');
    project = path.resolve(args.shift());
  }
  const entry = path.join(project, 'build', 'android-build.mjs');
  if (!fs.existsSync(entry)) throw new Error('项目尚无本地构建入口 build/android-build.mjs，请由 agent 初始化。不会转交远端平台。');
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry, ...(command === 'check' ? ['--check'] : [])], {
      cwd: project, stdio: 'inherit', windowsHide: true
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(signal ? '项目构建被信号终止：' + signal : '项目构建退出码 ' + code));
    });
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main().catch(error => { console.error('停止：' + error.message); process.exitCode = 1; });
}
