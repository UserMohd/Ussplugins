import { IpcMainInvokeEvent } from "electron";

const ALLOWED_HOSTS = new Set([
    "raw.githubusercontent.com",
    "gist.githubusercontent.com",
    "cdn.jsdelivr.net",
]);

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

const MIME_BY_EXT: Record<string, string> = {
    png: "image/png",
    apng: "image/apng",
    gif: "image/gif",
    webp: "image/webp",
    cur: "image/x-icon",
    ico: "image/x-icon",
    ani: "application/x-navi-animation",
};

function assertAllowed(raw: string): URL {
    const url = new URL(raw);
    if (url.protocol !== "https:") throw new Error("Only https links are allowed");
    if (!ALLOWED_HOSTS.has(url.hostname)) throw new Error(`Host not allowed: ${url.hostname}`);
    return url;
}

async function get(raw: string, headers: Record<string, string>) {
    const url = assertAllowed(raw);
    const res = await fetch(url, {
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.url) assertAllowed(res.url);
    return res;
}

async function readLimited(res: Response): Promise<Uint8Array> {
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) throw new Error("File is too large (max 3 MB)");

    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error("File is too large (max 3 MB)");
    return buf;
}

export type TextResult = { ok: true; text: string } | { ok: false; error: string };

export type FileResult =
    | { ok: true; notModified: true }
    | { ok: true; notModified?: false; base64: string; etag: string | null; mime: string }
    | { ok: false; error: string };

export async function fetchText(_: IpcMainInvokeEvent, url: string): Promise<TextResult> {
    try {
        const res = await get(url, { "Cache-Control": "no-cache" });
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
        const buf = await readLimited(res);
        return { ok: true, text: new TextDecoder().decode(buf) };
    } catch (e) {
        return { ok: false, error: String(e instanceof Error ? e.message : e) };
    }
}

export async function fetchFile(_: IpcMainInvokeEvent, url: string, etag?: string | null): Promise<FileResult> {
    try {
        const ext = assertAllowed(url).pathname.split(".").pop()?.toLowerCase() ?? "";
        const mime = MIME_BY_EXT[ext];
        if (!mime) return { ok: false, error: `Unsupported file type: .${ext}` };

        const res = await get(url, etag ? { "If-None-Match": etag } : {});
        if (res.status === 304) return { ok: true, notModified: true };
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };

        const buf = await readLimited(res);
        return {
            ok: true,
            base64: Buffer.from(buf).toString("base64"),
            etag: res.headers.get("etag"),
            mime,
        };
    } catch (e) {
        return { ok: false, error: String(e instanceof Error ? e.message : e) };
    }
}
