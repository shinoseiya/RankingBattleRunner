import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const clockScale=process.env.KAIDO_FAST_CLOCK==='1'?3:1;
const root=fileURLToPath(new URL('../',import.meta.url));
const out=process.env.KAIDO_SCREENSHOT_DIR??join(root,'tests','screenshots');
await mkdir(out,{recursive:true});
const server=spawn(process.execPath,[root+'/tests/serve.mjs','/RankingBattleRunner/'],{env:{...process.env,PORT:'4201'},windowsHide:true});
const browser=spawn(process.env.BROWSER_PATH??'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=9241','--user-data-dir='+join(out,'edge-profile-'+Date.now()),'about:blank'],{windowsHide:true});
let socket;
async function wait(fn,ms=15000){const end=Date.now()+ms;while(Date.now()<end){try{const r=await fn();if(r)return r;}catch{}await sleep(100);}throw Error('timeout '+fn);}
try{
 const page=await wait(async()=>(await(await fetch('http://127.0.0.1:9241/json/list')).json()).find(x=>x.type==='page'));
 socket=new WebSocket(page.webSocketDebuggerUrl);await once(socket,'open');
 let n=0;const pending=new Map(),errors=[];
 socket.addEventListener('message',ev=>{const m=JSON.parse(ev.data);if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result);}});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++n;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
 const run=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;};
 const click=sel=>run('document.querySelector('+JSON.stringify(sel)+').click();true');
 const shot=async name=>{const r=await send('Page.captureScreenshot',{format:'png'});await writeFile(join(out,name+'.png'),Buffer.from(r.data,'base64'));};
 await send('Runtime.enable');await send('Page.enable');await send('Network.enable');
 if(clockScale!==1)await send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{const now=performance.now.bind(performance);const raf=requestAnimationFrame.bind(window);Object.defineProperty(performance,'now',{value:()=>now()*${clockScale}});window.requestAnimationFrame=cb=>raf(t=>cb(t*${clockScale}));})()`});
 await send('Emulation.setDeviceMetricsOverride',{width:320,height:568,deviceScaleFactor:1,mobile:true});
 await send('Page.navigate',{url:'http://127.0.0.1:4201/RankingBattleRunner/'});
 await wait(()=>run('document.querySelector("#connection").innerText.includes("データ 0.3") && !document.querySelector("#course-start").disabled'));
 await shot('kaido-title-320');
 // Fresh installation starts from the two course choices only.
 await click('#course-start');
 assert.equal(await run('document.querySelectorAll("[data-route]").length'),5);
 await shot('kaido-route-map-320');
 await click('[data-route="tokaido"]');
 assert.equal(await run('document.querySelectorAll("[data-lanes]").length'),3);
 await shot('kaido-difficulty-320');
 await click('[data-lanes="3"]');
 await wait(()=>run('!document.querySelector("#race").hidden && document.querySelector("#overlay").hidden'));
 assert.equal(await run('document.querySelectorAll("[data-lane]").length'),3);
 assert(await run('document.querySelector("#answer-time").innerText.includes("6")||document.querySelector("#answer-time").innerText.includes("5")'));
 await click('#pause');await click('[data-action="end"]');
 await wait(()=>run('!document.querySelector("#page").hidden'));await click('[data-action="home"]');
 // Set all other preferences in the settings screen, then start with route and difficulty.
 await click('[data-page="settings"]');
 const change=async(name,value)=>run('(()=>{const e=document.querySelector("[data-play-setting=\\"'+name+'\\"]"); e.value='+JSON.stringify(value)+';e.dispatchEvent(new Event("change",{bubbles:true}));return true;})()');
 await change('lastMode','challenge');await change('questionType','basic_knowledge');await change('scopeId','grade6');
 await click('[data-settings-category="歴史"]');
 await shot('kaido-settings-320');
 await click('[data-action="settings-done"]');await click('#course-start');await click('[data-route="nikko"]');await click('[data-lanes="5"]');
 await wait(()=>run('!document.querySelector("#race").hidden'));
 await wait(()=>run('document.querySelector("#overlay").hidden'));
 await shot('kaido-race-320');
 console.log('race',await run('document.querySelector("#track").innerText'));
 assert.equal(await run('document.querySelectorAll("[data-lane]").length'),5);
 assert(await run('document.querySelector("#answer-time").innerText.includes("10")||document.querySelector("#answer-time").innerText.includes("9")'));
 assert(await run('Array.from(document.querySelectorAll(".candidates button")).every(e=>e.scrollWidth<=e.clientWidth+2)'));
 await click('[data-lane="4"]');
 await wait(()=>run('document.querySelector("[data-lane=\\\"4\\\"]").getAttribute("aria-pressed")==="true"'));
 await click('#pause');await shot('kaido-pause-320');
 const time=await run('document.querySelector("#clock").innerText');await sleep(500);assert.equal(await run('document.querySelector("#clock").innerText'),time);
 await click('[data-action="resume"]');
 const correctIndex=async()=>run(`(async()=>{const data=await(await fetch('./data/masters/social_basic_question_pool_v01.json')).json();const prompt=document.querySelector('#prompt').innerText;const q=data.questions.find(x=>x.prompt===prompt);if(!q)throw Error(prompt);const answer=q.options.find(o=>o.optionId===q.correctOptionId).text;return [...document.querySelectorAll('[data-lane]')].findIndex(x=>x.querySelector('.choice-text').textContent===answer);})()`);
 const chooseCorrect=async()=>{const correct=await correctIndex();assert(correct>=0);await click('[data-lane="'+correct+'"]');};
 const firstPrompt=await run('document.querySelector("#prompt").innerText');
 const firstIndex=await correctIndex();
 assert(firstIndex>=0);
 await click('[data-lane="'+((firstIndex+1)%5)+'"]');
 await sleep(6500/clockScale);
 assert.equal(await run('document.querySelector("#prompt").innerText'),firstPrompt);
 assert.equal(await run('document.querySelector("#errors").innerText'),'0');
 await wait(()=>run('document.querySelector("#errors").innerText==="1"'));
 assert.equal(await run('document.querySelector("#prompt").innerText'),firstPrompt);
 assert.notEqual(await correctIndex(),firstIndex);
 assert(await run('document.querySelector("#format").innerText.includes("再挑戦")'));
 await shot('kaido-retry-320');
 const fullRun=process.env.KAIDO_FULL_RUN==='1';
 const gates=fullRun?5:1;
 for(let i=0;i<gates;i++){
   await chooseCorrect();
   if(i===0){await sleep(2300/clockScale);await shot('kaido-gates-320');}
   if(i===4)await shot('kaido-hard-320');
   await wait(()=>run('document.querySelector("#progress").innerText.startsWith("'+(i+1)+' /")'),15000);
 }
 if(fullRun){
   await wait(()=>run('document.querySelector("#overlay-card").innerText.includes("通行印")'));
   await wait(()=>run('document.querySelector(".rest-scene")?.naturalWidth>0'));
   await shot('kaido-rest-320');
   await click('[data-action="continue"]');
   await wait(()=>run('!document.querySelector("#page").hidden'));
   await shot('kaido-result-320');
   await click('[data-action="home"]');
 } else {
   await click('#pause');await click('[data-action="quit"]');
 }
 await click('[data-page="journal"]');await shot('kaido-journal-320');
 await wait(()=>run('navigator.serviceWorker.controller!==null'));
 await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
 await send('Page.reload');
 await wait(()=>run('document.querySelector("#connection").innerText.includes("データ 0.3") && !document.querySelector("#course-start").disabled'));
 console.log('offline ready',await run('document.querySelector("#connection").innerText'));
 assert(await run('document.querySelector("#time-description").innerText.includes("分野別チャレンジ")&&document.querySelector("#time-description").innerText.includes("基礎知識")'));
 await send('Emulation.setDeviceMetricsOverride',{width:430,height:932,deviceScaleFactor:1,mobile:true});await shot('kaido-title-430');
 await send('Emulation.setDeviceMetricsOverride',{width:768,height:1024,deviceScaleFactor:1,mobile:true});await shot('kaido-title-tablet');
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});await shot('kaido-title-desktop');
 // Force one real, long normal question through the scheduler as an isolated test fixture.
 await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
 const fixture=await run(`(async()=>{const pool=await(await fetch('./data/masters/social_basic_question_pool_v01.json')).json();const candidates=pool.questions.filter(q=>q.enabledByDefault&&q.eligibleGameSlots.includes('normal_basic_gate'));const q=candidates.sort((a,b)=>b.options.reduce((n,o)=>n+o.text.length,0)-a.options.reduce((n,o)=>n+o.text.length,0))[0];const saved=JSON.parse(localStorage.getItem('ranking-battle-runner.v1'));Object.assign(saved.settings,{lastMode:'endless',questionType:'basic_knowledge',scopeId:'grade6',detailCategory:''});saved.settings.categoryChoices={...saved.settings.categoryChoices,'basic_knowledge:endless':[q.examDomain]};saved.history={cycle:1,seen:Object.fromEntries(pool.questions.filter(x=>x.questionId!==q.questionId).map(x=>[x.questionId,true])),prompts:{},recent:[],misses:[],results:{}};localStorage.setItem('ranking-battle-runner.v1',JSON.stringify(saved));return {route:q.eligibleRouteIds[0],domain:q.examDomain,prompt:q.prompt};})()`);
 await send('Emulation.setDeviceMetricsOverride',{width:320,height:568,deviceScaleFactor:1,mobile:true});
 await send('Page.reload');await wait(()=>run('document.querySelector("#connection").innerText.includes("データ 0.3") && !document.querySelector("#course-start").disabled'));
 await click('#course-start');await click('[data-route="'+fixture.route+'"]');await click('[data-lanes="5"]');
 await wait(()=>run('!document.querySelector("#race").hidden&&document.querySelector("#overlay").hidden'));
 assert.equal(await run('document.querySelector("#prompt").innerText'),fixture.prompt);
 assert(await run('Array.from(document.querySelectorAll(".candidates button")).every(e=>e.scrollWidth<=e.clientWidth+2&&e.scrollHeight<=e.clientHeight+2)'));
 assert(await run('document.querySelector("#candidates").scrollHeight<=document.querySelector("#candidates").clientHeight+2'));
 await shot('kaido-long-320');
 await send('Emulation.setDeviceMetricsOverride',{width:430,height:932,deviceScaleFactor:1,mobile:true});await sleep(150);await shot('kaido-long-430');
 assert.equal(errors.length,0,JSON.stringify(errors));
 console.log('browser passed');
} finally {socket?.close();browser.kill();server.kill();}
