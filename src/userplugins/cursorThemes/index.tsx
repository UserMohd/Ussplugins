import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";

import { AniStep, isAni, loadAni } from "./ani";
import { loadCachedThemes, syncRemoteThemes } from "./remote";
import { CursorTheme, themes as localThemes } from "./themes";

const DEFAULT_MANIFEST_URL = "https://raw.githubusercontent.com/UserMohd/cursor-themes/main/themes.json";
const SYNC_INTERVAL_MS = 30 * 60 * 1000;

const STYLE_ID = "vc-cursor-themes";
const OVERLAY_ID = "vc-cursor-themes-overlay";

const POINTER_SELECTOR = [
    "a", "a *", "button", "button *", "select", "summary",
    '[role="button"]', '[role="button"] *', '[role="link"]', '[role="tab"]', '[role="menuitem"]',
    '[role="switch"]', '[role="checkbox"]', '[role="radio"]',
    '[class*="clickable"]', '[class*="Clickable"]',
].join(", ");

const TEXT_SELECTOR = [
    'input[type="text"]', 'input[type="search"]', 'input[type="password"]', "textarea",
    '[contenteditable="true"]', '[role="textbox"]', '[role="textbox"] *',
].join(", ");

let remoteThemes: CursorTheme[] = [];

function allThemes(): CursorTheme[] {
    const byId = new Map<string, CursorTheme>();
    for (const t of localThemes) byId.set(t.id, t);
    for (const t of remoteThemes) byId.set(t.id, t);
    return [...byId.values()];
}

const themeOptions: { label: string; value: string; default?: boolean }[] = [];

function rebuildOptions() {
    const remoteIds = new Set(remoteThemes.map(t => t.id));
    themeOptions.length = 0;
    allThemes().forEach((t, i) => themeOptions.push({
        label: remoteIds.has(t.id) ? `${t.name} [online]` : t.name,
        value: t.id,
        default: i === 0,
    }));
    themeOptions.push(
        { label: "Custom (use the fields below)", value: "custom" },
        { label: "None (default cursor)", value: "off" },
    );
}
rebuildOptions();

const settings = definePluginSettings({
    enabled: {
        type: OptionType.BOOLEAN,
        description: "Enable the custom cursor (turn off to go back to the default cursor)",
        default: true,
        onChange: () => applyStyle(),
    },
    theme: {
        type: OptionType.SELECT,
        description: "Choose a cursor theme",
        options: themeOptions,
        onChange: () => applyStyle(),
    },
    manifestUrl: {
        type: OptionType.STRING,
        description: "Online themes: link to themes.json in a GitHub repo (raw.githubusercontent.com)",
        default: DEFAULT_MANIFEST_URL,
        onChange: () => reloadRemote(),
    },
    autoUpdate: {
        type: OptionType.BOOLEAN,
        description: "Online themes: check the repo for new themes on startup and every 30 minutes (reopen this page to see new ones in the list)",
        default: true,
        onChange: () => reloadRemote(),
    },
    customNormal: {
        type: OptionType.STRING,
        description: "Custom theme: image URL or data URI for the normal cursor (PNG, or an animated .ani / GIF / APNG data URI)",
        default: "",
        onChange: () => applyStyle(),
    },
    customPointer: {
        type: OptionType.STRING,
        description: "Custom theme: cursor for buttons and links (leave empty to reuse the normal cursor)",
        default: "",
        onChange: () => applyStyle(),
    },
    customAnimated: {
        type: OptionType.BOOLEAN,
        description: "Custom theme: the image is an animated GIF / APNG / WebP (not needed for .ani files, they are detected automatically)",
        default: false,
        onChange: () => applyStyle(),
    },
    customHotspotX: {
        type: OptionType.NUMBER,
        description: "Custom theme: hotspot X (the pixel that actually clicks). Ignored for .ani files, they carry their own hotspot",
        default: 0,
        onChange: () => applyStyle(),
    },
    customHotspotY: {
        type: OptionType.NUMBER,
        description: "Custom theme: hotspot Y (the pixel that actually clicks). Ignored for .ani files, they carry their own hotspot",
        default: 0,
        onChange: () => applyStyle(),
    },
});

function resolveTheme(): CursorTheme | null {
    const { enabled, theme } = settings.store;
    if (!enabled || theme === "off") return null;

    if (theme === "custom") {
        const normal = settings.store.customNormal.trim();
        if (!normal) return null;

        const hotspot: [number, number] = [
            settings.store.customHotspotX || 0,
            settings.store.customHotspotY || 0,
        ];

        return {
            id: "custom",
            name: "Custom",
            normal,
            pointer: settings.store.customPointer.trim() || normal,
            normalHotspot: hotspot,
            pointerHotspot: hotspot,
            animated: settings.store.customAnimated,
        };
    }

    return allThemes().find(t => t.id === theme) ?? null;
}

const needsOverlay = (t: CursorTheme) =>
    !!t.animated || isAni(t.normal) || (!!t.pointer && isAni(t.pointer));

const cursorValue = (url: string, hotspot: [number, number] | undefined, fallback: string) =>
    `url("${url}") ${hotspot?.[0] ?? 0} ${hotspot?.[1] ?? 0}, ${fallback}`;

function buildStaticCss(t: CursorTheme) {
    const normal = cursorValue(t.normal, t.normalHotspot, "auto");
    const pointer = cursorValue(t.pointer ?? t.normal, t.pointerHotspot ?? t.normalHotspot, "pointer");

    return `
html, body, body * { cursor: ${normal} !important; }

${POINTER_SELECTOR} {
    cursor: ${pointer} !important;
}

${TEXT_SELECTOR} {
    cursor: text !important;
}
`;
}

type CursorState = "normal" | "pointer" | "text";

interface Sprite {
    steps: AniStep[];
}

interface LoadedTheme {
    normal: Sprite;
    pointer: Sprite;
    revoke: () => void;
}

async function loadSprite(src: string, hotspot: [number, number] | undefined, revokers: (() => void)[]): Promise<Sprite> {
    if (isAni(src)) {
        const ani = await loadAni(src);
        revokers.push(ani.revoke);
        return { steps: ani.steps };
    }

    return { steps: [{ url: src, ms: 0, hotspot: hotspot ?? [0, 0] }] };
}

async function loadTheme(t: CursorTheme): Promise<LoadedTheme> {
    const revokers: (() => void)[] = [];
    try {
        const normal = await loadSprite(t.normal, t.normalHotspot, revokers);
        const pointer = t.pointer && t.pointer !== t.normal
            ? await loadSprite(t.pointer, t.pointerHotspot ?? t.normalHotspot, revokers)
            : normal;
        return { normal, pointer, revoke: () => revokers.forEach(r => r()) };
    } catch (e) {
        revokers.forEach(r => r());
        throw e;
    }
}

let loaded: LoadedTheme | null = null;
let overlay: HTMLImageElement | null = null;
let frameTimer: number | undefined;
let sprite: Sprite | null = null;
let stepIndex = 0;
let state: CursorState = "normal";
let visible = false;
let currentUrl = "";
let mouseX = 0;
let mouseY = 0;

function place() {
    if (!overlay || !sprite) return;
    const [hx, hy] = sprite.steps[stepIndex].hotspot;
    overlay.style.transform = `translate(${mouseX - hx}px, ${mouseY - hy}px)`;
}

function setVisible(v: boolean) {
    if (!overlay || v === visible) return;
    visible = v;
    overlay.style.display = v ? "block" : "none";
}

function playStep() {
    if (!overlay || !sprite) return;

    const step = sprite.steps[stepIndex];
    if (step.url !== currentUrl) {
        currentUrl = step.url;
        overlay.src = step.url;
    }
    place();

    if (sprite.steps.length > 1) {
        frameTimer = window.setTimeout(() => {
            stepIndex = (stepIndex + 1) % sprite!.steps.length;
            playStep();
        }, step.ms);
    }
}

function setState(next: CursorState) {
    if (!loaded || !overlay) return;
    if (next === state && sprite) return;

    state = next;
    window.clearTimeout(frameTimer);

    if (next === "text") {
        sprite = null;
        setVisible(false);
        return;
    }

    sprite = next === "pointer" ? loaded.pointer : loaded.normal;
    stepIndex = 0;
    playStep();
}

function onMouseMove(e: MouseEvent) {
    mouseX = e.clientX;
    mouseY = e.clientY;

    const target = e.target instanceof Element ? e.target : null;
    const next: CursorState = target?.closest(TEXT_SELECTOR)
        ? "text"
        : target?.closest(POINTER_SELECTOR)
            ? "pointer"
            : "normal";

    setState(next);
    if (next !== "text") {
        setVisible(true);
        place();
    }
}

function onMouseOut(e: MouseEvent) {

    if (!e.relatedTarget) setVisible(false);
}

function startOverlay(l: LoadedTheme) {
    loaded = l;
    state = "normal";
    sprite = null;
    visible = false;
    currentUrl = "";

    overlay = document.createElement("img");
    overlay.id = OVERLAY_ID;
    overlay.draggable = false;
    overlay.alt = "";
    overlay.style.cssText = [
        "position:fixed", "left:0", "top:0", "display:none",
        "pointer-events:none", "user-select:none", "z-index:2147483647",
        "will-change:transform", "max-width:none",
    ].join(";");
    document.body.appendChild(overlay);

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
html, body, body * { cursor: none !important; }

${TEXT_SELECTOR} {
    cursor: text !important;
}
`;
    document.head.appendChild(style);

    document.addEventListener("mousemove", onMouseMove, { capture: true, passive: true });
    document.addEventListener("mouseout", onMouseOut, { capture: true, passive: true });
}

function stopOverlay() {
    document.removeEventListener("mousemove", onMouseMove, true);
    document.removeEventListener("mouseout", onMouseOut, true);
    window.clearTimeout(frameTimer);
    overlay?.remove();
    overlay = null;
    sprite = null;
    loaded?.revoke();
    loaded = null;
}

let applyToken = 0;

function removeAll() {
    stopOverlay();
    document.getElementById(STYLE_ID)?.remove();
}

async function applyStyle() {
    const token = ++applyToken;
    removeAll();

    const theme = resolveTheme();
    if (!theme) return;

    if (!needsOverlay(theme)) {
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = buildStaticCss(theme);
        document.head.appendChild(style);
        return;
    }

    try {
        const l = await loadTheme(theme);

        if (token !== applyToken) {
            l.revoke();
            return;
        }
        startOverlay(l);
    } catch (e) {
        console.error("[CursorThemes] could not load the animated cursor:", e);
    }
}

let syncTimer: number | undefined;

const manifestUrl = () => settings.store.manifestUrl.trim();
const manifestIsConfigured = () => !!manifestUrl() && !manifestUrl().includes("YOUR_GITHUB_USER");

async function syncOnline() {
    if (!settings.store.autoUpdate || !manifestIsConfigured()) return;

    const url = manifestUrl();
    const result = await syncRemoteThemes(url);
    if (result.error) console.warn("[CursorThemes]", result.error);

    if (url !== manifestUrl()) return;
    if (result.changed) {
        remoteThemes = result.themes;
        rebuildOptions();
        applyStyle();
    }
}

async function reloadRemote() {
    window.clearInterval(syncTimer);
    remoteThemes = manifestIsConfigured() ? await loadCachedThemes(manifestUrl()) : [];
    rebuildOptions();
    applyStyle();

    if (settings.store.autoUpdate && manifestIsConfigured()) {
        void syncOnline();
        syncTimer = window.setInterval(syncOnline, SYNC_INTERVAL_MS);
    }
}

export default definePlugin({
    name: "CursorThemes",
    description: "Change the mouse cursor in Discord (static or animated .ani), pick a theme from a list that can update itself from a GitHub repo, or turn it off with one click",
    authors: [{ name: "u_ss", id: 861652966829719553n }],
    settings,

    start() {
        applyStyle();
        void reloadRemote();
    },

    stop() {
        window.clearInterval(syncTimer);
        applyToken++;
        removeAll();
    },
});
