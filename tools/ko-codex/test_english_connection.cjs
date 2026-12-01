const vm = require('node:vm');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const elements = new Map();
const element = id => { if (!elements.has(id)) elements.set(id, {value:'',textContent:''}); return elements.get(id); };
const listeners = {};
let opens = 0, lastMessage = '', ticks = [];
const popup = {closed:false,focus(){},postMessage(m){this.last=m;}};
let requests=[];
const context = {fetch:async(url,opts)=>{requests.push({url,opts});return {ok:true,json:async()=>({ok:true,capabilities:['english']})}},Map,Error,TypeError,Promise,AbortController,crypto:require('node:crypto').webcrypto,
 document:{getElementById:element,querySelectorAll:()=>[]},location:{origin:'https://test.example'},
 _eo:{busy:false},eoRender(){},eoReset(){},eoSetFile(){},eoScope(){},eoMsg(m){lastMessage=m;},
 setInterval(fn){ticks.push(fn);return ticks.length;},clearInterval(){},setTimeout(){return 1;},clearTimeout(){},
 addEventListener(type,fn){listeners[type]=fn;},open(){opens++;return popup;}};
(async()=>{
context.window=context;
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../../assets/en-codex.js'),'utf8'),context);
await context.eoCodexRun(false);
assert.equal(opens,0,'analysis must not create approval windows');
context.eoCodexConnect();
assert.equal(opens,1);
context.eoCodexConnect();
assert.equal(opens,1,'pending popup must not reload');
await listeners.message({origin:'https://evil.example',source:popup,data:{type:'bmaps-ready',token:'a'.repeat(43)}});
assert.equal(element('eo-codex-status').textContent,'승인 대기 중');
await listeners.message({origin:'http://127.0.0.1:8765',source:popup,data:{type:'bmaps-ready',token:'a'.repeat(43)}});
assert.equal(element('eo-codex-status').textContent,'Codex 연결됨 · 창 닫기 가능');
assert.equal(popup.last.type,'bmaps-ack');
await context.eoCodexCheck();
assert.equal(opens,1,'approved popup must stay approved');
popup.closed=true;
await listeners.message({origin:'http://127.0.0.1:8765',source:popup,data:{type:'bmaps-window-closed'}});
for(const tick of ticks.slice(0,1)) tick();
await context.eoCodexCheck();
assert.equal(element('eo-codex-status').textContent,'Codex 연결됨 · 창 닫기 가능');
assert.ok(requests.length>=3,'health requests must reach worker after popup closes');
assert.equal(requests.at(-1).opts.headers.Authorization,'Bearer '+'a'.repeat(43));
await context.eoCodexRun(false);
assert.equal(opens,1);
assert.match(lastMessage,/PDF/);
// A single analysis sends both files and only applies answers after the exam completes.
const order=[];
context.sessionStorage={getItem:()=>null,setItem(){},removeItem(){}};
context._eo.file={name:'exam.pdf',size:12};context.eoAnswerFile={name:'answers.pdf',size:10};
context.eoInvalidateAnswers=()=>order.push('invalidate');
context.eoAcceptAnswers=r=>{assert.equal(r.rows[0].answer,4);order.push('answers');};
context.eoPrepareExam=()=>order.push('prepare');
context.fetch=async(url)=>({ok:true,json:async()=>{
 if(url.includes('/answers?subject=english')){order.push('read');return {rows:[{no:1,answer:4}]};}
 if(url.includes('/jobs?')){order.push('job');return {id:'job1'};}
 if(url.endsWith('/jobs/job1'))return {status:'complete',result:{sets:[],codexReview:[]}};
 return {ok:true,capabilities:['english']};
}});
await context.eoCodexRun(false);
assert.deepEqual(order,['invalidate','read','job','answers','prepare']);
assert.equal(context._eo.busy,false);
order.length=0;
context.fetch=async(url)=>({ok:true,json:async()=>{if(url.includes('/answers?subject=english'))throw Error('bad answer PDF');return {ok:true,capabilities:['english']};}});
await context.eoCodexRun(false);
assert.deepEqual(order,['invalidate'],'failed answer parsing must not publish stale answers or start a problem job');
assert.equal(context._eo.busy,false);
context.fetch=async()=>({ok:true,json:async()=>({ok:true,capabilities:['korean']})});
order.length=0;
await context.eoCodexRun(false);
assert.match(lastMessage,/영어를 지원하지/);
assert.deepEqual(order,[], 'unsupported worker must not start analysis');
await listeners.message({origin:'http://127.0.0.1:8765',source:popup,data:{type:'bmaps-disconnected'}});
assert.equal(element('eo-codex-status').textContent,'연결 안 됨');
assert.match(lastMessage,/해제/);
await context.eoCodexRun(false);
assert.equal(opens,1,'disconnected analysis must not open more popups');
console.log('PASS: repeated connect, analysis, origin validation, acknowledgement, disconnect');

})().catch(e=>{console.error(e);process.exitCode=1});
