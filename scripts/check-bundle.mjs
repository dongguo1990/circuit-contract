// 构建后自检：用 stub 加载 IIFE 包，确认不会在加载期抛错；
// 传入 extension.json 时，还会核对所有 menu registerFn 是否真的导出。
// 用法：node scripts/check-bundle.mjs <dist/index.js> [extension.json]
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const file = process.argv[2];
const manifestPath = process.argv[3];
if (!file) {
  console.error('usage: node check-bundle.mjs <dist/index.js> [extension.json]');
  process.exit(2);
}

const code = readFileSync(file, 'utf8');

const stub = () => new Proxy(function () {}, {
  get: () => stub(),
  apply: () => stub(),
});

const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  Promise,
  JSON,
  Date,
  Math,
  Blob: class {},
  URL: class {},
  eda: stub(),
};
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
sandbox.addEventListener = () => {};
sandbox.removeEventListener = () => {};

let exported = null;
try {
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'bundle.js' });
  console.log('bundle loaded OK; __cc =', typeof sandbox.__cc);

  // esbuild 的 globalName 导出到全局变量，名字从 bundle 变量声明里找
  const m = code.match(/var\s+([A-Za-z0-9_$]+)\s*=\s*\(\(\)\s*=>/);
  if (m) exported = sandbox[m[1]] || null;
  console.log('esbuild global export:', m ? m[1] : '(not found)', '→', exported ? 'ok' : 'empty');

  const versionMatch = code.match(/var CC_VERSION = "([0-9.]+)"/);
  console.log('CC_VERSION in bundle:', versionMatch ? versionMatch[1] : '(not found)');
}
catch (e) {
  console.error('BUNDLE LOAD ERROR:', e && e.message);
  console.error(String((e && e.stack) || '').split('\n').slice(0, 5).join('\n'));
  process.exit(1);
}

if (manifestPath) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const names = new Set();
  for (const groups of Object.values(manifest.headerMenus || {})) {
    for (const group of groups) {
      for (const item of group.menuItems || []) {
        if (item.registerFn) names.add(item.registerFn);
        for (const sub of item.menuItems || []) if (sub.registerFn) names.add(sub.registerFn);
      }
    }
  }

  const vm2 = code.match(/var CC_VERSION = "([0-9.]+)"/);
  if (vm2 && vm2[1] !== manifest.version) {
    console.error(`VERSION MISMATCH: bundle CC_VERSION=${vm2[1]} but manifest=${manifest.version}`);
    process.exit(1);
  }

  const missing = [...names].filter(n => !exported || typeof exported[n] !== 'function');
  console.log(`menu handlers: ${names.size} declared, ${missing.length} missing`);
  if (missing.length) {
    console.error('MISSING HANDLERS:', missing.join(', '));
    process.exit(1);
  }
}

process.exit(0);
