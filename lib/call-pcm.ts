import { monoWav } from './call-listener';

/** MiniMax sends status=1 chunks, followed by status=2 (normally the full audio again). */
export async function readCallPcm(response: Response, signal: AbortSignal, rate: number, play: (frame: Float32Array) => void) {
    if (!response.ok || !response.body) throw new Error(`语音请求失败 (${response.status})`);
    const frames: Float32Array[] = [];
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const stop = () => { void reader.cancel().catch(() => {}); };
    const check = () => { if (signal.aborted) throw new DOMException('通话已取消', 'AbortError'); };
    signal.addEventListener('abort', stop, {once: true});
    let text = '', tail = '', done = false, size = 0;
    function event(raw: string) {
        if (done) return;
        check();
        const line = raw.trim().replace(/^data:\s*/, '');
        if (!line || /^(?:event:|:|id:|retry:)/.test(line)) return;
        if (line === '[DONE]') { done = true; return; }
        const packet = JSON.parse(line);
        if (packet.base_resp?.status_code) throw new Error(packet.base_resp.status_msg || '语音合成失败');
        const data = packet.data;
        if (!data) return;
        done = data.status === 2 || data.status == null;
        if (!data.audio || (done && (frames.length || tail))) return;
        if (typeof data.audio !== 'string' || !/^[0-9a-f]+$/i.test(data.audio)) throw new Error('语音返回格式错误');
        const hex = tail + data.audio;
        const count = Math.floor(hex.length / 4);
        tail = hex.slice(count * 4);
        if (!count) return;
        size += count;
        if (size > rate * 180) throw new Error('单段语音超过三分钟');
        const frame = new Float32Array(count);
        for (let i = 0; i < count; i++) {
            const j = i * 4;
            const word = parseInt(hex.slice(j, j + 2), 16) | (parseInt(hex.slice(j + 2, j + 4), 16) << 8);
            frame[i] = ((word << 16) >> 16) / 32768;
        }
        frames.push(frame);
        play(frame);
    }
    try {
        check();
        const json = response.headers.get('content-type')?.includes('application/json');
        while (!done) {
            const part = await reader.read();
            check();
            if (part.done) break;
            text += decoder.decode(part.value, {stream: true});
            if (text.length > 64 * 1024 * 1024) throw new Error('语音响应超过大小限制');
            if (json && !text.trimStart().startsWith('data:')) continue;
            const lines = text.split('\n');
            text = lines.pop()!;
            for (const line of lines) event(line);
        }
        event(text + decoder.decode());
        check();
        if (!done || tail || !frames.length) throw new Error('语音流不完整');
        return monoWav(frames, rate);
    } finally {
        signal.removeEventListener('abort', stop);
        stop();
    }
}

export function createCallPcmOutput(ctx: AudioContext, rate: number, gain: GainNode, signal: AbortSignal) {
    let next = 0;
    const active = new Set<AudioBufferSourceNode>();
    let drained: (() => void) | undefined;
    const stop = () => {
        for (const source of active) {
            source.onended = null;
            try { source.stop(); } catch {}
            source.disconnect();
        }
        active.clear();
        drained?.();
        signal.removeEventListener('abort', stop);
    };
    signal.addEventListener('abort', stop, {once:true});
    return {
        push(frame: Float32Array) {
            if (signal.aborted) return;
            const buffer = ctx.createBuffer(1, frame.length, rate);
            buffer.getChannelData(0).set(frame);
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.connect(gain);
            source.onended = () => {
                source.disconnect();
                active.delete(source);
                if (!active.size) drained?.();
            };
            active.add(source);
            next = Math.max(next, ctx.currentTime + (active.size === 1 ? 0.075 : 0.005));
            source.start(next);
            next += buffer.duration;
        },
        async wait() {
            if (active.size) await new Promise<void>(resolve => { drained = resolve; });
            if (signal.aborted) throw new DOMException('播放已取消','AbortError');
        },
        stop,
    };
}
