import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import yaml from 'js-yaml';
const root = process.cwd();
const cli = path.join(root, 'src/cli.js');
const fixture = path.join(root, 'test/fixtures/stage-a-fetch.mjs');
function run(cwd, args = [], env = {}) {
  return spawnSync(process.execPath, ['--import',fixture,cli,...args], {cwd,encoding:'utf8',timeout:10000,env:{...process.env,GITHUB_TOKEN:'',GH_TOKEN:'',OPENAI_API_KEY:'test-only',ETHERSCAN_API_KEY:'',...env}});
}
async function setup() {
  const dir=await fs.mkdtemp('/tmp/gcc-cli-stage-a-');
  await fs.writeFile(path.join(dir,'rules.yaml'),yaml.dump({rules:[{id:'ship',text:'Stable release',condition:{type:'release.exists'}}]}));
  return dir;
}

test('R08: actual CLI honors YAML semantic mode and explorer URL unless explicitly overridden', async()=>{
  const dir=await setup(); const requests=path.join(dir,'requests.log');
  await fs.writeFile(path.join(dir,'.gcc-milestone.yaml'),yaml.dump({repo:'owner/repo',milestone:'Ship',rulesFile:'rules.yaml',semanticMode:'llm',providers:'github-api,etherscan-api',contractAddress:'0x'+'1'.repeat(40),etherscanUrl:'https://custom.example/api',jsonOut:'out.json'}));
  let result=run(dir,[],{GCC_TEST_REQUEST_LOG:requests});
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'out.json'))).semanticMode,'structured');
  assert.match(await fs.readFile(requests,'utf8'),/custom.example/);
  result=run(dir,['--semantic-mode','heuristic','--etherscan-url','https://explicit.example/api'],{GCC_TEST_REQUEST_LOG:requests});
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'out.json'))).semanticMode,'heuristic');
  assert.match(await fs.readFile(requests,'utf8'),/explicit.example/);
});

test('R08: phase and batch configuration retain phase overrides, with explicit CLI highest', async()=>{
  const dir=await setup();
  const config={repo:'owner/repo',rulesFile:'rules.yaml',semanticMode:'heuristic',providers:'github-api',milestones:[{id:'M1',milestone:'Ship',semanticMode:'llm'}]};
  await fs.writeFile(path.join(dir,'.gcc-milestone.yaml'),yaml.dump(config));
  let result=run(dir,['--phase','M1','--json-out','phase.json']);
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'phase.json'))).semanticMode,'structured');
  await fs.writeFile(path.join(dir,'batch.yaml'),yaml.dump({...config,projects:[{repo:'owner/repo',phase:'M1',jsonOut:'batch.json'}]}));
  result=run(dir,['--batch','batch.yaml']);
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'batch.json'))).semanticMode,'structured');
  result=run(dir,['--batch','batch.yaml','--semantic-mode','heuristic']);
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'batch.json'))).semanticMode,'heuristic');
});

test('R03: CLI exit codes distinguish complete, inconclusive and invalid executions', async()=>{
  const dir=await setup();
  const args=['--repo','owner/repo','--milestone','Ship','--rules-file','rules.yaml','--json-out','out.json'];
  assert.equal(run(dir,args).status,0);
  assert.equal(run(dir,args,{GCC_TEST_OFFLINE:'1'}).status,2);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'out.json'))).collection.status,'incomplete');
  assert.equal(run(dir,[...args,'--rules-file','missing.yaml']).status,1);
  await fs.writeFile(path.join(dir,'batch.yaml'),yaml.dump({rulesFile:'rules.yaml',projects:[{repo:'owner/repo',milestone:'Ship'}]}));
  const batch=run(dir,['--batch','batch.yaml'],{GCC_TEST_OFFLINE:'1'});
  assert.equal(batch.status,2,batch.stderr);
  assert.match(batch.stdout,/"inconclusive":1/);
});
