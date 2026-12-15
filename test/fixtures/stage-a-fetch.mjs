// CLI subprocess fixture: all requests are intercepted; never reaches a service.
import fs from 'node:fs';
globalThis.fetch = async (input, options = {}) => {
  const url = String(input);
  if (process.env.GCC_TEST_EXPECT_TOKEN && options.headers?.Authorization !== `Bearer ${process.env.GCC_TEST_EXPECT_TOKEN}`) throw new Error('Fixture expected configured token in Authorization header');
  if (process.env.GCC_TEST_REQUEST_LOG) fs.appendFileSync(process.env.GCC_TEST_REQUEST_LOG, url + '\n');
  if (process.env.GCC_TEST_OFFLINE === '1') return {ok:false,status:403,statusText:'Forbidden',headers:new Headers(),text:async()=> 'fixture forbidden'};
  let data;
  if (url.includes('/readme')) data = {content: Buffer.from('# Fixture README').toString('base64')};
  else if (url.includes('/releases?')) data = [{name:'v1',published_at:'2026-10-01T00:00:00Z',draft:false,prerelease:false,html_url:'https://github.com/owner/repo/releases/v1'}];
  else if (/\/(commits|pulls|issues)\?/.test(url)) data = [];
  else if (url.includes('module=contract')) data = {status:'1',result:[{ABI:'[]',ContractName:'fixture',contractCreator:'fixture',txHash:'fixture'}]};
  else throw new Error('Unexpected fixture URL');
  return {ok:true,status:200,headers:new Headers(),json:async()=>data,text:async()=>JSON.stringify(data)};
};
