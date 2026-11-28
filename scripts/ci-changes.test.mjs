import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coreMatrix, selectChanges } from './ci-changes.mjs';

test('documentation skips compilation, but executable and unfamiliar inputs fail closed', () => {
  assert.deepEqual(selectChanges(['docs/testing.md', 'README.md']), { core: 'none', desktop: false, frontend: false, frontend_build: false, portable: false, cli_release: false, packages: false, maintenance: false });
  for (const file of ['docs/update-signing-public-key.pub', 'docs/images/key.pub', 'docs/images/run.mjs', 'docs/unknown.png', 'Cargo.lock', '.github/workflows/ci.yml', '.cargo/config.toml', 'scripts/new-tool.py']) {
    assert.deepEqual(selectChanges([file]), { core: 'all', desktop: true, frontend: true, frontend_build: false, portable: true, cli_release: true, packages: true, maintenance: true }, file);
  }
});

test('documentation images do not widen UI changes or renamed/deleted screenshot checks', () => {
  const images = ['docs/images/old.png', 'docs/images/new.png', 'docs/images/nested/panel.JPG', 'docs/images/panel.jpeg', 'docs/images/panel.gif', 'docs/images/panel.webp', 'docs/images/panel.svg'];
  assert.deepEqual(selectChanges(images), { core: 'none', desktop: false, frontend: false, frontend_build: false, portable: false, cli_release: false, packages: false, maintenance: false });
  assert.deepEqual(selectChanges(['desktop/src/style.css', 'docs/history/desktop-ux-plan.md', ...images]), { core: 'none', desktop: false, frontend: true, frontend_build: true, portable: false, cli_release: false, packages: false, maintenance: false });
  assert.deepEqual(selectChanges(['docs/images/panel.png', 'docs/update-signing-public-key.pub']), { core: 'all', desktop: true, frontend: true, frontend_build: false, portable: true, cli_release: true, packages: true, maintenance: true });
});

test('core changes reach desktop consumers while stylesheets select the frontend build', () => {
  assert.deepEqual(selectChanges(['src/shelf.rs']), { core: 'all', desktop: true, frontend: true, frontend_build: false, portable: false, cli_release: false, packages: false, maintenance: true });
  assert.deepEqual(selectChanges(['desktop/src/style.css']), { core: 'none', desktop: false, frontend: true, frontend_build: true, portable: false, cli_release: false, packages: false, maintenance: false });
  for (const file of ['desktop/src-tauri/build.rs', 'desktop/src-tauri/src/panel.rs', 'desktop/package-lock.json', 'desktop/release-notes/0.4.2.md']) {
    assert.deepEqual(selectChanges([file]), { core: 'none', desktop: true, frontend: true, frontend_build: false, portable: !file.startsWith('desktop/release-notes/'), cli_release: false, packages: true, maintenance: file === 'desktop/package-lock.json' }, file);
  }
  // Both names of renames/deletions are supplied by git diff --no-renames.
  assert.equal(selectChanges(['desktop/src/App.svelte', 'docs/moved.md']).desktop, true);
});

test('server smoke tooling selects the isolated maintenance lane without native desktop builds', () => {
  for (const file of ['scripts/test-managed-server.py', 'desktop/scripts/smoke-server-maintenance.mjs', 'desktop/scripts/smoke-server-package.mjs', 'desktop/scripts/build-server.mjs']) {
    assert.deepEqual(selectChanges([file]), { core: 'none', desktop: false, frontend: false, frontend_build: false, portable: false, cli_release: false, packages: false, maintenance: true }, file);
  }
});

test('isolated test edits run their consumers and mixed edits combine checks', () => {
  const frontend = { core: 'none', desktop: false, frontend: true, frontend_build: false, portable: false, cli_release: false, packages: false, maintenance: false };
  for (const file of ['desktop/tests/panel.test.ts', 'desktop/tests/browser/panel.spec.ts']) {
    assert.deepEqual(selectChanges([file]), frontend);
  }
  assert.deepEqual(selectChanges(['tests/shelf_cli.rs']), { ...frontend, core: 'all', frontend: false });
  assert.deepEqual(selectChanges(['tests/shelf_cli.rs', 'desktop/tests/browser/panel.spec.ts']), { ...frontend, core: 'all' });
  assert.equal(selectChanges(['desktop/tests/fixtures/ipc-requests.json']).desktop, true);
});

test('Linux-only tests select Ubuntu, and shared changes widen the core matrix in either order', () => {
  const linux = ['tests/native_shelf_server.rs', 'tests/server_package_cli.rs'];
  for (const file of linux) {
    assert.match(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), /^#!\[cfg\(target_os = "linux"\)\]$/m);
  }
  for (const paths of [[linux[0]], [linux[1]], [...linux, 'README.md']]) {
    const selection = selectChanges(paths);
    assert.equal(selection.core, 'linux');
    assert.deepEqual(coreMatrix(selection.core).include.map(job => job.os), ['ubuntu-latest']);
  }
  for (const shared of ['tests/shelf_cli.rs', 'src/lib.rs', 'Cargo.lock']) {
    for (const paths of [[shared, ...linux], [...linux, shared]]) {
      assert.deepEqual(coreMatrix(selectChanges(paths).core).include.map(job => job.os),
        ['windows-latest', 'macos-latest', 'ubuntu-latest']);
    }
  }
});

test('reviewed native paths skip packaging, while mixed changes retain the strongest checks', () => {
  const css = 'desktop/src/theme/panel.css';
  const native = { core: 'none', desktop: true, frontend: true, frontend_build: false, portable: false, cli_release: false, packages: false, maintenance: false };
  for (const file of ['history.rs', 'model.rs', 'shortcuts.rs', 'panel/startup_tests.rs']) {
    const source = 'desktop/src-tauri/src/' + file;
    for (const paths of [[source], [source, css], [css, source]]) assert.deepEqual(selectChanges(paths), { ...native, portable: file === 'panel/startup_tests.rs' });
  }
  for (const file of ['src/panel.rs', 'src/updates.rs', 'src/new.rs', 'tauri.conf.json', 'Cargo.toml', 'Cargo.lock', 'build.rs']) {
    const source = 'desktop/src-tauri/' + file;
    for (const paths of [[css, source], [source, css]]) {
      assert.deepEqual(selectChanges(paths), { ...native, portable: true, packages: true });
    }
  }
  assert.deepEqual(selectChanges([css, 'tests/shelf_cli.rs']), { ...native, core: 'all', desktop: false, frontend_build: true });
});

test('portable builds follow variant inputs and standalone CLI builds follow root build inputs', () => {
  for (const file of ['src/shelf.rs', 'tests/shelf_cli.rs', 'desktop/src/App.svelte', 'desktop/src-tauri/src/history.rs', 'desktop/src-tauri/src/clipboard.rs']) {
    const selection = selectChanges([file]);
    assert.equal(selection.portable, false, file);
    assert.equal(selection.cli_release, false, file);
  }
  for (const file of ['desktop/src/main.ts', 'desktop/scripts/build-prototype.mjs', 'desktop/src-tauri/tests/embedded_frontend.rs', 'desktop/src-tauri/src/startup_native.rs', 'desktop/src-tauri/src/notifications.rs', 'desktop/src-tauri/tauri.conf.json', 'desktop/src-tauri/Cargo.toml']) {
    for (const paths of [[file, 'src/shelf.rs'], ['src/shelf.rs', file]]) {
      const selection = selectChanges(paths);
      assert.equal(selection.portable, true, file);
      assert.equal(selection.desktop, true, file);
      assert.equal(selection.cli_release, false, file);
    }
  }
  for (const file of ['build.rs', 'Cargo.toml', 'Cargo.lock', '.cargo/config.toml', 'rust-toolchain.toml', 'assets/icon.ico']) {
    const selection = selectChanges([file]);
    assert.equal(selection.cli_release, true, file);
    assert.equal(selection.core, 'all', file);
    assert.equal(selection.portable, true, file);
  }
});
