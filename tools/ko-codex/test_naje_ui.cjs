const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const root=path.resolve(__dirname,'../..');
const html=fs.readFileSync(path.join(root,'nje.html'),'utf8');
const inline=[...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(x=>x[1]).sort((a,b)=>b.length-a.length)[0];
const dom=new JSDOM(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,''),{url:'https://bmaps.example/nje.html',runScripts:'outside-only'});
const w=dom.window;let mutations=0;
w.supabase={createClient:()=>({from(){mutations++;throw Error('Database call prohibited');}})};
w.pdfjsLib={GlobalWorkerOptions:{}};w.alert=()=>{};w.confirm=()=>true;
w.HTMLElement.prototype.scrollIntoView=function(){};
w.eval(inline);w._nj.set={id:'set1',title:'test'};
const popup={closed:false,focus(){},postMessage(m){this.last=m;}};w.open=()=>popup;
const requests=[];
const result={kind:'naje',problems:[{number:3,pageNum:5,side:'codex',dataUrl:'data:image/jpeg;base64,YQ==',qrUrl:'https://youtu.be/example'}],answers:{3:'②'},answerPages:[],issues:['원본 확인 필요']};
w.fetch=async(url,opts)=>{requests.push(url);return {ok:true,json:async()=>url.endsWith('/health')?{capabilities:['naje','naje-mid','naje-two-file']}:url.includes('?kind=naje')?{id:'a'.repeat(32)}:{status:'complete',result}};};
w.eval(fs.readFileSync(path.join(root,'assets/naje-codex.js'),'utf8'));
const tick=()=>new Promise(r=>setTimeout(r,10));
(async()=>{
 w.document.getElementById('njc-connect').click();
 w.dispatchEvent(new w.MessageEvent('message',{origin:'https://evil.example',source:popup,data:{type:'bmaps-ready',token:'a'.repeat(43)}}));await tick();
 assert.equal(requests.length,0,'wrong origin rejected');
 w.dispatchEvent(new w.MessageEvent('message',{origin:'http://127.0.0.1:8765',source:popup,data:{type:'bmaps-ready',token:'a'.repeat(43)}}));await tick();
 assert.match(w.document.getElementById('njc-status').textContent,/창 닫기 가능/);
 popup.closed=true;
 await w.startNajePdfLoad(new w.File(['pdf'],'test.pdf',{type:'application/pdf'}),'admin');
 assert.equal(w.eval('najeExtractedProblems[0].number'),3,'printed number preserved');
 assert.equal(w.eval('najeAnswerMap[3]'),'②');
 assert.match(w.document.getElementById('nje-check').textContent,/원본 확인 필요/);
 assert.equal(requests.some(x=>x.includes('gemini')),false);
 w.openAssignAnswerModal('admin');assert.ok(w.document.getElementById('modal-assign-answer'));
 assert.equal(mutations,0,'analysis never writes to database');
 result.answers={};
 await w.startNajePdfLoad(new w.File(['pdf'],'missing.pdf'),'admin');
 w.openAssignAnswerModal('admin');assert.ok(w.document.getElementById('pending-ans-3'),'missing answers can be entered');
 await w.njeApply();assert.equal(mutations,0,'missing answers do not silently inherit existing keys');
 assert.match(w.document.getElementById('njc-message').textContent,/3번 답/);
 result.answers={3:'x<2'};
 await w.startNajePdfLoad(new w.File(['pdf'],'inequality.pdf'),'admin');
 w.openAssignAnswerModal('admin');assert.equal(w.document.getElementById('pending-ans-3').textContent,'x<2');
 // Failed response cannot expose a partially accepted draft.
 result.problems.push({...result.problems[0]});
 await w.startNajePdfLoad(new w.File(['pdf'],'bad.pdf'),'admin');
 assert.equal(w.eval('najeExtractedProblems.length'),0);
 assert.match(w.document.getElementById('njc-message').textContent,/오류/);
 assert.equal(w._nj.busy,false);
 // Optional two-file mode waits for both inputs and uploads them in order.
 result.problems=[result.problems[0]];result.answers={3:'②'};
 w.document.getElementById('njc-two-file').checked=true;
 const before=requests.length;
 await w.startNajePdfLoad(new w.File(['pdf'],'questions.pdf',{type:'application/pdf'}),'admin');
 assert.equal(requests.length,before,'no upload until answer PDF selected');
 assert.match(w.document.getElementById('njc-message').textContent,/정답/);
 const answerInput=w.document.getElementById('njc-answer-file');
 Object.defineProperty(answerInput,'files',{value:[new w.File(['pdf'],'answers.pdf',{type:'application/pdf'})]});
 answerInput.dispatchEvent(new w.Event('change'));
 w.document.getElementById('njc-retry').click();await tick();await tick();
 assert.deepEqual(requests.slice(before),[
 'http://127.0.0.1:8765/health',
 'http://127.0.0.1:8765/jobs?kind=naje&answers=1',
 'http://127.0.0.1:8765/jobs/'+ 'a'.repeat(32) +'/answers',
 'http://127.0.0.1:8765/jobs/'+ 'a'.repeat(32)]);
 assert.equal(w.eval('najeAnswerMap[3]'),'②');assert.equal(mutations,0);
 w.document.getElementById('njc-two-file').checked=false;
 w.document.getElementById('njc-two-file').dispatchEvent(new w.Event('change'));
 // Elementary uses Codex, preserves repeated weekday numbers and multiple answers.
 w._nj.course='mid';
 result.course='mid';result.midMeta={grade:'초5',level:'A',week:1};result.issues=[];
 result.problems=Array.from({length:60},(_,i)=>({number:i+1,dayIdx:Math.floor(i/12),dayNo:i%12+1,pageNum:Math.floor(i/2)+1,dataUrl:'data:image/jpeg;base64,YQ==',qrUrl:null}));
 result.answers=Object.fromEntries(result.problems.map(p=>[p.number,p.number===58?'①, ③':'②']));
 await w.startNajePdfLoad(new w.File(['pdf'],'mid.pdf'),'admin');
 assert.equal(w.eval('najeExtractedProblems.length'),60);
 assert.equal(w.eval('najeAnswerMap[58]'),'①, ③');
 w.openAssignAnswerModal('admin');assert.ok(w.document.getElementById('modal-assign-answer'));
 assert.equal(mutations,0);
 result.problems[12].dayNo=13;
 await w.startNajePdfLoad(new w.File(['pdf'],'bad-mid.pdf'),'admin');
 assert.equal(w.eval('najeExtractedProblems.length'),0);
 assert.match(w.document.getElementById('njc-message').textContent,/요일/);
 result.course='high';
 await w.startNajePdfLoad(new w.File(['pdf'],'wrong-course.pdf'),'admin');
 assert.match(w.document.getElementById('njc-message').textContent,/과정/);
 dom.window.close();console.log('PASS Nje UI: pairing, closed popup, native editor adapter, no DB/Gemini, invalid results');
})().catch(e=>{dom.window.close();console.error(e);process.exitCode=1;});
