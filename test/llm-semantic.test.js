import test from 'node:test';
import assert from 'node:assert/strict';
import { applyLlmSemanticEvaluation, requestLlmSemanticVerdict } from '../src/llm-semantic.js';

test('requestLlmSemanticVerdict parses output_text JSON payload', async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      output_text: JSON.stringify({
        verdict: 'met',
        confidence: 88,
        rationale: 'Cross-source evidence strongly supports this rule.'
      })
    })
  });

  const result = await requestLlmSemanticVerdict({
    apiKey: 'test-key',
    model: 'gpt-5-mini',
    milestone: 'GCC allocation verification',
    rule: { id: 'R1', text: 'CI is healthy', keywords: ['ci', 'success'] },
    semantic: { verdict: 'partially_met', confidence: 61, rationale: 'heuristic' },
    explainability: [{ source: 'github-actions', snippet: 'CI workflow success on main', url: 'https://example.com/ci' }],
    fetchImpl: mockFetch
  });

  assert.equal(result.verdict, 'met');
  assert.equal(result.confidence, 88);
  assert.ok(result.rationale.includes('Cross-source'));
});

test('applyLlmSemanticEvaluation marks missing_key when OPENAI_API_KEY is missing', async () => {
  const ruleEval = {
    rules: [
      {
        id: 'R1',
        text: 'CI is healthy',
        keywords: ['ci', 'success'],
        result: {
          semantic: { verdict: 'partially_met', confidence: 61, rationale: 'heuristic' },
          explainability: []
        }
      }
    ],
    passRate: 100,
    passed: 1,
    total: 1
  };

  const out = await applyLlmSemanticEvaluation(ruleEval, {
    apiKey: '',
    model: 'gpt-5-mini'
  });

  assert.equal(out.mode, 'llm_incomplete');
  assert.equal(out.ruleEval.rules[0].result.evaluation.status, 'missing_key');
  assert.ok(out.warnings.length > 0);
  assert.equal(out.ruleEval.rules[0].result.semantic.verdict, 'inconclusive');
});

test('applyLlmSemanticEvaluation overrides semantic verdict when llm succeeds', async () => {
  const ruleEval = {
    rules: [
      {
        id: 'R1',
        text: 'CI is healthy',
        keywords: ['ci', 'success'],
        result: {
          semantic: { verdict: 'partially_met', confidence: 61, rationale: 'heuristic' },
          explainability: [{ source: 'github-actions', snippet: 'CI workflow success on main', url: 'https://example.com/ci' }]
        }
      }
    ],
    passRate: 100,
    passed: 1,
    total: 1
  };

  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      output_text: JSON.stringify({
        verdict: 'met',
        confidence: 92,
        rationale: 'Strong and direct evidence.'
      })
    })
  });

  const out = await applyLlmSemanticEvaluation(ruleEval, {
    apiKey: 'test-key',
    model: 'gpt-5-mini',
    fetchImpl: mockFetch
  });

  assert.equal(out.mode, 'llm');
  assert.equal(out.warnings.length, 0);
  assert.equal(out.ruleEval.rules[0].result.semantic.verdict, 'inconclusive');
  assert.equal(out.ruleEval.rules[0].result.semantic.candidateVerdict, 'met');
  assert.equal(out.ruleEval.rules[0].result.semantic.confidence, 92);
  assert.equal(out.ruleEval.rules[0].result.semantic.method, 'llm');
  assert.equal(out.ruleEval.passRate, 0);
  assert.equal(out.ruleEval.passed, 0);
  assert.equal(out.ruleEval.rules[0].result.passed, false);
});

test('applyLlmSemanticEvaluation recalculates passRate after not_met override', async () => {
  const ruleEval = {
    rules: [
      {
        id: 'R1',
        text: 'Package is published to registry',
        keywords: ['package', 'published', 'registry'],
        result: {
          matched: true,
          keywordMatched: true,
          passed: true,
          semantic: { verdict: 'met', confidence: 90, rationale: 'heuristic' },
          explainability: [{ source: 'npm-registry', snippet: 'package registry keywords were present', url: 'https://example.com/npm' }]
        }
      }
    ],
    passRate: 100,
    passed: 1,
    total: 1
  };

  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      output_text: JSON.stringify({
        verdict: 'not_met',
        confidence: 94,
        rationale: 'Evidence says the package is not actually published.'
      })
    })
  });

  const out = await applyLlmSemanticEvaluation(ruleEval, {
    apiKey: 'test-key',
    model: 'gpt-5-mini',
    fetchImpl: mockFetch
  });

  assert.equal(out.mode, 'llm');
  assert.equal(out.ruleEval.passRate, 0);
  assert.equal(out.ruleEval.passed, 0);
  assert.equal(out.ruleEval.rules[0].result.keywordMatched, true);
  assert.equal(out.ruleEval.rules[0].result.passed, false);
  assert.equal(out.ruleEval.rules[0].result.matched, false);
  assert.equal(out.ruleEval.rules[0].result.semantic.verdict, 'inconclusive');
  assert.equal(out.ruleEval.rules[0].result.semantic.candidateVerdict, 'not_met');
});

for (const size of [0, 30, 31]) {
  test(`LLM ${size} text rules have exact per-rule status and bounded calls`, async () => {
    let calls=0;
    const rules=Array.from({length:size},(_,i)=>({id:`R${i}`,result:{semantic:{verdict:'inconclusive'},explainability:[]}}));
    const result=await applyLlmSemanticEvaluation({rules},{apiKey:'test-only',fetchImpl:async()=>{calls++;return {ok:true,json:async()=>({output_text:JSON.stringify({verdict:'met',confidence:80,rationale:'candidate'}),usage:{input_tokens:5}})}}});
    assert.equal(calls,Math.min(size,30));
    assert.equal(result.mode,size===0?'structured':size>30?'llm_incomplete':'llm');
    assert.equal(result.ruleEval.rules.filter(r=>r.result.evaluation.status==='complete').length,calls);
    if(size===31) { assert.equal(result.ruleEval.rules[30].result.evaluation.status,'limit_exceeded');assert.equal(result.ruleEval.rules[30].result.semantic.candidateVerdict,null);assert.match(result.warnings[0],/R30/); }
  });
}
test('structured rules do not consume budget; failures remain explicit without changing verdict method',async()=>{
 let calls=0;
 const structured={id:'S',result:{verification:'structured',semantic:{verdict:'not_met',method:'structured'}}};
 const text=id=>({id,result:{semantic:{verdict:'inconclusive',candidateVerdict:'met'},explainability:[]}});
 const result=await applyLlmSemanticEvaluation({rules:[structured,text('T1'),text('T2')]},{apiKey:'test-only',maxRules:1,fetchImpl:async()=>{calls++;throw new Error('API failed test-only');}});
 assert.equal(calls,1); assert.equal(result.ruleEval.rules[0].result.semantic.verdict,'not_met');
 assert.deepEqual(result.ruleEval.rules.map(r=>r.result.evaluation.status),['complete','failed','limit_exceeded']);
 assert.equal(result.mode,'llm_incomplete');assert.ok(!JSON.stringify(result).includes('test-only'));
 assert.equal(result.ruleEval.rules[1].result.semantic.candidateVerdict,null);
});
test('LLM requests carry a finite deadline',async()=>{
 await assert.rejects(requestLlmSemanticVerdict({apiKey:'test',timeoutMs:1,fetchImpl:async(_url,options)=>{
   assert.ok(options.signal); await new Promise(resolve=>setTimeout(resolve,5)); options.signal.throwIfAborted();
 }}),/timeout|aborted/i);
});
