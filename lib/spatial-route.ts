/** Shared position syntax for chat voice messages and calls. Angles turn left from front. */
export type SpatialPoint = { angle: number; distance: number; transition?: "smooth" | "quick" };
// Radii are measured from the listener's head centre, in metres.
export const EAR_RADIUS = 0.12;
export const NEAR_RADIUS = 0.18;
const WORD_ANGLES: Record<string, number> = {
    左前方: 45, 左前: 45, 左后方: 135, 左后: 135,
    右前方: 315, 右前: 315, 右后方: 225, 右后: 225,
    左耳边: 90, 左耳畔: 90, 左耳: 90, 左边: 90, 左侧: 90, 左手边: 90,
    右耳边: 270, 右耳畔: 270, 右耳: 270, 右边: 270, 右侧: 270, 右手边: 270,
    正前方: 0, 面前: 0, 正前: 0, 正面: 0, 跟前: 0, 前方: 0,
    后脑勺: 180, 正后方: 180, 脑后: 180, 身后: 180, 背后: 180, 后面: 180,
};
const words = Object.keys(WORD_ANGLES).sort((a, b) => b.length - a.length).join("|");
const distanceWords = "贴近|贴紧|贴耳|贴着|贴(?=[左右]耳)|耳边|耳畔|靠近|凑近|挨近|身旁|近处|远处|远方|退开|退远|远离|飘远|拉远";
const position = `(?:${words}|\\d{1,3}(?:\\.\\d+)?[°度])`;
const qualifier = `(?:(?:${distanceWords})|(?:\\d+(?:\\.\\d+)?(?:米|m)))`;
const point = `(?:(?:突然|快速)?(?:${qualifier})?${position}(?:${qualifier})?|(?:突然|快速)?${qualifier})`;
const separator = "(?:→|->|—>|＞|>|绕到|滑到|移到|转到|走到|靠到|到)";
const tagPattern = new RegExp(`[@＠]\\s*(${point}(?:\\s*${separator}\\s*${point})*)`, "g");
const splitPattern = new RegExp(`\\s*${separator}\\s*`);
export function parseSpatialRoute(value: string | null | undefined): SpatialPoint[] {
    if (!value?.trim()) return [];
    const result: SpatialPoint[] = [];
    let angle = 0, distance = 0.8;
    for (const part of value.replace(/^[@＠从]+/, "").split(splitPattern).slice(0, 16)) {
        const word = part.match(new RegExp(words))?.[0];
        const degrees = part.match(/(\d{1,3}(?:\.\d+)?)[°度]/);
        const meters = part.match(/(\d+(?:\.\d+)?)(?:米|m)/i);
        const atEar = /贴近|贴紧|贴耳|贴着|贴[左右]耳|耳边|耳畔/.test(part);
        const near = /靠近|凑近|挨近|near|close/i.test(part);
        const far = /远处|远方|退开|退远|远离|飘远|拉远|far|away/i.test(part);
        const beside = /身旁|近处|[左右](?:手?边|侧)/.test(part);
        if (!word && !degrees && !meters && !atEar && !near && !far && !beside) continue;
        if (word) angle = WORD_ANGLES[word];
        if (degrees) angle = ((Number(degrees[1]) % 360) + 360) % 360;
        if (meters) distance = Math.min(10, Math.max(EAR_RADIUS, Number(meters[1])));
        else if (atEar) distance = EAR_RADIUS;
        else if (near) distance = NEAR_RADIUS;
        else if (far) distance = 2;
        else if (beside) distance = 0.8;
        const transition = /突然|快速/.test(part) ? "quick" as const : "smooth" as const;
        result.push({ angle, distance, transition });
    }
    return result;
}
export function extractSpatialRoute(text: string): { text: string; points: SpatialPoint[] } {
    const points: SpatialPoint[] = [];
    const cleaned = text.replace(tagPattern, (_tag, route: string) => {
        points.push(...parseSpatialRoute(route));
        return "";
    });
    return { text: cleaned.replace(/[ \t]{2,}/g, " ").trim(), points };
}
/** Route times are fractions of the audio duration. Quick arrival leaves a hold. */
export function spatialTimeline(points: SpatialPoint[], duration: number): { point: SpatialPoint; time: number }[] {
    if (!points.length) return [];
    const total = Math.max(0.05, duration);
    const timeline = [{ point: points[0], time: 0 }];
    const leg = total / Math.max(1, points.length - 1);
    for (let i = 1; i < points.length; i++) {
        const begins = (i - 1) * leg;
        if (points[i].transition === "quick") {
            const arrival = Math.min(leg, 0.25);
            timeline.push({ point: points[i], time: begins + arrival });
            // Stay at the destination for the rest of this leg, including before a smooth return.
            if (arrival < leg) timeline.push({ point: points[i], time: i * leg });
        } else timeline.push({ point: points[i], time: i * leg });
    }
    return timeline;
}
