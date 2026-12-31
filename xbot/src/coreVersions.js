'use strict';
const crypto=require('crypto');const xc=require('./xcloud');
// Versioned core storage on Xcloud: never overwrite. Each changed core = xbot-core-v<N>-<sha>.zip
// Owner-gate ping: HEAD/GET GATE_URL, hash response; if changed vs latest stored, save new version.
// NOTE: only use with owner permission. Loading/executing downloaded core is intentionally NOT done here.
async function latestCore(){const d=await xc.list('xbot-core-v');const items=(d.items||[]).filter(x=>/^xbot-core-v\d+-/.test(x.name)).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));return items[0]||null;}
async function saveCoreVersion(buffer){const sha=crypto.createHash('sha256').update(buffer).digest('hex').slice(0,12);const latest=await latestCore();if(latest&&latest.name.includes(sha))return {unchanged:true,item:latest};const n=latest?Number((latest.name.match(/v(\d+)-/)||[])[1]||0)+1:1;const name=`xbot-core-v${n}-${sha}.zip`;const item=await xc.uploadBuffer(name,buffer,'application/zip');return {unchanged:false,name,item};}
async function checkOwnerGate(){const url=process.env.GATE_URL;if(!url)return {skipped:'GATE_URL not set'};const r=await fetch(url,{method:'GET'});const buf=Buffer.from(await r.arrayBuffer());return saveCoreVersion(buf);}
function startGateWatch(hours=Number(process.env.XBOT_GATE_CHECK_HOURS||6)){const t=setInterval(()=>checkOwnerGate().catch(e=>console.error('[XBOT core]',e.message)),hours*3600*1000);t.unref?.();return t;}
module.exports={latestCore,saveCoreVersion,checkOwnerGate,startGateWatch};
