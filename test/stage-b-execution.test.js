import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import yaml from 'js-yaml';
import { orderedPhases, prepareExecution } from '../src/execution.js';
import { desktopConfiguration, projectConfig } from '../src/desktop-contract.js';
const root = process.cwd();
const fixture = path.join(root,'test/fixtures/stage-a-fetch.mjs');
const env = { ...process.env, GITHUB_TOKEN:'',GH_TOKEN:'',OPENAI_API_KEY:'',ETHERSCAN_API_KEY:'',NODE_OPTIONS:'' };
const temp = () => fs.mkdtemp(path.join(os.tmpdir(),'gcc-b-contract-'));
const spawn = (script,cwd,args=[],input) => spawnSync(process.execPath,['--import',fixture,path.join(root,'src',script),...args],{cwd,env,input,encoding:'utf8',timeout:15000});
const json = async file => JSON.parse(await fs.readFile(file,'utf8'));
const comparable = p => ({repo:p.repo,milestone:p.milestone,phase:p.phase,status:p.status,score:p.score,collection:p.collection,rules:p.rules,providers:p.providers,since:p.since,semanticMode:p.semanticMode,dependencyWarnings:p.dependencyWarnings,evidenceCounts:p.evidenceCounts});
async function setup() {
 const dir=await temp(); const rulesFile=path.join(dir,'rules.yaml');
 await fs.writeFile(rulesFile,yaml.dump({rules:[{id:'release',text:'Ship',condition:{type:'release.exists'}}]}));
 const phases=[{id:'M2',title:'Second',milestone:'Ship second',dependsOn:['M1'],since:'2026-09-01'},{id:'M1',title:'First',milestone:'Ship first',dependsOn:[]}];
 const config={repo:'owner/repo',rulesFile,providers:'github-api',semanticMode:'heuristic',dependencyPolicy:'require-met',milestones:phases};
 const project={repo:'owner/repo',configYaml:yaml.dump(config),phases:phases.map(p=>({phase_id:p.id,title:p.title,depends_on:JSON.stringify(p.dependsOn)}))};
 return {dir,config,project};
}
test('CLI and desktop single phase use identical config, overrides and phase metadata', async()=>{
 const {dir,config,project}=await setup(); await fs.writeFile(path.join(dir,'.gcc-milestone.yaml'),yaml.dump(config));
 const cli=spawn('cli.js',dir,['--phase','M1','--json-out','cli.json','--milestone','Explicit title']); assert.equal(cli.status,0,cli.stderr);
 const desktop=spawn('desktop-bridge.js',dir,[],JSON.stringify({version:1,project,workspace:{reportsDir:path.join(dir,'desktop'),profilesDir:dir},options:{phase:'M1',milestone:'Explicit title'}}));
 assert.equal(desktop.status,0,desktop.stdout+desktop.stderr);
 const event=desktop.stdout.trim().split('\n').map(JSON.parse).find(e=>e.event==='result');
 assert.deepEqual(comparable(await json(path.join(dir,'cli.json'))),comparable(await json(event.result.json_path)));
 assert.equal((await json(event.result.json_path)).phase.id,'M1');
});
test('CLI and desktop pipelines share ordering, dependencies, statuses and separate outputs', async()=>{
 const {dir,config,project}=await setup(); await fs.writeFile(path.join(dir,'.gcc-milestone.yaml'),yaml.dump(config));
 const cli=spawn('cli.js',dir,['--pipeline','--reports-dir','cli']); assert.equal(cli.status,0,cli.stderr);
 const desktop=spawn('desktop-bridge.js',dir,[],JSON.stringify({version:1,pipeline:true,project,workspace:{reportsDir:path.join(dir,'desktop'),profilesDir:dir},options:{}}));
 assert.equal(desktop.status,0,desktop.stdout+desktop.stderr);
 const runs=desktop.stdout.trim().split('\n').map(JSON.parse).filter(e=>e.event==='result').map(e=>e.result);
 assert.deepEqual(runs.map(r=>r.phase_id),['M1','M2']); assert.equal(new Set(runs.map(r=>r.json_path)).size,2);
 const cliReports=await Promise.all((await fs.readdir(path.join(dir,'cli'))).filter(f=>f.endsWith('.json')).map(f=>json(path.join(dir,'cli',f))));
 for(const run of runs) assert.deepEqual(comparable(await json(run.json_path)),comparable(cliReports.find(p=>p.phase.id===run.phase_id)));
});
test('strict dependency failure preserves completed phase; warn policy continues',async()=>{
 const {dir,project}=await setup(); const cfg=yaml.load(project.configYaml); cfg.rulesFile=path.join(dir,'text.yaml');
 await fs.writeFile(cfg.rulesFile,'rules:\n  - id: text\n    text: Review manually\n    keywords: [docs]\n'); project.configYaml=yaml.dump(cfg);
 const request={version:1,pipeline:true,project,workspace:{reportsDir:path.join(dir,'reports'),profilesDir:dir},options:{}};
 let out=spawn('desktop-bridge.js',dir,[],JSON.stringify(request)); assert.equal(out.status,1);
 let events=out.stdout.trim().split('\n').map(JSON.parse); assert.equal(events.filter(e=>e.event==='result').length,1); assert.match(events.find(e=>e.event==='error').message,/blocked/);
 assert.equal((await json(events.find(e=>e.event==='result').result.json_path)).status,'inconclusive');
 request.options.dependencyPolicy='warn'; out=spawn('desktop-bridge.js',dir,[],JSON.stringify(request)); assert.equal(out.status,2,out.stderr);
 events=out.stdout.trim().split('\n').map(JSON.parse); assert.equal(events.filter(e=>e.event==='result').length,2); assert.ok(events.some(e=>e.event==='complete'));
});
test('cycles, unknown dependencies, malformed DB graph and conflicting repo reject before collection',()=>{
 assert.throws(()=>orderedPhases([{id:'A',dependsOn:['B']},{id:'B',dependsOn:['A']}]),/cycle/);
 assert.throws(()=>orderedPhases([{id:'A',dependsOn:['missing']}]),/unknown/);
 assert.throws(()=>projectConfig({repo:'a/b',configYaml:'repo: other/repo'}),/differs/);
 assert.throws(()=>projectConfig({repo:'a/b',phases:[{phase_id:'A',depends_on:'invalid'}]}));
 assert.throws(()=>desktopConfiguration({version:1,options:{out:'outside'}},{reportsDir:'/tmp',profilesDir:'/tmp'}),/Settings|setting/);
});
test('custom profile resolves after phase and explicit overrides, and output paths never collide',async()=>{
 const dir=await temp(); await fs.writeFile(path.join(dir,'custom.yaml'),'rules: []');
 const config={repo:'a/b',milestone:'Review',profile:'custom',milestones:[{id:'M1',profile:'gcc-allocation'}]};
 let resolved=await prepareExecution({phase:'M1'},config,{cwd:dir,profilesDir:dir}); assert.equal(resolved.rulesFile,undefined);
 resolved=await prepareExecution({phase:'M1',profile:'custom'},config,{cwd:dir,profilesDir:dir}); assert.equal(resolved.rulesFile,path.join(dir,'custom.yaml'));
 await assert.rejects(prepareExecution({profile:'missing'},config,{cwd:dir,profilesDir:dir}),/unavailable/);
 const paths=await Promise.all(Array.from({length:5},()=>prepareExecution({phase:'M1'},config,{cwd:dir,profilesDir:dir})));
 assert.equal(new Set(paths.map(p=>p.jsonOut)).size,5);
});

test('root phase has no dependency requirement; strict partial dependency is blocked',async()=>{
 const {dir,config}=await setup();const reportsDir=path.join(dir,'reports');await fs.mkdir(reportsDir);
 await fs.writeFile(path.join(reportsDir,'broken.json'),'{broken');
 assert.deepEqual((await prepareExecution({phase:'M1',reportsDir},config,{cwd:dir})).dependencyWarnings,[]);
 await fs.writeFile(path.join(reportsDir,'prior.json'),JSON.stringify({repo:'owner/repo',phase:{id:'M1'},generatedAt:'2026-10-25T00:00:00Z',status:'partially_met'}));
 await assert.rejects(prepareExecution({phase:'M2',reportsDir},config,{cwd:dir}),/blocked/);
});
test('pipeline rejects shared output destinations before invoking a provider',async()=>{
 const {executePipeline}=await import('../src/execution.js');
 const {config}=await setup();
 await assert.rejects(executePipeline({out:'same.md'},config,{}),/per-phase output/);
 const cli=spawn('cli.js',root,['--batch','missing.yaml','--pipeline']);
 assert.equal(cli.status,1);assert.match(cli.stderr,/cannot be combined/);
});

test('project-level milestone remains effective and YAML cannot invent unmanaged DB phases',()=>{
 const result=projectConfig({repo:'a/b',configYaml:'milestone: Project acceptance',phases:[{phase_id:'M1',title:'Display title',depends_on:'[]'}]});
 assert.equal(result.milestones[0].milestone,'Project acceptance');
 assert.throws(()=>projectConfig({repo:'a/b',configYaml:'milestones: [{id: M1, milestone: Ship}]',phases:[]}),/unmanaged/);
});
test('desktop environment token reaches GitHub headers without entering report or bridge output',async()=>{
 const {dir,project}=await setup();const sentinel='fixture-token-stage-b';
 const input={version:1,project,workspace:{reportsDir:path.join(dir,'reports'),profilesDir:dir},options:{phase:'M1'}};
 const output=spawnSync(process.execPath,['--import',fixture,path.join(root,'src/desktop-bridge.js')],{cwd:dir,encoding:'utf8',timeout:10000,input:JSON.stringify(input),env:{...env,GITHUB_TOKEN:sentinel,GCC_TEST_EXPECT_TOKEN:sentinel}});
 assert.equal(output.status,0,output.stdout+output.stderr);assert.ok(!(output.stdout+output.stderr).includes(sentinel));
 const reportPath=output.stdout.trim().split('\n').map(JSON.parse).find(e=>e.event==='result').result.json_path;
 assert.ok(!(await fs.readFile(reportPath,'utf8')).includes(sentinel));
});
