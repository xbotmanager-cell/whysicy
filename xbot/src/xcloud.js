'use strict';
const fs=require('fs');const path=require('path');
const BASE=(process.env.XCLOUD_BASE_URL||'https://xcloud.lupinverse.site').replace(/\/$/,'');
function key(){const k=process.env.XCLOUD_API_KEY;if(!k)throw new Error('XCLOUD_API_KEY env missing');return k;}
async function req(p,opts={}){const r=await fetch(BASE+p,{signal:AbortSignal.timeout(30000),...opts,headers:{'X-API-Key':key(),...(opts.headers||{})}});const t=await r.text();let j;try{j=JSON.parse(t)}catch{j={raw:t}}if(!r.ok)throw new Error(`Xcloud ${r.status}: ${JSON.stringify(j).slice(0,300)}`);return j;}
const PROJECT=process.env.XCLOUD_PROJECT_ID||'prj_myas4iqm_x3wjta6z';
async function list(q=''){return req(`/api/v1/files?project=${PROJECT}&limit=100`+(q?`&q=${encodeURIComponent(q)}`:''));}
async function uploadBuffer(name,buf,mime='application/octet-stream'){const fd=new FormData();fd.append('file',new Blob([buf],{type:mime}),name);return req('/api/v1/files/upload',{method:'POST',body:fd});}
async function uploadFile(file,name=path.basename(file)){return uploadBuffer(name,fs.readFileSync(file));}
async function downloadByName(name){const d=await list(name);const item=(d.items||[]).filter(x=>x.name===name).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))[0];if(!item)return null;const r=await fetch(BASE+`/api/v1/files/${encodeURIComponent(item.id)}/download`,{headers:{'X-API-Key':key()}});if(!r.ok)throw new Error('Xcloud download '+r.status);return {item,buffer:Buffer.from(await r.arrayBuffer())};}
module.exports={list,uploadBuffer,uploadFile,downloadByName,BASE};
