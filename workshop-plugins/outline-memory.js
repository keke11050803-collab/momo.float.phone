
export default {
  manifest: {
    id: "workshop-outline-memory-capsule",
    name: "工坊对话大纲与原生吸附胶囊",
    apiVersion: 1,
    version: "7.4.0",
    author: "小坊",
    description: "工坊专属：微光淡紫胶囊、统一气泡大纲、三点菜单瞬时收起防残留、无损记忆结转。",
  },

  setup(ctx) {
    // 1. 注入工坊原生微光淡紫与抽屉菜单清理样式
    ctx.ui.injectCSS(`
      /* 隐藏源码独立圆钮 */
      .qa-scroll-bottom-btn {
        display: none !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }

      /* 确保工坊输入框外壳允许绝对定位 */
      .qa-composer-wrap {
        position: absolute !important;
      }

      /* 抽屉三点菜单在结转时强制立即收起，彻底杜绝孤立置顶按钮残留 */
      .qa-drawer-item.is-carrying .qa-drawer-item-menu {
        display: none !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }

      /* ════════════════════════════════════════════════════
         👇【调节胶囊上下位置】：
         top 数值越小越往上（如 -44px）
         top 数值越大越往下（如 -32px）
         ════════════════════════════════════════════════════ */
      .xf-qa-capsule {
        position: absolute;
        right: 12px;
        top: -38px;
        display: none;
        align-items: center;
        height: 28px;
        padding: 0 4px 0 5px;
        border-radius: 999px;
        z-index: 20;
        pointer-events: auto;
        user-select: none;
        -webkit-user-select: none;
        opacity: 0;
        transform: translateY(4px) scale(0.95);
        transition: opacity 0.2s cubic-bezier(0.2, 0, 0, 1), transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 0.2s ease;
        
        /* 工坊原生通透白底 + 极微弱淡紫微光 */
        background: rgba(255, 255, 255, 0.88);
        backdrop-filter: blur(20px) saturate(1.7);
        -webkit-backdrop-filter: blur(20px) saturate(1.7);
        border: 1px solid rgba(255, 255, 255, 0.95);
        box-shadow: 
          0 4px 14px rgba(40, 34, 20, 0.08),
          0 0 10px rgba(115, 89, 230, 0.14),
          inset 0 1px 1px #ffffff;
      }

      .xf-qa-capsule.is-visible {
        display: inline-flex;
        opacity: 1;
        transform: translateY(0) scale(1);
      }

      .xf-qa-capsule:hover {
        background: rgba(255, 255, 255, 0.96);
        box-shadow: 
          0 6px 18px rgba(40, 34, 20, 0.12),
          0 0 14px rgba(115, 89, 230, 0.22),
          inset 0 1px 1px #ffffff;
        transform: translateY(-1px) scale(1.02);
      }
      .xf-qa-capsule:active {
        transform: scale(0.96);
      }

      /* 轮次按钮 */
      .xf-qa-round-btn {
        display: flex;
        align-items: center;
        gap: 5px;
        height: 100%;
        padding: 0 4px 0 1px;
        border: none;
        border-radius: 999px;
        background: transparent;
        color: #2b2a26;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
      }

      /* 轮次图标小标（工坊淡紫） */
      .xf-qa-round-icon-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 17px;
        height: 17px;
        border-radius: 50%;
        background: rgba(115, 89, 230, 0.12);
        color: #7359e6;
      }

      /* 分割线 */
      .xf-qa-capsule-divider {
        width: 1px;
        height: 12px;
        background: rgba(40, 34, 20, 0.12);
        margin: 0 2px;
      }

      /* 直达按钮（工坊淡紫） */
      .xf-qa-direct-btn {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 22px;
        border: none;
        border-radius: 50%;
        background: rgba(115, 89, 230, 0.08);
        color: #7359e6;
        cursor: pointer;
        transition: all 0.15s ease;
      }
      .xf-qa-direct-btn:hover {
        background: rgba(115, 89, 230, 0.18);
        transform: translateY(1px);
      }
      .xf-qa-direct-btn:active {
        transform: scale(0.88);
      }

      /* 图1 风格大纲气泡弹窗：保持原样悬浮 */
      .xf-qa-outline-modal {
        position: absolute;
        right: 12px;
        bottom: calc(100% - 30px);
        width: min(86vw, 300px);
        max-height: 48vh;
        border-radius: 18px;
        z-index: 30;
        pointer-events: auto;
        display: none;
        flex-direction: column;
        overflow: hidden;
        opacity: 0;
        transform: translateY(8px) scale(0.96);
        transition: opacity 0.2s ease, transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
        
        background: rgba(255, 255, 255, 0.94);
        backdrop-filter: blur(24px) saturate(1.8);
        -webkit-backdrop-filter: blur(24px) saturate(1.8);
        border: 1px solid rgba(255, 255, 255, 0.95);
        box-shadow: 0 12px 36px rgba(40, 34, 20, 0.18), inset 0 1.5px 1px #fff;
      }

      .xf-qa-outline-modal.is-open {
        display: flex;
        opacity: 1;
        transform: translateY(0) scale(1);
      }

      .xf-qa-outline-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 11px 14px 8px;
        border-bottom: 1px solid rgba(40, 34, 20, 0.07);
        font-size: 13px;
        font-weight: 700;
        color: #2b2a26;
      }

      /* 结转新会话按钮（支持进度条流光与加载态） */
      .xf-qa-outline-carryover-btn {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        padding: 4px 9px;
        border-radius: 7px;
        border: 1px solid rgba(115, 89, 230, 0.28);
        background: rgba(115, 89, 230, 0.08);
        color: #7359e6;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        overflow: hidden;
        transition: all 0.18s ease;
      }
      .xf-qa-outline-carryover-btn:hover {
        background: rgba(115, 89, 230, 0.16);
        border-color: rgba(115, 89, 230, 0.45);
      }
      .xf-qa-outline-carryover-btn.is-loading {
        pointer-events: none;
        background: rgba(115, 89, 230, 0.14);
        border-color: #7359e6;
        color: #583ec7;
      }
      .xf-qa-carry-progress {
        position: absolute;
        inset: 0;
        background: linear-gradient(90deg, rgba(115, 89, 230, 0.12), rgba(115, 89, 230, 0.42), rgba(115, 89, 230, 0.12));
        background-size: 200% 100%;
        animation: xf-carry-shimmer 1.2s infinite linear;
      }
      @keyframes xf-carry-shimmer {
        0% { background-position: 200% 0; }
        100% { background-position: -200% 0; }
      }

      .xf-qa-outline-list {
        flex: 1;
        overflow-y: auto;
        padding: 6px 8px;
        display: flex;
        flex-direction: column;
        gap: 4px;
        overscroll-behavior: contain;
      }

      .xf-qa-outline-item {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        width: 100%;
        padding: 7px 9px;
        border: none;
        border-radius: 10px;
        background: transparent;
        text-align: left;
        cursor: pointer;
        transition: background 0.15s ease;
      }
      .xf-qa-outline-item:hover {
        background: rgba(0, 0, 0, 0.04);
      }
      .xf-qa-outline-item.is-active {
        background: rgba(115, 89, 230, 0.1);
      }

      .xf-qa-outline-num {
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 19px;
        height: 19px;
        padding: 0 4px;
        border-radius: 5px;
        background: rgba(0, 0, 0, 0.06);
        font-size: 11px;
        font-weight: 700;
        color: #6a685f;
      }
      .xf-qa-outline-item.is-active .xf-qa-outline-num {
        background: #7359e6;
        color: #fff;
      }

      .xf-qa-outline-text {
        flex: 1;
        font-size: 12px;
        line-height: 1.4;
        color: #2b2a26;
        word-break: break-word;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }

      /* 定位跳转柔和脉冲呼吸微光 */
      @keyframes xf-target-pulse {
        0% { outline: 2.5px solid rgba(115, 89, 230, 0.85); background: rgba(115, 89, 230, 0.12); border-radius: 12px; }
        50% { outline: 2.5px solid rgba(115, 89, 230, 0.35); background: rgba(115, 89, 230, 0.05); }
        100% { outline: 2.5px solid transparent; background: transparent; }
      }
      .xf-highlight-anchor {
        animation: xf-target-pulse 1.5s cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
      }
    `);

    // 2. 构造 DOM 节点
    const capsule = document.createElement("div");
    capsule.className = "xf-qa-capsule";
    capsule.innerHTML = \`
      <button type="button" class="xf-qa-round-btn" title="查看对话大纲">
        <span class="xf-qa-round-icon-badge">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg>
        </span>
        <span class="xf-qa-round-label">1/1 轮</span>
      </button>
      <div class="xf-qa-capsule-divider"></div>
      <button type="button" class="xf-qa-direct-btn" title="定位最后一次回复">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
      </button>
    \`;

    const outlineModal = document.createElement("div");
    outlineModal.className = "xf-qa-outline-modal";
    outlineModal.innerHTML = \`
      <div class="xf-qa-outline-header">
        <span>工坊对话大纲</span>
        <button type="button" class="xf-qa-outline-carryover-btn" title="将当前记忆结转至新窗口，重置 Token 空间">
          <span class="xf-qa-btn-text">⚡ 结转新会话</span>
        </button>
      </div>
      <div class="xf-qa-outline-list hide-scrollbar"></div>
    \`;

    const roundBtn = capsule.querySelector(".xf-qa-round-btn");
    const roundLabel = capsule.querySelector(".xf-qa-round-label");
    const directBtn = capsule.querySelector(".xf-qa-direct-btn");
    const carryOverBtn = outlineModal.querySelector(".xf-qa-outline-carryover-btn");
    const outlineList = outlineModal.querySelector(".xf-qa-outline-list");

    // ── 3. 安全挂载到输入栏容器内 ──
    function ensureMounted() {
      const composerWrap = document.querySelector(".qa-composer-wrap");
      if (!composerWrap) return null;
      if (capsule.parentNode !== composerWrap) {
        composerWrap.appendChild(capsule);
        composerWrap.appendChild(outlineModal);
      }
      return composerWrap;
    }

    function getWorkshopBody() {
      const qaBody = document.querySelector(".qa-body");
      if (qaBody && qaBody.offsetParent !== null) return qaBody;
      return null;
    }

    function getHeaderOffset() {
      const header = document.querySelector(".qa-header");
      if (header && header.offsetParent !== null) {
        return header.getBoundingClientRect().height + 14;
      }
      return 88;
    }

    function scrollToElementSafely(container, targetEl) {
      if (!container || !targetEl) return;
      const topOffset = getHeaderOffset();
      const cRect = container.getBoundingClientRect();
      const tRect = targetEl.getBoundingClientRect();
      const relativeTop = tRect.top - cRect.top;
      const finalScrollTop = Math.max(0, container.scrollTop + relativeTop - topOffset);

      container.scrollTo({
        top: finalScrollTop,
        behavior: "smooth",
      });
    }

    function getRounds(container) {
      if (!container) return [];
      const wraps = Array.from(container.querySelectorAll(".qa-msg-wrap"));
      const rounds = [];
      let currentRound = null;

      wraps.forEach((wrap) => {
        const userEl = wrap.querySelector(".qa-msg-user");
        const assistantEl = wrap.querySelector(".qa-msg-assistant");

        if (userEl) {
          if (currentRound) rounds.push(currentRound);
          const raw = (userEl.textContent || "").replace(/\s+/g, " ").trim();
          currentRound = {
            roundNum: rounds.length + 1,
            title: raw || \`第 \${rounds.length + 1} 轮提问\`,
            userWrap: wrap,
            assistantWrap: null,
          };
        } else if (assistantEl) {
          if (!currentRound) {
            currentRound = {
              roundNum: rounds.length + 1,
              title: \`第 \${rounds.length + 1} 轮对话\`,
              userWrap: null,
              assistantWrap: wrap,
            };
          } else {
            currentRound.assistantWrap = wrap;
          }
        }
      });

      if (currentRound) rounds.push(currentRound);
      return rounds;
    }

    function updateCapsule() {
      const composerWrap = ensureMounted();
      const body = getWorkshopBody();

      if (!composerWrap || !body) {
        capsule.classList.remove("is-visible");
        outlineModal.classList.remove("is-open");
        return;
      }

      const rounds = getRounds(body);
      if (rounds.length === 0) {
        capsule.classList.remove("is-visible");
        return;
      }

      const topOffset = getHeaderOffset();
      const cRect = body.getBoundingClientRect();
      const effectiveTop = cRect.top + topOffset;
      const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight <= 80;

      let activeRoundNum = rounds.length;
      if (atBottom) {
        activeRoundNum = rounds.length;
      } else {
        for (let i = 0; i < rounds.length; i++) {
          const r = rounds[i];
          const target = r.userWrap || r.assistantWrap;
          if (target) {
            const b = target.getBoundingClientRect();
            if (b.bottom >= effectiveTop + 10) {
              activeRoundNum = r.roundNum;
              break;
            }
          }
        }
      }

      roundLabel.textContent = \`\${activeRoundNum}/\${rounds.length} 轮\`;

      // 向上翻阅历史消息时显示胶囊，贴底阅读时自然隐去
      if (!atBottom) {
        capsule.classList.add("is-visible");
      } else {
        capsule.classList.remove("is-visible");
      }
    }

    // ── 4. 交互绑定 ──
    roundBtn.onclick = (e) => {
      e.stopPropagation();
      const body = getWorkshopBody();
      if (!body) return;

      if (outlineModal.classList.contains("is-open")) {
        outlineModal.classList.remove("is-open");
        return;
      }

      const rounds = getRounds(body);
      if (rounds.length === 0) return;

      const topOffset = getHeaderOffset();
      const cRect = body.getBoundingClientRect();
      const effectiveTop = cRect.top + topOffset;
      outlineList.innerHTML = "";

      rounds.forEach((r) => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "xf-qa-outline-item";

        const target = r.userWrap || r.assistantWrap;
        if (target) {
          const b = target.getBoundingClientRect();
          if (b.top <= effectiveTop + 80 && b.bottom >= effectiveTop) {
            item.classList.add("is-active");
          }
        }

        item.innerHTML = \`
          <span class="xf-qa-outline-num">\${r.roundNum}</span>
          <span class="xf-qa-outline-text">\${r.title}</span>
        \`;

        item.onclick = (ev) => {
          ev.stopPropagation();
          outlineModal.classList.remove("is-open");
          if (target) {
            scrollToElementSafely(body, target);
            target.classList.remove("xf-highlight-anchor");
            void target.offsetWidth;
            target.classList.add("xf-highlight-anchor");
            setTimeout(() => target.classList.remove("xf-highlight-anchor"), 1500);
          }
        };

        outlineList.appendChild(item);
      });

      outlineModal.classList.add("is-open");
    };

    directBtn.onclick = (e) => {
      e.stopPropagation();
      const body = getWorkshopBody();
      if (!body) return;
      outlineModal.classList.remove("is-open");

      const assistantNodes = body.querySelectorAll(".qa-msg-assistant");
      const lastAssistant = assistantNodes.length > 0 ? assistantNodes[assistantNodes.length - 1] : null;

      if (lastAssistant) {
        const targetWrap = lastAssistant.closest(".qa-msg-wrap") || lastAssistant;
        scrollToElementSafely(body, targetWrap);
        targetWrap.classList.remove("xf-highlight-anchor");
        void targetWrap.offsetWidth;
        targetWrap.classList.add("xf-highlight-anchor");
        setTimeout(() => targetWrap.classList.remove("xf-highlight-anchor"), 1500);
      } else {
        body.scrollTo({ top: body.scrollHeight, behavior: "smooth" });
      }
    };

    // 结转新会话：带流光进度条与状态展示
    carryOverBtn.onclick = async (e) => {
      e.stopPropagation();
      if (carryOverBtn.classList.contains("is-loading")) return;

      const runtime = window.__WORKSHOP_RUNTIME__;
      if (!runtime?.carryOverSession) {
        ctx.ui.toast("未检测到工坊结转支持");
        return;
      }

      // 切换为进度条加载中状态
      carryOverBtn.classList.add("is-loading");
      carryOverBtn.innerHTML = \`
        <div class="xf-qa-carry-progress"></div>
        <span style="position:relative;z-index:1;">⚡ 正在结转中...</span>
      \`;

      try {
        const newId = await runtime.carryOverSession();
        if (newId) {
          ctx.ui.toast("⚡ 已提炼记忆并转结到新会话！Token 空间已恢复 100%");
          outlineModal.classList.remove("is-open");
        } else {
          ctx.ui.toast("结转失败或当前会话为空");
        }
      } catch (err) {
        ctx.ui.toast("结转过程发生异常");
      } finally {
        carryOverBtn.classList.remove("is-loading");
        carryOverBtn.innerHTML = \`<span class="xf-qa-btn-text">⚡ 结转新会话</span>\`;
      }
    };

    // ── 5. 全局三点菜单防残留瞬时收起拦截器 ──
    const handleGlobalClick = (e) => {
      // 点击大纲弹窗外部收起大纲
      if (!outlineModal.contains(e.target) && !capsule.contains(e.target)) {
        outlineModal.classList.remove("is-open");
      }

      // 拦截抽屉里的三点菜单项点击：一旦点击立即移除/收回浮层，绝不残留任何置顶孤立按钮
      const menuBtn = e.target?.closest?.(".qa-drawer-menu-btn");
      if (menuBtn) {
        const menu = menuBtn.closest(".qa-drawer-item-menu");
        if (menu) {
          menu.style.display = "none";
          setTimeout(() => { if (menu) menu.style.display = ""; }, 300);
        }
      }
    };
    window.addEventListener("click", handleGlobalClick, true);

    const onScroll = (e) => {
      if (e.target?.classList?.contains("qa-body")) updateCapsule();
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });

    const onWorkshopEvent = () => updateCapsule();
    window.addEventListener("workshop:open", onWorkshopEvent);
    window.addEventListener("workshop:update", onWorkshopEvent);
    window.addEventListener("workshop:close", () => {
      capsule.classList.remove("is-visible");
      outlineModal.classList.remove("is-open");
    });

    // ── 6. 卸载清理 ──
    return () => {
      window.removeEventListener("click", handleGlobalClick, true);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("workshop:open", onWorkshopEvent);
      window.removeEventListener("workshop:update", onWorkshopEvent);
      if (capsule.parentNode) capsule.parentNode.removeChild(capsule);
      if (outlineModal.classList.parentNode) outlineModal.classList.parentNode.removeChild(outlineModal);
    };
  },
};
