import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
// 使用 Vite 自己的 esbuild 轉譯 TypeScript，避免引入另一套測試框架。
const requireVite = createRequire(import.meta.resolve('vite'));
const { build } = requireVite('esbuild');
const bundle = await build({ entryPoints:[fileURLToPath(new URL('../src/lib/store.ts',import.meta.url))],bundle:true,format:'esm',platform:'node',write:false,
 plugins:[{name:'mock-native-boundary',setup(build){
  build.onResolve({filter:/^@tauri-apps\/api\/(core|event)$/},args=>({path:args.path,namespace:'test-native'}));
  build.onLoad({filter:/.*/,namespace:'test-native'},args=>({contents:args.path.endsWith('/core')?'export const invoke = (...args) => globalThis.__nativeTest(...args);':'export const listen = async () => () => {};'}));
 }}] });
const {useStore} = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const initial=useStore.getState();
function reset(handler) {useStore.setState(initial,true);globalThis.__nativeTest=handler;}
test('single phase sends managed IDs and leaves config defaults to backend; never duplicate-saves result',async()=>{
 const calls=[];
 reset(async(name,args)=>{calls.push([name,args]);if(name==='run_verification') return {success:true,summary:'done',json_path:'/report.json'};return [];});
 const result=await useStore.getState().runVerification({repo:'',milestone:''},7,'M2');
 assert.equal(result.success,true);
 assert.deepEqual(calls[0],['run_verification',{request:{repo:'',milestone:'',project_id:7,phase:'M2'}}]);
 assert.ok(!calls.some(([name])=>name==='save_run_result'));
 assert.ok(calls.some(([name])=>name==='get_project_runs'));
 assert.equal(useStore.getState().isRunning,false);
});
test('pipeline is exactly one backend request; no frontend sorting or failed-phase fallback',async()=>{
 const calls=[];
 reset(async(name,args)=>{calls.push([name,args]);if(name==='run_verification') return {success:false,summary:'',error:'dependency cycle'};return [];});
 assert.equal(await useStore.getState().runProjectPipeline(9),false);
 assert.equal(calls.filter(([name])=>name==='run_verification').length,1);
 assert.equal(calls[0][1].request.pipeline,true);
 assert.equal(calls[0][1].request.project_id,9);
 assert.equal(useStore.getState().lastResult.error,'dependency cycle');
 assert.equal(useStore.getState().activePipelineProjectId,null);
});
test('settings errors propagate and saved store never retains raw token',async()=>{
 reset(async(name)=>{if(name==='save_app_config')throw new Error('vault locked');});
 await assert.rejects(useStore.getState().saveConfig({reports_dir:'reports',github_token:'test-secret'}),/vault locked/);
 reset(async(name)=>name==='get_app_config'?{reports_dir:'custom',token_configured:true}:undefined);
 await useStore.getState().saveConfig({reports_dir:'custom',github_token:'test-secret'});
 assert.deepEqual(useStore.getState().config,{reports_dir:'custom',token_configured:true});
});
test('execution error resets state and is shown to user',async()=>{
 reset(async()=>{throw new Error('packaged engine missing');});
 const result=await useStore.getState().runVerification({repo:'a/b',milestone:'test'});
 assert.equal(result.success,false);assert.match(result.error,/engine missing/);assert.equal(useStore.getState().isRunning,false);
});

test('offline replay submits a report ID without a project and refreshes history', async () => {
  const calls = [];
  reset(async (name, args) => {
    calls.push([name, args]);
    if (name === 'run_verification') return { success: true, json_path: '/replay.json' };
    return [{ id: 'replay', json_path: '/replay.json' }];
  });
  await useStore.getState().runVerification({ repo: '', milestone: '', replay_id: 'original' });
  assert.deepEqual(calls.map(([name]) => name), ['run_verification', 'list_reports']);
  assert.equal(calls[0][1].request.replay_id, 'original');
  assert.equal(calls[0][1].request.project_id, undefined);
  assert.equal(useStore.getState().reports[0].id, 'replay');
});

test('direct report reload and slow previous reads cannot replace a newer draft', async () => {
  const reports = ['a', 'b'].map(id => ({ id, json_path: id + '.json', report_path: id + '.md' }));
  let resume, reading;
  const started = new Promise(resolve => { reading = resolve; });
  reset(async (name, args) => {
    if (name === 'list_reports') return reports;
    if (name === 'read_report_json') {
      if (args.jsonPath === 'a.json') {
        reading();
        await new Promise(resolve => { resume = resolve; });
      }
      return { runId: args.jsonPath };
    }
    return args.reportPath;
  });
  const first = useStore.getState().loadReport('a');
  await started;
  await useStore.getState().loadReport('b');
  resume();
  await first;
  assert.equal(useStore.getState().currentReport.runId, 'b.json');
  assert.equal(useStore.getState().currentReportMarkdown, 'b.md');
  await useStore.getState().loadReport('missing');
  assert.equal(useStore.getState().currentReport, null);
  assert.equal(useStore.getState().currentReportMarkdown, null);
  assert.equal(useStore.getState().isLoadingReport, false);
});
