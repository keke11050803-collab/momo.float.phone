"use client";

// 悬浮球截屏 / 原生查岗结果的**接收端**必须一直挂着。
//
// 曾经这个接收端（lib/screenshot/checkin-engine.ts 的 startUserShotBridge）
// 写了却从没被任何地方调用：用户点球 → 原生截屏 → 点「发给它」→ 原生把结果
// 存进 pendingUserShot 并派一个事件——而网页侧根本没监听，于是图一直躺在
// 原生里，表现就是「点了发给它，聊天里什么都没有」。
//
// 挂在根布局而不是设置页：用户点球时多半正在别的 App 里，设置页根本没开。

import { useEffect } from "react";

import { startUserShotBridge } from "@/lib/screenshot/checkin-engine";

export function ScreenshotUserShotBootstrap() {
    useEffect(() => startUserShotBridge(), []);
    return null;
}
