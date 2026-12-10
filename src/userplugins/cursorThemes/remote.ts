import * as DataStore from "@api/DataStore";
import type { PluginNative } from "@utils/types";

import type { CursorTheme } from "./themes";

const Native = (globalThis as any).VencordNative?.pluginHelpers?.CursorThemes as
    PluginNative<typeof import("./native")> | undefined;

const MANIFEST_KEY = "CursorThemes:manifest";
const FILES_KEY = "CursorThemes:files";

const MAX_THEMES = 50;
const ID_RE = /^[a-z0-9_-]{1,40}$/i;
const RESERVED_IDS = new Set(["custom", "off"]);

interface CachedManifest {
    url: string;
    themes: CursorTheme[];
}

type CachedFiles = Record<string, { etag: string | null; uri: string }>;

export interface SyncResult {
    themes: CursorTheme[];
    changed: boolean;
    error?: string;
}

const isHotspot = (v: unknown): v is [number, number] =>
    Array.isArray(v) && v.length === 2 && v.every(n => Number.isInteger(n) && n >= 0 && n <= 128);

export async function loadCachedThemes(manifestUrl: string): Promise<CursorTheme[]> {
    const cached = await DataStore.get<CachedManifest>(MANIFEST_KEY);
    return cached && cached.url === manifestUrl ? cached.themes : [];
}

export async function syncRemoteThemes(manifestUrl: string): Promise<SyncResult> {
    const previous = await loadCachedThemes(manifestUrl);

    if (!Native) {
        return {
            themes: previous,
            changed: false,
            error: "Online themes need the Vencord desktop build or Vesktop (native support is missing)",
        };
    }

    const manifestRes = await Native.fetchText(manifestUrl);
    if (!manifestRes.ok) {
        return { themes: previous, changed: false, error: `Could not load themes.json: ${manifestRes.error}` };
    }

    let entries: unknown;
    try {
        entries = JSON.parse(manifestRes.text)?.themes;
    } catch {
        return { themes: previous, changed: false, error: "themes.json is not valid JSON" };
    }
    if (!Array.isArray(entries)) {
        return { themes: previous, changed: false, error: 'themes.json needs a "themes" array' };
    }

    const oldFiles = (await DataStore.get<CachedFiles>(FILES_KEY)) ?? {};
    const newFiles: CachedFiles = {};
    const problems: string[] = [];

    const toUri = async (path: string): Promise<string> => {
        const abs = new URL(path, manifestUrl).href;

        if (newFiles[abs]) return newFiles[abs].uri;

        const cached = oldFiles[abs];
        const res = await Native.fetchFile(abs, cached?.etag ?? null);
        if (!res.ok) throw new Error(`${path}: ${res.error}`);

        if (res.notModified) {
            if (!cached) throw new Error(`${path}: unexpected 304`);
            newFiles[abs] = cached;
            return cached.uri;
        }

        const uri = `data:${res.mime};base64,${res.base64}`;
        newFiles[abs] = { etag: res.etag, uri };
        return uri;
    };

    const resolveOne = async (raw: any): Promise<CursorTheme | null> => {
        const id = String(raw?.id ?? "");
        try {
            if (!ID_RE.test(id) || RESERVED_IDS.has(id.toLowerCase())) throw new Error(`bad id "${id}"`);
            if (typeof raw.name !== "string" || !raw.name.trim()) throw new Error("missing name");
            if (typeof raw.normal !== "string") throw new Error("missing normal");

            const theme: CursorTheme = {
                id,
                name: raw.name.trim().slice(0, 60),
                normal: await toUri(raw.normal),
            };
            if (typeof raw.pointer === "string") theme.pointer = await toUri(raw.pointer);
            if (isHotspot(raw.normalHotspot)) theme.normalHotspot = raw.normalHotspot;
            if (isHotspot(raw.pointerHotspot)) theme.pointerHotspot = raw.pointerHotspot;
            if (raw.animated === true) theme.animated = true;
            return theme;
        } catch (e) {
            problems.push(`${id || "?"}: ${e instanceof Error ? e.message : e}`);

            return previous.find(t => t.id === id) ?? null;
        }
    };

    const resolved = (await Promise.all(entries.slice(0, MAX_THEMES).map(resolveOne)))
        .filter((t): t is CursorTheme => t !== null);

    const changed = JSON.stringify(resolved) !== JSON.stringify(previous);

    await DataStore.set(MANIFEST_KEY, { url: manifestUrl, themes: resolved } satisfies CachedManifest);
    await DataStore.set(FILES_KEY, newFiles);

    return {
        themes: resolved,
        changed,
        error: problems.length ? `Some themes were skipped: ${problems.join("; ")}` : undefined,
    };
}
