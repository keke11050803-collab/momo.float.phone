import type { MemoryEntry } from "./memory-types";
import { loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";

/** 单次回填的进度，供 UI 实时显示。 */
export interface EmbeddingBackfillProgress {
    total: number;
    processed: number;
    updated: number;
    skipped: number;
    failed: number;
}

export interface EmbeddingBackfillResult {
    ok: boolean;
    error?: string;
    cancelled?: boolean;
    total: number;
    updated: number;
    skipped: number;
    failed: number;
}

const BACKFILL_DELAY_MS = 150;

const hasEmbedding = (entry: MemoryEntry) => Array.isArray(entry.embedding) && entry.embedding.length > 0;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * 给「长期记忆」里缺 embedding 的条目补向量。
 * - 只处理 long_term，且只补 embedding 为空的（已有向量的不动）。
 * - 串行执行，每条之间留 150ms，避免打爆接口限流。
 * - 单条失败直接跳过、继续下一条，不中断整批。
 * - 通过 shouldCancel 支持中途取消。
 */
export async function backfillLongTermEmbeddings(
    characterId: string,
    options: {
        onProgress?: (progress: EmbeddingBackfillProgress) => void;
        shouldCancel?: () => boolean;
    } = {},
): Promise<EmbeddingBackfillResult> {
    const { onProgress, shouldCancel } = options;
    const empty = (error: string): EmbeddingBackfillResult =>
        ({ ok: false, error, total: 0, updated: 0, skipped: 0, failed: 0 });

    if (!characterId) return empty("缺少角色");

    const apiConfig = resolveAuxiliaryApiConfig("embeddingApiConfigId");
    if (!apiConfig || !resolveEmbeddingModel(apiConfig)) {
        return empty("没有可用的向量模型，请先在设置里配置向量 API");
    }

    const allEntries = await loadMemoryEntriesByType(characterId, "long_term");
    const targets = allEntries.filter(entry => !hasEmbedding(entry));

    const progress: EmbeddingBackfillProgress = {
        total: targets.length,
        processed: 0,
        updated: 0,
        skipped: allEntries.length - targets.length,
        failed: 0,
    };
    onProgress?.({ ...progress });

    if (targets.length === 0) {
        return { ok: true, total: 0, updated: 0, skipped: progress.skipped, failed: 0 };
    }

    for (let i = 0; i < targets.length; i++) {
        if (shouldCancel?.()) {
            return {
                ok: false,
                cancelled: true,
                total: progress.total,
                updated: progress.updated,
                skipped: progress.skipped,
                failed: progress.failed,
            };
        }

        const entry = targets[i];
        const content = (entry.content || "").trim();
        if (!content) {
            progress.skipped += 1;
            progress.processed += 1;
            onProgress?.({ ...progress });
            continue;
        }

        try {
            const embedding = await generateEmbedding(content, apiConfig);
            if (embedding && embedding.length > 0) {
                await saveMemoryEntry({ ...entry, embedding, updatedAt: new Date().toISOString() });
                progress.updated += 1;
            } else {
                progress.failed += 1;
            }
        } catch {
            // 单条失败不致命：跳过继续。
            progress.failed += 1;
        }

        progress.processed += 1;
        onProgress?.({ ...progress });

        if (i < targets.length - 1) await sleep(BACKFILL_DELAY_MS);
    }

    return {
        ok: true,
        total: progress.total,
        updated: progress.updated,
        skipped: progress.skipped,
        failed: progress.failed,
    };
}

/** 统计某角色长期记忆里缺 embedding 的条数，用于按钮提示。 */
export async function countMissingLongTermEmbeddings(characterId: string): Promise<number> {
    if (!characterId) return 0;
    const allEntries = await loadMemoryEntriesByType(characterId, "long_term");
    return allEntries.filter(entry => !hasEmbedding(entry)).length;
}