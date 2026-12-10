export interface AniStep {
    url: string;
    ms: number;
    hotspot: [number, number];
}

export interface ParsedAni {
    steps: AniStep[];
    revoke: () => void;
}

const JIFFY_MS = 1000 / 60;

export function isAni(src: string): boolean {
    return /^data:application\/(x-navi-animation|x-ani|octet-stream)[;,]/i.test(src) || /\.ani(\?.*)?$/i.test(src);
}

async function getBytes(src: string): Promise<Uint8Array> {
    if (src.startsWith("data:")) {
        const comma = src.indexOf(",");
        const meta = src.slice(0, comma);
        const body = src.slice(comma + 1);
        if (/;base64/i.test(meta)) {
            const bin = atob(body);
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
        }
        return new TextEncoder().encode(decodeURIComponent(body));
    }

    const res = await fetch(src);
    if (!res.ok) throw new Error(`Failed to load .ani (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
}

const tag = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

export async function loadAni(src: string): Promise<ParsedAni> {
    const bytes = await getBytes(src);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    if (bytes.length < 12 || tag(bytes, 0) !== "RIFF" || tag(bytes, 8) !== "ACON") {
        throw new Error("Not a valid .ani file");
    }

    let nFrames = 0;
    let nSteps = 0;
    let defaultRate = 10;
    let flags = 1;
    let rates: number[] = [];
    let seq: number[] = [];
    const icons: Uint8Array[] = [];

    const readChunks = (start: number, end: number, inFram: boolean) => {
        let o = start;
        while (o + 8 <= end) {
            const id = tag(bytes, o);
            const size = view.getUint32(o + 4, true);
            const data = o + 8;
            const dataEnd = Math.min(data + size, end);

            if (id === "anih") {
                nFrames = view.getUint32(data + 4, true);
                nSteps = view.getUint32(data + 8, true);
                defaultRate = view.getUint32(data + 28, true);
                flags = view.getUint32(data + 32, true);
            } else if (id === "rate") {
                rates = [];
                for (let i = data; i + 4 <= dataEnd; i += 4) rates.push(view.getUint32(i, true));
            } else if (id === "seq ") {
                seq = [];
                for (let i = data; i + 4 <= dataEnd; i += 4) seq.push(view.getUint32(i, true));
            } else if (id === "LIST") {
                const listType = tag(bytes, data);
                if (listType === "fram") readChunks(data + 4, dataEnd, true);
            } else if (id === "icon" && inFram) {
                icons.push(bytes.subarray(data, dataEnd));
            }

            o = data + size + (size & 1);
        }
    };

    readChunks(12, bytes.length, false);

    if (!(flags & 1)) throw new Error("Raw-bitmap .ani frames are not supported (icon frames only)");
    if (!icons.length) throw new Error(".ani has no frames");

    const urls: string[] = [];
    const hotspots: [number, number][] = [];

    for (const icon of icons) {
        const dv = new DataView(icon.buffer, icon.byteOffset, icon.byteLength);

        const hs: [number, number] = icon.length >= 16 && dv.getUint16(2, true) === 2
            ? [dv.getUint16(10, true), dv.getUint16(12, true)]
            : [0, 0];
        hotspots.push(hs);
        urls.push(URL.createObjectURL(new Blob([icon.slice()], { type: "image/x-icon" })));
    }

    const stepCount = seq.length || nSteps || nFrames || icons.length;
    const steps: AniStep[] = [];

    for (let i = 0; i < stepCount; i++) {
        const frame = seq.length ? seq[i] : i;
        if (frame >= urls.length) continue;
        const jiffies = rates[i] ?? defaultRate;
        steps.push({
            url: urls[frame],
            ms: Math.max(16, Math.round(jiffies * JIFFY_MS)),
            hotspot: hotspots[frame],
        });
    }

    return { steps, revoke: () => urls.forEach(u => URL.revokeObjectURL(u)) };
}
