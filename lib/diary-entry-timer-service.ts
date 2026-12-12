import { cancelStalePersonalNoteReaction, runPersonalNoteTimerCheck } from "./personal-note-timer";
import { PERSONAL_NOTE_TIMER_EVENT } from "./personal-note-timer-settings";
import { bgSetInterval } from "./bg-timer";
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import { generateDiaryEntryForCharacter } from "./diary-entry-engine";
import {
  createDiaryEntry,
  loadDiaryEntries,
  loadDiaryEntryTimerSettings,
  saveDiaryEntryTimerSettings,
} from "./diary-entry-storage";
import type { DiaryEntryTimerSettings } from "./diary-entry-types";
import { formatDiaryFailureReason } from "./diary-entry-utils";

const CHECK_INTERVAL_MS = 60_000;
/** 一轮最多写几篇，避免刚打开开关时全角色同时发请求。 */
const MAX_TARGETS_PER_TICK = 3;
/** 写失败的角色等多久再重试，不拖到下一个完整间隔。 */
const RETRY_BACKOFF_MS = 10 * 60 * 1000;

/** 失败冷却（内存态，重启后清空）。 */
const retryAfterById = new Map<string, number>();

export const DIARY_ENTRIES_UPDATED_EVENT = "diary-entries-updated";
export const DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT = "diary-entry-timer-settings-updated";

let stopInterval: (() => void) | null = null;
let running = false;

function dispatchGlobalNotice(message: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("global-notice", { detail: message }));
}

function dispatchEntriesUpdated(createdCount: number, failedCount: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(DIARY_ENTRIES_UPDATED_EVENT, {
    detail: { source: "timer", createdCount, failedCount },
  }));
}

function resolveTimerTargets(settings: DiaryEntryTimerSettings, characters: Character[]): Character[] {
  const scheduledIds = settings.characterIds.length > 0
    ? settings.characterIds
    : characters.map(character => character.id);
  const uniqueIds = Array.from(new Set(scheduledIds.filter(Boolean)));
  return uniqueIds
    .map(characterId => characters.find(character => character.id === characterId))
    .filter(Boolean) as Character[];
}

function getDueTargets(settings: DiaryEntryTimerSettings): { targets: Character[]; pending: number } {
  if (!settings.enabled) return { targets: [], pending: 0 };
  const characters = loadCharacters();
  const targets = resolveTimerTargets(settings, characters);
  if (targets.length === 0) return { targets: [], pending: 0 };

  const now = Date.now();
  const intervalMs = Math.max(1, settings.intervalHours) * 60 * 60 * 1000;
  const due = targets.filter(character => {
    const retryAt = retryAfterById.get(character.id);
    if (retryAt && now < retryAt) return false;
    const last = settings.lastRunAtByCharacter[character.id];
    const lastTime = last ? new Date(last).getTime() : 0;
    return !lastTime || now - lastTime >= intervalMs;
  });

  return {
    targets: due.slice(0, MAX_TARGETS_PER_TICK),
    pending: Math.max(0, due.length - MAX_TARGETS_PER_TICK),
  };
}

function stampCharacters(characterIds: string[], stamp: string): void {
  if (characterIds.length === 0) return;
  const latest = loadDiaryEntryTimerSettings();
  saveDiaryEntryTimerSettings({
    ...latest,
    lastRunAtByCharacter: {
      ...latest.lastRunAtByCharacter,
      ...Object.fromEntries(characterIds.map(characterId => [characterId, stamp])),
    },
  });
}

export async function runDiaryEntryTimerCheck(): Promise<void> {
  if (typeof window === "undefined" || running) return;

  const settings = loadDiaryEntryTimerSettings();
  const { targets: dueTargets, pending } = getDueTargets(settings);
  if (dueTargets.length === 0) return;

  running = true;
  const stamp = new Date().toISOString();
  const succeededIds: string[] = [];
  let createdCount = 0;
  const createdNames: string[] = [];
  const failedNames: string[] = [];
  const failedReasons: string[] = [];

  try {
    for (const character of dueTargets) {
      try {
        const draft = await generateDiaryEntryForCharacter(character.id, loadDiaryEntries(), "timer");
        createDiaryEntry({
          characterId: character.id,
          characterName: character.name,
          title: draft.title,
          mood: draft.mood,
          weather: draft.weather,
          tags: draft.tags,
          body: draft.body,
          blocks: draft.blocks,
          trigger: "timer",
        });
        createdCount += 1;
        createdNames.push(character.name);
        succeededIds.push(character.id);
      } catch (error) {
        failedNames.push(character.name);
        failedReasons.push(formatDiaryFailureReason(error));
        // 失败不记“跑过了”，只进短冷却，稍后重试。
        retryAfterById.set(character.id, Date.now() + RETRY_BACKOFF_MS);
        console.warn("[DiaryEntryTimer] failed to generate diary entry:", character.name, error);
      }
    }

    if (succeededIds.length > 0) stampCharacters(succeededIds, stamp);

    const pendingText = pending > 0 ? `，还有 ${pending} 位排队中` : "";
    const failedText = failedNames.length
      ? `，${failedNames.length} 个失败${failedReasons[0] ? `（${failedReasons[0]}）` : ""}`
      : "";

    if (createdCount > 0 || failedNames.length > 0) {
      dispatchEntriesUpdated(createdCount, failedNames.length);
    }
    if (createdCount === 1 && failedNames.length === 0) {
      dispatchGlobalNotice(`${createdNames[0] ?? "角色"} 写了一篇日记${pendingText}。`);
    } else if (createdCount > 0) {
      dispatchGlobalNotice(`已生成 ${createdCount} 篇定时日记${failedText}${pendingText}。`);
    } else if (failedNames.length > 0) {
      dispatchGlobalNotice(`定时日记生成失败：${failedNames.join("、")}${failedReasons[0] ? `（${failedReasons[0]}）` : ""}`);
    }
  } finally {
    running = false;
  }
}

function handleVisibilityChange(): void {
  if (typeof document === "undefined" || document.visibilityState !== "visible") return;
  void runDiaryEntryTimerCheck();
  void runPersonalNoteTimerCheck();
}

function handleSettingsUpdated(): void {
  void runDiaryEntryTimerCheck();
}

function handlePersonalNoteUpdated(): void {
  cancelStalePersonalNoteReaction();
  void runPersonalNoteTimerCheck();
}

export function startDiaryEntryTimerService(): void {
  if (typeof window === "undefined" || stopInterval) return;
  stopInterval = bgSetInterval(() => {
    void runDiaryEntryTimerCheck();
    void runPersonalNoteTimerCheck();
  }, CHECK_INTERVAL_MS);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener(DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
  window.addEventListener(PERSONAL_NOTE_TIMER_EVENT, handlePersonalNoteUpdated);
  handlePersonalNoteUpdated();
  void runDiaryEntryTimerCheck();
}

export function stopDiaryEntryTimerService(): void {
  if (stopInterval) {
    stopInterval();
    stopInterval = null;
  }
  if (typeof window === "undefined") return;
  window.removeEventListener(PERSONAL_NOTE_TIMER_EVENT, handlePersonalNoteUpdated);
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  window.removeEventListener(DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
}
