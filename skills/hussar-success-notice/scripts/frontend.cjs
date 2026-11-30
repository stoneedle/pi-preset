/* 使用项目原有 Vue CLI 开发编译器和缓存，监听固定业务端口。 */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const [root, run, portArgument] = process.argv.slice(2);
const projectRequire = createRequire(path.join(root, 'package.json'));
// loader 通过 require.main 查找依赖时，同样使用前端工程的模块路径。
module.paths = projectRequire.resolve.paths('webpack');

function write(name, value) {
  const destination = path.join(run, name);
  const temporary = `${destination}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value));
  const deadline = Date.now() + 1000;
  for (;;) {
    try { fs.renameSync(temporary, destination); return; }
    catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || Date.now() >= deadline) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
}

function compilation(state, diagnostics = []) {
  write('compile.json', { state, diagnostics });
}

class CompilationEvidence {
  apply(compiler) {
    compiler.hooks.invalid.tap('HussarLifecycle', () => compilation('compiling'));
    compiler.hooks.compile.tap('HussarLifecycle', () => compilation('compiling'));
    compiler.hooks.failed.tap('HussarLifecycle', error => compilation('failed', [{ message: error.message }]));
    compiler.hooks.done.tap('HussarLifecycle', stats => {
      const errors = stats.toJson({ all: false, errors: true, errorDetails: false }).errors || [];
      compilation(stats.hasErrors() ? 'failed' : 'succeeded', errors.slice(0, 3).map(error => ({
        file: error.moduleName || error.file,
        location: error.loc,
        message: String(error.message || error).slice(0, 1800)
      })));
    });
  }
}

async function main() {
  process.env.NODE_ENV = 'development';
  process.env.BABEL_ENV = 'development';
  const Service = projectRequire('@vue/cli-service/lib/Service');
  const service = new Service(root);
  await service.init('development');
  const port = Number(portArgument);
  const options = service.projectOptions.devServer;
  const originalListening = options.onListening;
  options.open = false;
  options.onListening = instance => {
    const actualPort = instance.server.address().port;
    if (actualPort !== port) throw new Error(`Port ${port} is occupied; refusing alternate port ${actualPort}`);
    write('listener.json', { port });
    if (originalListening) originalListening(instance);
  };
  service.webpackRawConfigFns.push(config => {
    config.plugins.push(new CompilationEvidence());
  });
  compilation('compiling');
  await service.run('serve', { _: [], mode: 'development', host: '0.0.0.0', port });
}

main().catch(error => {
  compilation('failed', [{ message: error.stack || error.message }]);
  console.error(error);
  process.exit(1);
});
