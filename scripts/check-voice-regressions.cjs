// Run with node scripts/check-voice-regressions.cjs. No API calls or device data.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
function load(file, globals = {}) {
    const exports = {};
    const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const localRequire = name => {
        if (name.startsWith('.')) return load(path.join(path.dirname(file), name + '.ts'), globals);
        throw new Error('Unexpected test dependency ' + name);
    };
    vm.runInNewContext(code, { exports, console, require: localRequire, ...globals });
    return exports;
}
let now = 1000;
const events = {};
let worker;
class MockWorker {
    constructor() { worker = this; }
    postMessage() {}
    terminate() {}
}
const timers = load('lib/bg-timer.ts', {
    Date: { now: () => now },
    window: { addEventListener: (name, cb) => { events[name] = cb; }, removeEventListener: name => { delete events[name]; } },
    Worker: MockWorker, setInterval, clearInterval, setTimeout, clearTimeout, DOMException,
});
let once = 0, repeat = 0;
timers.bgSetTimeout(() => once++, 100);
const cancel = timers.bgSetInterval(() => repeat++, 100);
now = 1150;
events['shell-bg-tick']({ type: 'shell-bg-tick' });
assert.equal(once, 1); assert.equal(repeat, 1);
events['shell-bg-tick']({ type: 'shell-bg-tick' });
assert.equal(once, 1); assert.equal(repeat, 1);
now = 2000;
events['shell-call-overlay']({ type: 'shell-call-overlay', detail: { action: 'reply' } });
assert.equal(repeat, 1);
events['shell-call-overlay']({ type: 'shell-call-overlay', detail: { action: 'tick' } });
assert.equal(repeat, 2);
cancel();
worker.onmessage({ data: { type: 'tick', id: 'bg_1' } });
assert.equal(once, 1);
let canceled = 0;
timers.bgSetTimeout(() => canceled++, 10)();
now += 100;
events['shell-bg-tick']({ type: 'shell-bg-tick' });
assert.equal(canceled, 0);
timers.bgTimerCleanup();
assert.equal(Object.keys(events).length, 0);
const { stripActionsForSpeech, cleanCallDisplayText } = load('lib/speech-text.ts');
assert.equal(cleanCallDisplayText('@左耳→面前→右耳贴近\n好，(breath) 在这里。(exhale)'), '好， 在这里。');
assert.equal(cleanCallDisplayText('（伸手扶了一下镜框）\n晚安 (chuckle)'), '（伸手扶了一下镜框）\n晚安');
assert.equal(stripActionsForSpeech('晚安 (exhale)，(inhale) 睡吧。'), '晚安 ， 睡吧。');
assert.equal(stripActionsForSpeech('(breath) 你好\n（他轻轻笑了）\n*靠近*晚安'), '你好\n\n晚安');
assert.equal(stripActionsForSpeech('你好（明天见）'), '你好（明天见）');
assert.equal(stripActionsForSpeech('晚安（抬手摸了摸你的头），早点睡。'), '晚安，早点睡。');
assert.equal(stripActionsForSpeech('（俯身（轻轻抱住你））晚安。'), '晚安。');
assert.equal(stripActionsForSpeech('【低头靠近】晚安 [chuckles]。'), '晚安 。');
assert.equal(stripActionsForSpeech('**抬手抱住你**晚安。'), '晚安。');
assert.equal(stripActionsForSpeech('<action>从身后抱住你</action>晚安。'), '晚安。');
assert.equal(stripActionsForSpeech('旁白：他走到你身边\n晚安。'), '晚安。');
assert.equal(stripActionsForSpeech('今晚（或者明晚）见，我想抱住你。'), '今晚（或者明晚）见，我想抱住你。');
const { toCloudSttConfig } = load('lib/stt-cloud.ts', { require: () => ({}) });
assert.equal(toCloudSttConfig({ provider: 'Minimax', apiKey: 'test' }), null);
assert.equal(toCloudSttConfig({ provider: 'OpenAI', apiKey: ' ' }), null);
assert.equal(toCloudSttConfig({ provider: 'OpenAI', apiKey: 'test', enableSTT: false }), null);
assert.equal(toCloudSttConfig({ provider: 'SiliconFlow', apiKey: 'test' }).model, 'FunAudioLLM/SenseVoiceSmall');
assert.equal(toCloudSttConfig({ provider: 'OpenAI', apiKey: 'test' }).model, 'whisper-1');
const spatial = load('lib/spatial-route.ts');
const route = spatial.parseSpatialRoute('左后方远处→突然左耳贴近');
assert.equal(route.length, 2);
assert.equal(route[0].angle, 135); assert.equal(route[0].distance, 2);
assert.equal(route[1].angle, 90); assert.equal(route[1].distance, 0.12);
assert.equal(route[1].transition, 'quick');
assert.equal(spatial.parseSpatialRoute('右后方0.3米')[0].angle, 225);
assert.equal(spatial.parseSpatialRoute('37度2米')[0].angle, 37);
assert.equal(spatial.parseSpatialRoute('37度2米')[0].distance, 2);
const extracted = spatial.extractSpatialRoute('@左后方远处→突然左耳贴近 晚安');
assert.equal(extracted.text, '晚安'); assert.equal(extracted.points.length, 2);
assert.equal(stripActionsForSpeech('@左后方远处→突然左耳贴近 (breath) 晚安'), '晚安');
const timeline = spatial.spatialTimeline(route, 8);
assert.equal(timeline[1].time, 0.25);
assert.equal(timeline[timeline.length - 1].time, 8);
const { takeRouteTag, nearFieldBalance, earFocus } = load('lib/binaural-rt.ts');
for (const [side, angle, sign] of [['左', 90, 1], ['右', 270, -1]]) {
    const ear = sign > 0 ? 0 : 1;
    for (const tag of [`${side}耳贴近`, `${side}耳边`, `贴${side}耳`, `${side}耳畔`]) {
        const result = takeRouteTag(`@${tag} 晚安`);
        assert.equal(result.text, '晚安');
        assert.equal(result.points[0].distance, 0.12);
        assert.equal(result.points[0].angle, angle);
    }
    const journey = takeRouteTag(`@${side}边→突然${side}耳贴近→${side}边 晚安`);
    assert.equal(journey.text, '晚安');
    assert.equal(journey.points.map(p => p.distance).join(','), '0.8,0.12,0.8');
    const approach = takeRouteTag(`@${side}边→${side}耳靠近→${side}耳贴近→${side}边 奶茶到了`);
    assert.equal(approach.points.map(p => p.distance).join(','), '0.8,0.18,0.12,0.8');
    assert.equal(approach.text, '奶茶到了');
    assert.equal(spatial.parseSpatialRoute(`${side}耳0.01米`)[0].distance, 0.12);
    assert.equal(earFocus(sign, 0.12)[ear], 1);
    assert.equal(earFocus(sign, 0.12)[1-ear], 0);
    assert.equal(earFocus(sign, 0.18).join(','), '0,0');
    assert.equal(earFocus(0, 0.12).join(','), '0,0');
    assert.ok(Math.abs(earFocus(sign, 0.15)[ear] - 0.5) < 1e-6);
    const atEar = nearFieldBalance(sign, 0.12);
    assert.equal(atEar[ear], 1);
    assert.ok(atEar[1-ear] > 0.18 && atEar[1-ear] < 0.21);
    const close = nearFieldBalance(sign, 0.18);
    assert.equal(close[ear], 1);
    assert.ok(close[1-ear] > 0.4 && close[1-ear] < 0.45);
    assert.equal(nearFieldBalance(sign, 0.8).join(','), '1,1');
    assert.equal(nearFieldBalance(0, 0.18).join(','), '1,1');
    let prev = 0;
    for (let cm = 12; cm <= 100; cm++) {
        const level = nearFieldBalance(sign, cm / 100)[1-ear];
        assert.ok(level >= prev && level <= 1);
        prev = level;
    }
}
assert.equal(takeRouteTag('@右后方远处→左耳贴近 晚安').points[0].angle, 225);
async function checkSpatialInitialization() {
    const events = [];
    const param = () => ({
        value: 0,
        setValueAtTime(value, time) { events.push({ value, time }); },
        linearRampToValueAtTime() {}, cancelScheduledValues() {},
    });
    const node = () => ({ connect() {}, disconnect() {}, gain: param(), frequency: param(), Q: param() });
    const panner = { ...node(), positionX: param(), positionY: param(), positionZ: param() };
    const gains = [], filters = [];
    const ctx = { currentTime: 10, createGain() {
        const g = node();
        const trace = [];
        g.gain.setValueAtTime = g.gain.linearRampToValueAtTime = (v, t) => trace.push([v, t]);
        gains.push(trace);
        return g;
    }, createPanner: () => panner,
        createChannelSplitter: node, createChannelMerger: node, createBiquadFilter() {
            const filter = node();
            filter.trace = [];
            filter.gain.setValueAtTime = filter.gain.linearRampToValueAtTime = (v,t) => filter.trace.push([v,t]);
            filters.push(filter);
            return filter;
        } };
    const { createMorphChain } = load('lib/binaural-rt.ts');
    const chain = await createMorphChain(ctx);
    chain.schedule(['left'], 'near', 10.03, 3);
    assert.ok(events.some(event => event.time === 10 && Math.abs(event.value + 0.12) < 1e-8),
        'left-ear position must be initialized before playback starts');
    const [left, right] = gains.slice(-2);
    assert.equal(left[0][0], 1); assert.ok(right[0][0] < 0.21);
    chain.schedule(spatial.parseSpatialRoute('左边→突然左耳贴近→左边'), null, 11, 4);
    assert.ok(left.every(([v]) => v === 1));
    assert.ok(right.some(([v,t]) => t === 11.25 && v < 0.21));
    assert.ok(right.some(([v,t]) => t === 13 && v < 0.21));
    assert.equal(right.at(-1)[0], 1);
    for (const type of ['lowshelf', 'peaking']) {
        const [near, other] = filters.filter(f => f.type === type);
        assert.ok(near.trace.some(([v,t]) => t === 11.25 && Math.abs(v) > 0));
        assert.ok(other.trace.every(([v]) => v === 0));
        assert.ok(near.trace.at(-1)[0] === 0);
    }
    chain.dispose();
}
checkSpatialInitialization().then(() => {
    console.log('PASS heartbeat recovery, duplicate prevention, cancel, cleanup, inline/nested speech filtering, STT config, spatial routes and pre-playback HRTF initialization');
}).catch(error => { console.error(error); process.exitCode = 1; });
