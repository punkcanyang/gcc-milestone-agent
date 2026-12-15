import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { collectReportAttachments } from '../src/report-attachments.js';
import { renderHtmlReport } from '../src/html-report.js';
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9WQAAAAASUVORK5CYII=','base64');
test('item-only and provider screenshots share portable manifest independent of output directory',async()=>{
 const dir=await fs.mkdtemp('/tmp/gcc-b-attachments-'); const file=path.join(dir,'pixel.png'); await fs.writeFile(file,pixel);
 const evidence={items:[{source:'article-crawler',metadata:{attachments:[{path:file}]}}],providerMeta:{'article-crawler':{attachments:[{path:file}]}}};
 const result=await collectReportAttachments(evidence,dir); assert.equal(result.attachments.length,1); assert.deepEqual(result.warnings,[]);
 assert.equal(result.attachments[0].url,`data:image/png;base64,${pixel.toString('base64')}`);
 assert.ok(!JSON.stringify(result).includes(dir));
 const html=renderHtmlReport({attachments:result.attachments,rules:[],evidenceCounts:{},evidenceLinks:{},providerBonusBreakdown:{},ruleStats:{passed:0,total:0}});
 for(const sub of ['root','reports','custom/path']) { const target=path.join(dir,sub,'report.html');await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,html);assert.match(await fs.readFile(target,'utf8'),/src="data:image\/png;base64,/); }
});
test('attachments reject traversal, symlinks outside run, missing files and unsupported formats',async()=>{
 const dir=await fs.mkdtemp('/tmp/gcc-b-attachments-');const run=path.join(dir,'run');await fs.mkdir(run);
 await fs.writeFile(path.join(dir,'outside.png'),pixel);await fs.symlink(path.join(dir,'outside.png'),path.join(run,'link.png'));
 await fs.writeFile(path.join(run,'text.png'),'secret text');
 const paths=[path.join(dir,'outside.png'),path.join(run,'link.png'),path.join(run,'missing'),path.join(run,'text.png')];
 const result=await collectReportAttachments({items:[{source:'test',metadata:{attachments:paths.map(path=>({path}))}}]},run);
 assert.equal(result.attachments.length,0);assert.equal(result.warnings.length,4);
});

test('PDF command entry runs through symlink paths and reports missing arguments',async()=>{
 const {spawnSync}=await import('node:child_process');
 const dir=await fs.mkdtemp('/tmp/gcc-b-pdf-entry-');const alias=path.join(dir,'pdf.mjs');
 await fs.symlink(path.resolve('src/html-to-pdf.js'),alias);
 const result=spawnSync(process.execPath,[alias],{encoding:'utf8',timeout:10000});
 assert.equal(result.status,1);assert.match(result.stderr,/Usage: node html-to-pdf.js/);
});
