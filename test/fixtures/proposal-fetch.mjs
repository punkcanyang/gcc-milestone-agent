// Offline GitHub fixture. One PR implements PDF export. Search is deliberately absent.
const sha = 'a'.repeat(40);
const merge = '2026-10-15T10:00:00Z';
const check = '2026-10-15T10:05:00Z';
const base = 'https://github.com/qa/demo/';
const file = (filename, line) => ({ filename, status: 'modified', additions: 1, deletions: 0,
  patch: '@@ -14,0 +15,1 @@\n+' + line });

export function githubFixture(mode = '') {
  return async url => {
    const { pathname, origin } = new URL(url);
    if (origin !== 'https://api.github.com') throw new Error('Unexpected network');
    if (pathname.endsWith('/issues/123')) return Response.json({ title: 'Demo', body: 'Repo: qa/demo\n## M1\n- Export PDF' });
    if (pathname === '/graphql') return Response.json({ data: { repository: { discussion: {
      title: 'Demo', body: 'Repo: qa/demo\n## M2\n- Search' } } } });
    if (pathname.endsWith('/pulls')) return Response.json([{
      number: 7, state: 'closed', merged_at: merge, updated_at: check, merge_commit_sha: sha,
      title: 'PDF export', html_url: base + 'pull/7'
    }]);
    if (pathname.endsWith('/commits/' + sha)) {
      if (mode === 'missing') return Response.json({}, { status: 404 });
      const files = [
        file('src/export.ts', 'export function exportPdf() { return render(); }'),
        file('test/export.test.ts', "test('exports a PDF', checkPdf);"),
        file('README.md', 'Run make pdf to export the report.')
      ];
      if (mode === 'inline') files[0] = file('src/export.ts', 'const x = 1; // exportPdf');
      if (mode === 'block') Object.assign(files[0], { additions: 3, patch: '@@ -1,0 +1,3 @@\n+/*\n+exportPdf\n+*/' });
      if (mode === 'skip') files[1] = file('test/export.test.ts', "test.skip('exports a PDF', checkPdf);");
      if (mode === 'split') files.splice(1, 1);
      if (mode === 'patch') delete files[0].patch;
      if (mode === 'comment') files[0] = file('src/export.ts', '// exportPdf');
      if (mode === 'space') Object.assign(files[0], { additions: 1, deletions: 1, patch: '@@ -1 +1 @@\n-exportPdf( )\n+exportPdf()' });
      return Response.json({ sha, files }, { headers: mode === 'more' ? { link: '<https://api.github.com/next>; rel="next"' } : {} });
    }
    if (pathname.endsWith('/actions/runs')) return Response.json({ total_count: 1, workflow_runs: [{
      id: 15, status: 'completed', conclusion: 'success', name: 'CI', event: mode === 'pr' ? 'pull_request' : 'push',
      head_sha: mode === 'other' ? 'b'.repeat(40) : sha, created_at: check, updated_at: mode === 'late' ? '2026-11-01T00:00:01Z' : mode === 'undated' ? undefined : check, html_url: base + 'actions/runs/15'
    }] });
    if (pathname.endsWith('/releases')) return Response.json([{
      name: 'Published', tag_name: 'v1.0.0', published_at: '2026-10-16T00:00:00Z',
      prerelease: mode === 'beta', draft: mode === 'flags' ? undefined : false, html_url: base + 'releases/tag/v1.0.0'
    }]);
    if (pathname.endsWith('/commits/v1.0.0')) return Response.json({
      sha: 'c'.repeat(40), commit: { committer: { date: mode === 'moved' ? '2026-12-01T00:00:00Z' : check } }
    });
    if (pathname.endsWith('/compare/' + sha + '...' + 'c'.repeat(40))) {
      return Response.json({ base_commit: { sha }, status: mode === 'diverged' ? 'diverged' : 'ahead' });
    }
    if (/\/(commits|issues)$/.test(pathname)) return Response.json([]);
    throw new Error('Unexpected path ' + pathname);
  };
}
if (process.env.GCC_PROPOSAL_FIXTURE) globalThis.fetch = githubFixture(process.env.GCC_PROPOSAL_FIXTURE);
