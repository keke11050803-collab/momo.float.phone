// Foreground calls. Keep a short lead-in locally; silence alone is never sent.
export function monoWav(frames: Float32Array[], rate: number): Blob {
    const bytes = frames.reduce((n, x) => n + 2 * x.length, 0);
    const buffer = new ArrayBuffer(44 + bytes);
    const view = new DataView(buffer);
    const write = (offset: number, text: string) => {
        for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    };
    write(0, 'RIFF'); view.setUint32(4, 36 + bytes, true); write(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    write(36, 'data'); view.setUint32(40, bytes, true);
    let offset = 44;
    for (const frame of frames) for (const sample of frame) {
        view.setInt16(offset, Math.round(Math.min(1, Math.max(-1, sample)) * 32767), true);
        offset += 2;
    }
    return new Blob([buffer], { type: 'audio/wav' });
}

export function createUtterance(rate: number, onStart: () => void) {
    let frames: Float32Array[] = [];
    let duration = 0, voiced = 0, quiet = 0, floor = 0.003;
    let started = false, finished = false;
    return (samples: Float32Array): Blob | null => {
        if (finished || !samples.length) return null;
        const ms = samples.length * 1000 / rate;
        let sum = 0;
        for (const sample of samples) sum += sample * sample;
        const rms = Math.sqrt(sum / samples.length);
        const audible = rms >= Math.max(0.009, floor * (started ? 1.9 : 3));
        frames.push(samples.slice());
        duration += ms;
        if (audible) { voiced += ms; quiet = 0; }
        else {
            quiet += ms;
            if (!started) floor += (rms - floor) * 0.06;
            if (quiet > 95 && !started) voiced = 0;
        }
        if (!started) {
            while (duration > 430 && frames.length > 1) duration -= frames.shift()!.length * 1000 / rate;
            if (voiced < 150) return null;
            started = true;
            onStart();
        }
        if (quiet < 950 && duration < 60000) return null;
        finished = true;
        // Keep the trailing consonants, but avoid uploading a long silent tail.
        while (quiet > 280 && frames.length > 1) quiet -= frames.pop()!.length * 1000 / rate;
        const wav = monoWav(frames, rate);
        frames = [];
        return wav;
    };
}

export async function listenForUtterance(signal: AbortSignal, onReady: () => void, onStart: () => void): Promise<Blob> {
    const canceled = () => new DOMException('收音已取消', 'AbortError');
    if (signal.aborted) throw canceled();
    let stream: MediaStream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({audio: {
            echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1,
        }});
    } catch (error) {
        if (signal.aborted) throw canceled();
        const name = error instanceof Error ? error.name : '';
        if (!['NotReadableError', 'TrackStartError', 'OverconstrainedError'].includes(name)) throw error;
        stream = await navigator.mediaDevices.getUserMedia({audio: {
            echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        }});
    }
    let ctx: AudioContext | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    let processor: ScriptProcessorNode | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort: (() => void) | undefined;
    try {
        if (signal.aborted) throw canceled();
        ctx = new AudioContext();
        const audio = ctx;
        const next = createUtterance(audio.sampleRate, onStart);
        return await new Promise<Blob>((resolve, reject) => {
            abort = () => reject(canceled());
            signal.addEventListener('abort', abort, {once: true});
            for (const track of stream.getTracks()) track.onended = () => reject(new Error('麦克风连接已断开'));
            source = audio.createMediaStreamSource(stream);
            // A silent output keeps the processor alive in Android WebView. Never monitor the mic through speakers.
            processor = audio.createScriptProcessor(2048, 1, 1);
            let ready = false;
            const stalled = () => reject(new Error('收音暂停，请点重试重新开启麦克风'));
            timer = setTimeout(stalled, 4500);
            processor.onaudioprocess = event => {
                event.outputBuffer.getChannelData(0).fill(0);
                if (signal.aborted) return;
                clearTimeout(timer);
                timer = setTimeout(stalled, 4500);
                if (!ready) { ready = true; onReady(); }
                const blob = next(event.inputBuffer.getChannelData(0));
                if (blob) resolve(blob);
            };
            source.connect(processor);
            processor.connect(audio.destination);
            void audio.resume().catch(reject);
        });
    } finally {
        if (abort) signal.removeEventListener('abort', abort);
        clearTimeout(timer);
        for (const track of stream.getTracks()) { track.onended = null; track.stop(); }
        if (processor) { processor.onaudioprocess = null; processor.disconnect(); }
        source?.disconnect();
        void ctx?.close().catch(() => {});
    }
}
