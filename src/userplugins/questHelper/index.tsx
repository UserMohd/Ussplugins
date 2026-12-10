

import definePlugin from "@utils/types";
import { findByProps, findStore, findStoreLazy } from "@webpack";
import { ChannelStore, FluxDispatcher, GuildChannelStore, RestAPI } from "@webpack/common";

const RunningGameStore = findStoreLazy("RunningGameStore");
const ApplicationStreamingStore = findStoreLazy("ApplicationStreamingStore");

function getQuestStore(): any {
    for (const n of ["QuestStore", "QuestsStore"]) {
        try {
            const s = findStore(n);
            if (s) return s;
        } catch { }
    }
    return null;
}

function getQuestActions(): any {
    try {
        return findByProps("fetchCurrentQuests");
    } catch {
        return null;
    }
}

const TASKS = [
    "WATCH_VIDEO",
    "WATCH_VIDEO_ON_MOBILE",
    "PLAY_ON_DESKTOP",
    "STREAM_ON_DESKTOP",
    "PLAY_ACTIVITY",
] as const;

const isDesktop = () =>
    typeof (window as any).DiscordNative !== "undefined" ||
    typeof (window as any).VesktopNative !== "undefined";
const CHECK_INTERVAL = 5 * 60 * 1000; 

let timer: any = null;
let running = false;
let needsRetry = false;


const onQuestsLoaded = () => {
    if (!needsRetry) return;
    needsRetry = false;
    setTimeout(runOnce, 2000);
};
const inProgress = new Set<string>();
const cleanups: Array<() => void> = [];

const log = (...a: any[]) => console.log("%c[QuestCompleter]", "color:#5865f2", ...a);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

class RateLimited extends Error {
    constructor(public ms: number) {
        super("rate limited");
    }
}

const cooldown = new Map<string, number>();
const skippedLogged = new Set<string>();


async function api(method: "get" | "post", opts: any, tries = 6): Promise<any> {
    for (let i = 0; i < tries; i++) {
        try {
            return await (RestAPI as any)[method](opts);
        } catch (e: any) {
            if (e?.status === 429) {
                const sec = e.body?.retry_after ?? e.retryAfter ?? 5;
                const wait = Math.ceil(sec * 1000) + 300;
                if (wait > 120_000) throw new RateLimited(wait);
                log(`Rate limit، انتظر ${Math.ceil(wait / 1000)} ثانية...`);
                await sleep(wait);
                continue;
            }
            throw e;
        }
    }
    throw new Error("كثرت المحاولات بسبب الـ rate limit");
}

function getTask(quest: any) {
    const cfg = quest.config.taskConfig ?? quest.config.taskConfigV2;
    const name = TASKS.find(t => cfg?.tasks?.[t] != null);
    if (!name) return null;
    return {
        name,
        needed: cfg.tasks[name].target as number,
        done: (quest.userStatus?.progress?.[name]?.value ?? 0) as number,
    };
}

function isPending(quest: any) {
    if (!quest?.config) return false;
    if (quest.userStatus?.completedAt) return false;
    if ((cooldown.get(quest.id) ?? 0) > Date.now()) return false;
    if (new Date(quest.config.expiresAt).getTime() <= Date.now()) return false;
    return true;
}

async function enroll(quest: any) {
    if (quest.userStatus?.enrolledAt) return quest.userStatus.enrolledAt;
    const res = await api("post", {
        url: `/quests/${quest.id}/enroll`,
        body: { location: 11, is_targeted: false, metadata_raw: null },
    });
    return res.body?.enrolled_at ?? new Date().toISOString();
}


function getApp(quest: any, taskName: string) {
    const cfg = quest.config ?? {};
    const t = (cfg.taskConfig ?? cfg.taskConfigV2)?.tasks?.[taskName] ?? {};
    const app = cfg.application ?? t.application ?? t.applications?.[0] ?? cfg.applications?.[0];
    const id = app?.id ?? t.application_id ?? t.applicationId ?? cfg.applicationId ?? cfg.application_id;
    const name = app?.name ?? cfg.messages?.gameTitle ?? cfg.messages?.questName;
    if (!id) {
        console.warn("[QuestCompleter] ما لقيت معرف اللعبة. ارسل لي هذا الناتج:", {
            configKeys: Object.keys(cfg),
            task: t,
            application: cfg.application,
            messages: cfg.messages,
        });
        throw new Error("application id غير موجود في بنية الكويست");
    }
    return { id: String(id), name: String(name ?? "Game") };
}

/* ---------- مشاهدة فيديو ---------- */
async function doWatchVideo(quest: any, task: NonNullable<ReturnType<typeof getTask>>, enrolledAt: string) {
    const speed = 7, maxFuture = 10;
    const start = new Date(enrolledAt).getTime();
    let done = task.done;
    while (done < task.needed) {
        const allowed = Math.floor((Date.now() - start) / 1000) + maxFuture;
        if (allowed - done >= speed) {
            const ts = Math.min(task.needed, done + speed + Math.random());
            const res = await api("post", {
                url: `/quests/${quest.id}/video-progress`,
                body: { timestamp: ts },
            });
            done = Math.min(task.needed, done + speed);
            if (res.body?.completed_at != null) break;
        }
        await sleep(1000);
    }
    await api("post", {
        url: `/quests/${quest.id}/video-progress`,
        body: { timestamp: task.needed },
    }).catch(() => { });
}


async function doPlayOnDesktop(quest: any, task: NonNullable<ReturnType<typeof getTask>>) {
    if (!isDesktop()) {
        log(`"${quest.config.messages.questName}" يحتاج تطبيق الديسكتوب (مو المتصفح)، تخطيته.`);
        return;
    }

    const { id: appId, name: appName } = getApp(quest, "PLAY_ON_DESKTOP");

    const res = await api("get", { url: `/applications/public?application_ids=${appId}` });
    const appData = res.body[0];
    const exeName = (appData.executables?.find((x: any) => x.os === "win32")?.name ?? `${appName}.exe`).replace(">", "");

    const fakeGame = {
        cmdLine: `C:\\Program Files\\${appData.name}\\${exeName}`,
        exeName,
        exePath: `c:/program files/${appData.name.toLowerCase()}/${exeName}`,
        hidden: false,
        isLauncher: false,
        id: appId,
        name: appData.name,
        pid: Math.floor(Math.random() * 30000) + 1000,
        pidPath: [Math.floor(Math.random() * 30000) + 1000],
        processName: appData.name,
        start: Date.now(),
    };

    const realGames = RunningGameStore.getRunningGames();
    const realGetRunningGames = RunningGameStore.getRunningGames;
    const realGetGameForPID = RunningGameStore.getGameForPID;

    RunningGameStore.getRunningGames = () => [fakeGame];
    RunningGameStore.getGameForPID = (pid: number) => (pid === fakeGame.pid ? fakeGame : realGetGameForPID.call(RunningGameStore, pid));
    FluxDispatcher.dispatch({ type: "RUNNING_GAMES_CHANGE", removed: realGames, added: [fakeGame], games: [fakeGame] });

    const restore = () => {
        RunningGameStore.getRunningGames = realGetRunningGames;
        RunningGameStore.getGameForPID = realGetGameForPID;
        FluxDispatcher.dispatch({ type: "RUNNING_GAMES_CHANGE", removed: [fakeGame], added: [], games: [] });
    };
    cleanups.push(restore);

    log(`يلعب الحين: ${appData.name} (الباقي تقريباً ${Math.ceil((task.needed - task.done) / 60)} دقيقة)`);

    await new Promise<void>(resolve => {
        const handler = (data: any) => {
            if (data.userStatus?.questId !== quest.id && data.questId !== quest.id) return;
            const progress = Math.floor(data.userStatus?.progress?.PLAY_ON_DESKTOP?.value ?? 0);
            log(`${appData.name}: ${progress}/${task.needed}`);
            if (progress >= task.needed) {
                FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", handler);
                resolve();
            }
        };
        FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", handler);
        cleanups.push(() => FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", handler));
    });

    restore();
}


async function doStream(quest: any, task: NonNullable<ReturnType<typeof getTask>>) {
    if (!isDesktop()) {
        log(`"${quest.config.messages.questName}" يحتاج تطبيق الديسكتوب، تخطيته.`);
        return;
    }
    const { id: appId } = getApp(quest, "STREAM_ON_DESKTOP");
    const pid = Math.floor(Math.random() * 30000) + 1000;
    const real = ApplicationStreamingStore.getStreamerActiveStreamMetadata;
    ApplicationStreamingStore.getStreamerActiveStreamMetadata = () => ({
        id: appId,
        pid,
        sourceName: null,
    });
    cleanups.push(() => (ApplicationStreamingStore.getStreamerActiveStreamMetadata = real));

    log(`ستريم كويست: لازم تكون ببث حقيقي في روم صوتي ومعك شخص ثاني على الأقل. الباقي ~${Math.ceil((task.needed - task.done) / 60)} دقيقة`);

    await new Promise<void>(resolve => {
        const handler = (data: any) => {
            if (data.userStatus?.questId !== quest.id && data.questId !== quest.id) return;
            const progress = Math.floor(data.userStatus?.progress?.STREAM_ON_DESKTOP?.value ?? 0);
            log(`ستريم ${quest.config.messages.questName}: ${progress}/${task.needed}`);
            if (progress >= task.needed) {
                FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", handler);
                resolve();
            }
        };
        FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", handler);
        cleanups.push(() => FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", handler));
    });

    ApplicationStreamingStore.getStreamerActiveStreamMetadata = real;
}


async function doPlayActivity(quest: any, task: NonNullable<ReturnType<typeof getTask>>) {
    const channelId =
        ChannelStore.getSortedPrivateChannels?.()[0]?.id ??
        Object.values<any>(GuildChannelStore.getAllGuilds?.() ?? {}).find((g: any) => g?.VOCAL?.length > 0)?.VOCAL[0].channel.id;
    if (!channelId) {
        log("ما لقيت روم أستخدمه للأكتيفيتي.");
        return;
    }
    const streamKey = `call:${channelId}:1`;
    while (true) {
        const res = await api("post", {
            url: `/quests/${quest.id}/heartbeat`,
            body: { stream_key: streamKey, terminal: false },
        });
        const progress = res.body?.progress?.PLAY_ACTIVITY?.value ?? 0;
        log(`أكتيفيتي ${quest.config.messages.questName}: ${progress}/${task.needed}`);
        if (progress >= task.needed) {
            await api("post", {
                url: `/quests/${quest.id}/heartbeat`,
                body: { stream_key: streamKey, terminal: true },
            }).catch(() => { });
            break;
        }
        await sleep(20_000);
    }
}

async function processQuest(quest: any) {
    if (inProgress.has(quest.id)) return;
    const task = getTask(quest);
    if (!task) {
        if (!skippedLogged.has(quest.id)) {
            skippedLogged.add(quest.id);
            const tasks = (quest.config?.taskConfig ?? quest.config?.taskConfigV2)?.tasks ?? {};
            log(`تخطيت "${quest.config?.messages?.questName}": نوع مهمة غير مدعوم`, Object.keys(tasks));
        }
        return;
    }


    if (!isDesktop() && (task.name === "PLAY_ON_DESKTOP" || task.name === "STREAM_ON_DESKTOP")) {
        if (!skippedLogged.has(quest.id)) {
            skippedLogged.add(quest.id);
            log(`تخطيت "${quest.config.messages.questName}" [${task.name}]: يحتاج تطبيق الديسكتوب/Vesktop (أنت على المتصفح).`);
        }
        return;
    }

    inProgress.add(quest.id);
    const name = quest.config.messages.questName;
    try {
        const enrolledAt = await enroll(quest);
        log(`بدأت: ${name} [${task.name}]`);

        switch (task.name) {
            case "WATCH_VIDEO":
            case "WATCH_VIDEO_ON_MOBILE":
                await doWatchVideo(quest, task, enrolledAt);
                break;
            case "PLAY_ON_DESKTOP":
                await doPlayOnDesktop(quest, task);
                break;
            case "STREAM_ON_DESKTOP":
                await doStream(quest, task);
                break;
            case "PLAY_ACTIVITY":
                await doPlayActivity(quest, task);
                break;
        }
        log(`خلص: ${name} ✅ — روح لصفحة Quests واضغط Claim عشان تستلم الجائزة (أوربس/ديكوريشن).`);
    } catch (e) {
        if (e instanceof RateLimited) {
            cooldown.set(quest.id, Date.now() + e.ms);
            log(`${name}: انحظر مؤقتاً من ديسكورد (~${Math.ceil(e.ms / 60000)} دقيقة)، بتخطاه وأرجعله بعدين.`);
        } else {
            console.error("[QuestCompleter] خطأ في", name, e);
        }
    } finally {
        inProgress.delete(quest.id);
    }
}

async function runOnce() {
    if (running) return;
    running = true;
    try {
        log("بدأت الفحص...");
        try {
            await getQuestActions()?.fetchCurrentQuests?.();
        } catch (e) {
            console.warn("[QuestCompleter] فشل fetchCurrentQuests، بكمل بالكوستات المحمّلة:", e);
        }
        const QuestsStore = getQuestStore();
        if (!QuestsStore) {
            console.error("[QuestCompleter] ما لقيت QuestStore. ديسكورد غيّر الاسم؟ جرب تفتح تبويب Quests أول.");
            return;
        }
        let all: any[] = [];
        try {
            all = [...QuestsStore.quests.values()];
        } catch (e) {
            console.error("[QuestCompleter] QuestStore.quests مو متوفر:", e);
            return;
        }
        if (all.length === 0) {

            try {
                const res = await api("get", { url: "/quests/@me" });
                const fetched = res.body?.quests;
                if (fetched?.length) {
                    FluxDispatcher.dispatch({
                        type: "QUESTS_FETCH_CURRENT_QUESTS_SUCCESS",
                        quests: fetched,
                        excludedQuests: res.body?.excluded_quests ?? [],
                    } as any);
                    await sleep(1500);
                    all = [...QuestsStore.quests.values()];
                }
            } catch (e) {
                console.warn("[QuestCompleter] فشل جلب الكوستات من الـ API:", e);
            }
            if (all.length === 0) {
                needsRetry = true;
                log("الستور لسا فاضي. افتح تبويب Quests في ديسكورد وبكمل لحاله أول ما تتحمل.");
            }
        }
        log(`إجمالي الكوستات في الستور: ${all.length}`);
        const quests: any[] = all.filter(isPending);
        log(`لقيت ${quests.length} كويست غير مكتمل.`);

        const rank = (q: any) => {
            const n = getTask(q)?.name;
            if (n === "WATCH_VIDEO" || n === "WATCH_VIDEO_ON_MOBILE") return 0;
            if (n === "PLAY_ACTIVITY") return 1;
            return 2;
        };
        quests.sort((a, b) => rank(a) - rank(b));
        for (const q of quests) {
            await processQuest(q);
            await sleep(2000);
        }
    } catch (e) {
        console.error("[QuestCompleter] خطأ عام في runOnce:", e);
    } finally {
        running = false;
    }
}

export default definePlugin({
    name: "QuestCompleter",
    description: "Automatically sets Discord status (playing, watching, streaming, activity) without having the game installed.",
    authors: [{ name: "u_ss", id: 861652966829719553n }],
    
    start() {
        log("البلوجن اشتغل، أول فحص بعد 5 ثواني. (isDesktop =", isDesktop(), ")");
        FluxDispatcher.subscribe("QUESTS_FETCH_CURRENT_QUESTS_SUCCESS", onQuestsLoaded);
        setTimeout(runOnce, 5000);
        timer = setInterval(runOnce, CHECK_INTERVAL);
    },

    stop() {
        clearInterval(timer);
        FluxDispatcher.unsubscribe("QUESTS_FETCH_CURRENT_QUESTS_SUCCESS", onQuestsLoaded);
        cleanups.splice(0).forEach(fn => { try { fn(); } catch { } });
        inProgress.clear();
        running = false;
    },

});

