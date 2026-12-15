import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateMilestoneRules, loadRulesFromFile, _internal } from '../src/rule-engine.js';

test('splitMilestoneToRules parses comma-separated milestone text', () => {
  const rules = _internal.splitMilestoneToRules('submission template, issue discussion');
  assert.equal(rules.length, 2);
  assert.equal(rules[0].id, 'R1');
  assert.ok(rules[0].keywords.includes('submission'));
});

test('evaluateMilestoneRules retrieves keyword evidence without verifying delivery', () => {
  const evalResult = evaluateMilestoneRules(
    'submission template',
    [{ title: 'Add submission template', body: 'for issue workflow', url: 'https://example.com/1' }]
  );

  assert.equal(evalResult.total, 1);
  assert.equal(evalResult.passed, 0);
  assert.equal(evalResult.passRate, 0);
  assert.equal(evalResult.rules[0].result.keywordMatched, true);
  assert.equal(evalResult.rules[0].result.passed, false);
});

test('evaluateMilestoneRules keeps keyword hits separate from semantic pass state', () => {
  const rules = [
    {
      id: 'R-Publish',
      text: 'Package published registry release audit has public provenance',
      keywords: ['published', 'registry', 'audit', 'release']
    }
  ];
  const evalResult = evaluateMilestoneRules(
    'ignored milestone text',
    [{ title: 'published placeholder', body: 'No real delivery artifact is present.', url: 'https://example.com/npm' }],
    rules
  );

  assert.equal(evalResult.total, 1);
  assert.equal(evalResult.passed, 0);
  assert.equal(evalResult.passRate, 0);
  assert.equal(evalResult.rules[0].result.keywordMatched, true);
  assert.equal(evalResult.rules[0].result.passed, false);
  assert.equal(evalResult.rules[0].result.matched, false);
  assert.equal(evalResult.rules[0].result.semantic.verdict, 'inconclusive');
});

test('loadRulesFromFile reads YAML rules', async () => {
  const fixturePath = path.resolve(process.cwd(), 'test/fixtures/rules.yaml');
  const rules = await loadRulesFromFile(fixturePath);
  assert.equal(rules.length, 2);
  assert.equal(rules[0].id, 'R-Template');
  assert.deepEqual(rules[0].keywords, ['submission', 'template']);
});

test('loadRulesFromFile throws on invalid schema', async () => {
  const invalidPath = path.resolve(process.cwd(), 'test/fixtures/invalid-rules.yaml');
  await assert.rejects(() => loadRulesFromFile(invalidPath), /Expected YAML with top-level 'rules' array/);
});

test('normalizeKeyword strips punctuation', () => {
  assert.equal(_internal.normalizeKeyword('Workflow!'), 'workflow');
});

test('normalizeExternalRules preserves ids and normalizes keywords', () => {
  const out = _internal.normalizeExternalRules([{ id: 'R9', text: 'x', keywords: ['Open-Source', 'OK!'] }]);
  assert.deepEqual(out[0].keywords, ['open-source', 'ok']);
});

test('normalizeExternalRules preserves source filter when provided', () => {
  const out = _internal.normalizeExternalRules([
    { id: 'R10', text: 'CI is healthy', keywords: ['ci', 'success'], source: 'github-actions' }
  ]);
  assert.equal(out[0].source, 'github-actions');
});

test('evaluateMilestoneRules only matches evidence from the configured source', () => {
  const rules = [
    {
      id: 'R-CI',
      text: 'CI pipeline is operational',
      keywords: ['workflow', 'success'],
      source: 'github-actions'
    }
  ];
  const evalResult = evaluateMilestoneRules(
    'ignored milestone text',
    [
      { title: 'workflow success from PR metadata', body: '', url: 'https://example.com/a', source: 'github-api' },
      { title: 'Workflow success on main', body: 'CI run passed', url: 'https://example.com/b', source: 'github-actions' }
    ],
    rules
  );

  assert.equal(evalResult.total, 1);
  assert.equal(evalResult.passed, 0);
  assert.equal(evalResult.rules[0].result.keywordMatched, true);
  assert.equal(evalResult.rules[0].result.passed, false);
  assert.equal(evalResult.rules[0].result.hitCount, 1);
  assert.equal(evalResult.rules[0].result.sampleLinks[0].url, 'https://example.com/b');
});

test('evaluateMilestoneRules does not match when source filter excludes all evidence', () => {
  const rules = [
    {
      id: 'R-CI',
      text: 'CI pipeline is operational',
      keywords: ['workflow', 'success'],
      source: 'github-actions'
    }
  ];
  const evalResult = evaluateMilestoneRules(
    'ignored milestone text',
    [
      { title: 'workflow success from PR metadata', body: '', url: 'https://example.com/a', source: 'github-api' }
    ],
    rules
  );

  assert.equal(evalResult.total, 1);
  assert.equal(evalResult.passed, 0);
  assert.equal(evalResult.rules[0].result.matched, false);
  assert.equal(evalResult.rules[0].result.keywordMatched, false);
  assert.equal(evalResult.rules[0].result.passed, false);
});

test('evaluateMilestoneRules includes explainability snippets for matched evidence', () => {
  const evalResult = evaluateMilestoneRules(
    'submission template',
    [
      {
        title: 'Add submission template',
        body: 'This PR adds the submission template and workflow docs for reviewers.',
        url: 'https://example.com/explain',
        source: 'github-api'
      }
    ]
  );

  const explainability = evalResult.rules[0].result.explainability;
  assert.ok(Array.isArray(explainability));
  assert.equal(explainability.length, 1);
  assert.equal(explainability[0].url, 'https://example.com/explain');
  assert.equal(explainability[0].source, 'github-api');
  assert.ok(explainability[0].snippet.toLowerCase().includes('submission template'));
  assert.ok(explainability[0].matchedKeywords.includes('submission'));
});

test('structured snippets truncate at complete Unicode characters without a keyword anchor', () => {
  const snippet = n => _internal.buildExplainabilitySnippet({ title: 'a'.repeat(n) + '😄xyz' }, []);
  assert.equal(snippet(179), 'a'.repeat(179) + '...');
  assert.equal(snippet(178), 'a'.repeat(178) + '😄...');
});
