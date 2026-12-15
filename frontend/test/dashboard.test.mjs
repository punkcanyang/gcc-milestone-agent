// Render the actual dashboard with the summary data that crosses the Tauri boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server.js';

const { build } = createRequire(import.meta.resolve('vite'))('esbuild');
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/pages/Dashboard.tsx', import.meta.url))],
  jsx: 'automatic', platform: 'node', format: 'cjs', bundle: true, write: false,
  packages: 'external',
  plugins: [{ name: 'summary-fixture', setup(builder) {
    builder.onResolve({ filter: /\/lib\/store$/ }, args => ({ path: args.path, namespace: 'mock' }));
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
      contents: 'export const useStore = () => globalThis.dashboardState;'
    }));
  } }]
});
const module = { exports: {} };
new Function('require', 'module', bundle.outputFiles[0].text)(createRequire(import.meta.url), module);
const Dashboard = module.exports.default;
const repo = 'qa/repo';
const old = { id: 'original', repo, phase_id: 'M1', milestone: 'Phase M1', date: '2026-01-01', score: 40, status: 'met' };
const current = { ...old, id: 'latest', date: '2026-01-02', status: 'not_met', score: 10 };
function render(reports) {
  globalThis.dashboardState = {
    profiles: [], reports,
    projects: [{ project: { id: 1, repo, name: 'Example' }, phases: [{ id: 1, phase_id: 'M1', title: 'First' }] }]
  };
  return renderToStaticMarkup(React.createElement(StaticRouter, { location: '/' }, React.createElement(Dashboard)));
}

test('replaying a prior pass cannot change the dashboard, phase link, latest result or pass rate', () => {
  const copy = { ...old, id: 'copy', date: '2026-01-03', replay_of: 'run-1' };
  const before = render([current, old]);
  assert.match(before, /25 分 \(50%\)/);
  assert.match(before, /title="First \(not_met\)"/);
  assert.match(before, /href="\/report\/latest"/);
  assert.equal(render([copy, current, old]) === before, true);
});

test('M10 and unscoped milestone text cannot stand in for M1', () => {
  const other = { ...old, phase_id: 'M10', milestone: 'Phase M10' };
  const legacy = { ...old, phase_id: null };
  assert.match(render([other, legacy, { ...current, milestone: 'Delivery' }]), /title="First \(not_met\)"/);
});
