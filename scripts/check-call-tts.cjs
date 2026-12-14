// Tests with fake audio and fake provider responses. Never calls a live API.
const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const ts=require('typescript');const assert=require('node:assert/strict');
function load(file, extra={}, stubs={}) {
 const exports={};
 const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,require:name=>{if(stubs[name])return stubs[name];if(name==='./call-speech')return load('lib/call-speech.ts');return {};},console,Blob,Response,FormData,DOMException,AbortController,setTimeout,clearTimeout,...extra});
 return exports;
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 let requests=[];
 const tts=load('lib/tts-service.ts',{fetch:async(url,init)=>{requests.push({url,init});return new Response(JSON.stringify({data:{audio:'01020304'}}),{headers:{'content-type':'application/json'}});}}, {'./speech-text':{stripActionsForSpeech:t=>t}});
 const config={provider:'Minimax',apiKey:'fake-test-key',defaultVoice:'fake',enableTTS:true,enableSTT:false};
 const controller=new AbortController();
 const blob=await tts.synthesizeSpeech('hello',config,{signal:controller.signal});
 assert.equal(blob.size,4);assert.equal(JSON.parse(requests[0].init.body).audio_setting.sample_rate,44100);
 assert.equal(JSON.parse(requests[0].init.body).stream,false);
 controller.abort();assert.equal(requests[0].init.signal.aborted,false); // listener removed after body consumed
 let bodyCanceled=false;
 const aborting=load('lib/tts-service.ts',{fetch:async(url,init)=>({status:200,statusText:'OK',headers:{},arrayBuffer:()=>new Promise((resolve,reject)=>{init.signal.addEventListener('abort',()=>{bodyCanceled=true;reject(new DOMException('aborted','AbortError'));});})})},{'./speech-text':{stripActionsForSpeech:t=>t}});
 const c=new AbortController();const pending=aborting.synthesizeSpeech('hello',config,{signal:c.signal});
 await tick();c.abort();await assert.rejects(pending,{name:'AbortError'});assert.equal(bodyCanceled,true);
 const played=[];requests=[];
 const playback=tts.playCallSpeech('一。二。三。',config,clip=>{played.push(clip);return {promise:Promise.resolve(),abort(){}};});
 assert.equal((await playback.promise).length,3);assert.equal(requests.length,3);assert.equal(played.length,3);
 requests=[];const whole=tts.playCallSpeech('一。二。',config,()=>({promise:Promise.resolve(),abort(){}}),{preserveWhole:true});
 await whole.promise;assert.equal(requests.length,1);
 let resolvePlay;let stopped=0;let count=0;
 const replay=tts.playCallAudioClips([blob,blob],()=>{count++;return {promise:new Promise(resolve=>{resolvePlay=resolve;}),abort(){stopped++;resolvePlay();}};});
 replay.abort();await replay.promise;assert.equal(count,1);assert.equal(stopped,1);
 let form;
 const stt=load('lib/stt-cloud.ts',{fetch:async(url,init)=>{form=init.body;return new Response(JSON.stringify({text:'hello'}),{headers:{'content-type':'application/json'}});}});
 assert.equal(await stt.transcribeAudioBlob(new Blob(['fake'],{type:'audio/wav'}),{baseUrl:'https://example.invalid',apiKey:'fake',model:'fake'},undefined,'en'),'hello');
 assert.equal(form.get('language'),'en');
 const notes=load('lib/call-languages.ts');
 assert.equal(notes.callLanguageNote('default'),undefined);
 assert.match(notes.callLanguageNote('en'),/英文台词 \| 中文释义/);
 requests=[];
 await tts.playCallSpeech('好。'.repeat(30),config,()=>({promise:Promise.resolve(),abort(){}})).promise;
 assert.ok(requests.length<=8);
 console.log('PASS MiniMax audio settings, external cancel during response body, sentence playback, whole-route fallback and cached replay cancellation');
})().catch(error=>{console.error(error);process.exitCode=1;});
