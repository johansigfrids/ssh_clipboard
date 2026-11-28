// Unknown inputs deliberately select every check. Paths come from Git, never shell text.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const nativeChecksOnly = new Set([
  'desktop/src-tauri/src/history.rs',
  'desktop/src-tauri/src/model.rs',
  'desktop/src-tauri/src/shortcuts.rs',
  'desktop/src-tauri/src/panel/startup_tests.rs',
]);

// The installed-feature build covers these modules. New native modules run both variants.
const coveredByInstalledChecks = new Set([
  'clipboard', 'clipboard_payload', 'configuration', 'connection', 'file_cache', 'operation',
  'pending', 'update_feed', 'update_handoff', 'update_network', 'update_policy',
]);
const portableEntryPoints = new Set([
  'desktop/src/main.ts',
  'desktop/tests/frontend-proof.test.mjs',
  'desktop/src-tauri/src/panel/startup_tests.rs',
]);

const linuxCore = { name: 'linux-server', os: 'ubuntu-latest' };
const allCore = [{ name: 'windows', os: 'windows-latest' }, { name: 'mac', os: 'macos-latest' }, linuxCore];

export function coreMatrix(scope) {
  return { include: scope === 'all' ? allCore : [linuxCore] };
}

export function selectChanges(paths) {
  const selected = { core: 'none', desktop: false, frontend: false, frontend_build: false, portable: false, cli_release: false, packages: false, maintenance: false };
  for (const file of paths) {
    if (/^(docs\/.*\.md|README\.md|ARCHITECTURE\.md|CHANGELOG\.md|AGENTS\.md|LICENSE)$/.test(file)) continue;
    // Only documentation images are inert; keys and unfamiliar docs inputs fail closed.
    if (/^docs\/images\/.*\.(png|jpe?g|gif|webp|svg)$/i.test(file)) continue;
    if (/^(scripts\/test-managed-server\.py|desktop\/scripts\/(smoke-server-(maintenance|package)|build-server|run-remote-service-fixture)\.mjs)$/.test(file)) {
      selected.maintenance = true;
    } else if (file === 'tests/native_shelf_server.rs' || file === 'tests/server_package_cli.rs') {
      if (selected.core === 'none') selected.core = 'linux';
    } else if (/^tests\/[^/]+\.rs$/.test(file)) {
      selected.core = 'all';
    } else if (/^desktop\/src\/.+\.css$/.test(file)) {
      selected.frontend = selected.frontend_build = true;
    } else if (/^desktop\/tests\/(browser\/.*\.ts|[^/]+\.test\.ts)$/.test(file)) {
      selected.frontend = true;
    } else if (/^(src\/|tests\/)/.test(file)) {
      selected.core = 'all';
      selected.desktop = true; // Desktop links the shared core.
      selected.maintenance = true;
    } else if (nativeChecksOnly.has(file) || /^desktop\/(src\/|tests\/)/.test(file)) {
      selected.desktop = true;
      selected.portable ||= portableEntryPoints.has(file);
    } else if (/^desktop\//.test(file)) {
      selected.desktop = selected.packages = true;
      const runtimeModule = /^desktop\/src-tauri\/src\/([^/]+)\.rs$/.exec(file);
      selected.portable ||= !coveredByInstalledChecks.has(runtimeModule?.[1]) && !file.startsWith('desktop/release-notes/');
      selected.maintenance ||= /^desktop\/package(-lock)?\.json$/.test(file);
    } else {
      return { core: 'all', desktop: true, frontend: true, frontend_build: false, portable: true, cli_release: true, packages: true, maintenance: true };
    }
  }
  selected.frontend ||= selected.desktop;
  // Native jobs already build the production frontend for asset embedding.
  if (selected.desktop) selected.frontend_build = false;
  return selected;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [base, head = 'HEAD'] = process.argv.slice(2);
  const args = !base || /^0+$/.test(base)
    ? ['ls-files', '-z']
    : ['diff', '--name-only', '--no-renames', '-z', base, head];
  const paths = execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean);
  const selected = selectChanges(paths);
  for (const [key, value] of Object.entries({ ...selected, core_matrix: JSON.stringify(coreMatrix(selected.core)) })) {
    console.log(`${key}=${value}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
  }
}
