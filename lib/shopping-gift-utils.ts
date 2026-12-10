import { kvGet, kvSet } from "./kv-db";
import { loadChatMessages, loadChatSessions } from "./chat-storage";
import { loadShoppingState, saveShoppingState } from "./shopping-storage";
import type { ShoppingOrder } from "./shopping-types";
import type { CheckPhoneShoppingGiftRecipient, CheckPhoneShoppingTone } from "./checkphone-config";

export type ShoppingGiftCandidate = {
  id: string;
  orderId: string;
  itemId: string;
  unitIndex: number;
  productName: string;
  merchantLabel: string;
  priceLabel: string;
  quantityLabel: string;
  subtitle: string;
  detail: string;
  previewIcon: string;
  tone: CheckPhoneShoppingTone;
  deliveredAt?: string;
  deliveredTimeLabel?: string;
  orderTimeLabel: string;
};

type LoadShoppingGiftOptions = {
  includeSent?: boolean;
  nowMs?: number;
};

function parseGiftQuantity(label?: string): number {
  const match = String(label ?? "").match(/\d+/);
  const amount = match ? Number(match[0]) : 1;
  if (!Number.isFinite(amount)) return 1;
  return Math.min(50, Math.max(1, Math.round(amount)));
}

function parseTimestamp(value?: string): number {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function getDeliveredEvent(order: ShoppingOrder) {
  return order.shippingTimeline?.find(event => event.status === "delivered");
}

function isOrderDelivered(order: ShoppingOrder, nowMs: number): boolean {
  const deliveredEvent = getDeliveredEvent(order);
  if (deliveredEvent) {
    const deliveredMs = parseTimestamp(deliveredEvent.timestamp);
    return deliveredMs > 0 && deliveredMs <= nowMs;
  }
  return /已到货|已签收|已完成/.test(order.statusLabel);
}

export function loadSentShoppingGiftIds(): Set<string> {
  const sentIds = new Set<string>();
  for (const session of loadChatSessions()) {
    for (const message of loadChatMessages(session.id)) {
      if (message.mediaType !== "gift") continue;
      const giftId = message.mediaData?.shoppingGiftId;
      if (giftId) sentIds.add(giftId);
    }
  }
  return sentIds;
}

/** 送过的礼物名（同一样东西只允许送一次，不管来自哪一单哪一件）。 */
export function loadSentShoppingGiftNames(): Set<string> {
  const names = new Set<string>();
  for (const session of loadChatSessions()) {
    for (const message of loadChatMessages(session.id)) {
      if (message.mediaType !== "gift") continue;
      const name = String(message.mediaData?.giftName || message.mediaData?.label || "").trim();
      if (name) names.add(name);
    }
  }
  return names;
}

export function loadDeliveredShoppingGifts(options: LoadShoppingGiftOptions = {}): ShoppingGiftCandidate[] {
  const nowMs = options.nowMs ?? Date.now();
  const sentIds = options.includeSent ? new Set<string>() : loadSentShoppingGiftIds();
  const sentNames = options.includeSent ? new Set<string>() : loadSentShoppingGiftNames();
  const state = loadShoppingState();
  const gifts: ShoppingGiftCandidate[] = [];

  for (const order of state.orders) {
    if (!isOrderDelivered(order, nowMs)) continue;
    const deliveredEvent = getDeliveredEvent(order);

    order.items.forEach((item, itemIndex) => {
      // 同一个商品名送过就整个不再出现（哪怕它是另一单买的另一件）。
      const productName = (item.title || "").trim();
      if (productName && sentNames.has(productName)) return;
      const quantity = parseGiftQuantity(item.quantityLabel);
      for (let unitIndex = 1; unitIndex <= quantity; unitIndex += 1) {
        const giftId = `${order.id}::${item.id || itemIndex}::${unitIndex}`;
        if (sentIds.has(giftId)) continue;
        gifts.push({
          id: giftId,
          orderId: order.id,
          itemId: item.id || `${itemIndex}`,
          unitIndex,
          productName: item.title,
          merchantLabel: item.merchantLabel || order.merchantLabel,
          priceLabel: item.priceLabel,
          quantityLabel: quantity > 1 ? `第 ${unitIndex}/${quantity} 件` : item.quantityLabel || "x 1",
          subtitle: item.subtitle,
          detail: item.detail,
          previewIcon: item.previewIcon,
          tone: item.tone,
          deliveredAt: deliveredEvent?.timestamp,
          deliveredTimeLabel: deliveredEvent?.timeLabel,
          orderTimeLabel: order.timeLabel,
        });
      }
    });
  }

  return gifts.sort((a, b) => {
    const timeDiff = parseTimestamp(b.deliveredAt) - parseTimestamp(a.deliveredAt);
    if (timeDiff !== 0) return timeDiff;
    return b.orderId.localeCompare(a.orderId);
  });
}

/**
 * 写入/修改某一件礼物的收礼人。
 * recipientName 传空字符串表示取消这一件的赠送记录（回到自己用）。
 */
export type ShoppingGiftRecipientInput = {
  orderId: string;
  itemId?: string;
  unitIndex?: number;
  giftId?: string;
  recipientName?: string;
  sentAt?: string;
};

const GIFT_BACKFILL_KEY = "ai_phone_shopping_gift_backfill_v1";

function buildGiftId(orderId: string, itemId?: string, unitIndex?: number): string {
  const unit = Math.max(1, Math.round(Number(unitIndex) || 1));
  return `${orderId}::${itemId || "1"}::${unit}`;
}

export function setShoppingGiftRecipient(input: ShoppingGiftRecipientInput): boolean {
  const orderId = String(input.orderId ?? "").trim();
  if (!orderId) return false;
  const giftId = String(input.giftId ?? "").trim() || buildGiftId(orderId, input.itemId, input.unitIndex);
  const name = String(input.recipientName ?? "").trim().slice(0, 40);
  try {
    const state = loadShoppingState();
    const order = state.orders.find(item => item.id === orderId);
    if (!order) return false;
    const current = order.giftRecipients ?? [];
    const existing = current.find(entry => entry.giftId === giftId);

    if (!name) {
      if (!existing) return false;
      saveShoppingState({
        ...state,
        orders: state.orders.map(item => item.id === orderId
          ? { ...item, giftRecipients: current.filter(entry => entry.giftId !== giftId) }
          : item),
      });
      return true;
    }

    if (existing && existing.recipientName === name) return true;
    const nextEntry: CheckPhoneShoppingGiftRecipient = {
      giftId,
      itemId: String(input.itemId ?? "").trim() || existing?.itemId || "1",
      unitIndex: Math.max(1, Math.round(Number(input.unitIndex) || existing?.unitIndex || 1)),
      recipientName: name,
      sentAt: input.sentAt || existing?.sentAt || new Date().toISOString(),
    };
    saveShoppingState({
      ...state,
      orders: state.orders.map(item => item.id === orderId
        ? {
            ...item,
            giftRecipients: existing
              ? current.map(entry => (entry.giftId === giftId ? nextEntry : entry))
              : [...current, nextEntry],
          }
        : item),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * 在聊天/剧情里送出礼物后，按「件」把收礼人写回订单。
 * 一件一份记录，不同件送给不同人也不会互相覆盖。
 */
export function markShoppingGiftRecipient(
  gift: Pick<ShoppingGiftCandidate, "id" | "orderId" | "itemId" | "unitIndex">,
  recipientName?: string,
): void {
  setShoppingGiftRecipient({
    orderId: gift.orderId,
    itemId: gift.itemId,
    unitIndex: gift.unitIndex,
    giftId: gift.id,
    recipientName,
    sentAt: new Date().toISOString(),
  });
}

/**
 * 把以前送过的礼物补写回订单（一次性，跑完打标记）。
 * 从聊天记录的礼物消息里读 shoppingGiftId 和 recipientName。
 */
export function backfillShoppingGiftRecipients(): number {
  if (typeof window === "undefined") return 0;
  try {
    if (kvGet(GIFT_BACKFILL_KEY)) return 0;
  } catch {
    /* 读不到标记就照常补，最多重复跑一次 */
  }

  const collected = new Map<string, { orderId: string; itemId: string; unitIndex: number; recipientName: string; sentAt?: string }>();
  let sawSessions = false;
  try {
    const sessions = loadChatSessions();
    // 读到会话才打标记；读到空说明存储还没预热，下次再试
    sawSessions = sessions.length > 0;
    for (const session of sessions) {
      for (const message of loadChatMessages(session.id)) {
        if (message.mediaType !== "gift") continue;
        const data = (message.mediaData ?? {}) as Record<string, unknown>;
        const giftId = String(data.shoppingGiftId ?? "").trim();
        const name = String(data.recipientName ?? "").trim().slice(0, 40);
        if (!giftId || !name) continue;
        const [orderId, itemId, unitRaw] = giftId.split("::");
        if (!orderId || !itemId) continue;
        collected.set(giftId, {
          orderId,
          itemId,
          unitIndex: Math.max(1, Math.round(Number(unitRaw) || 1)),
          recipientName: name,
          sentAt: typeof data.giftSentAt === "string" ? data.giftSentAt : undefined,
        });
      }
    }
  } catch {
    return 0;
  }

  let added = 0;
  if (collected.size > 0) {
    try {
      const state = loadShoppingState();
      let changed = false;
      const orders = state.orders.map(order => {
        const current = order.giftRecipients ?? [];
        const pending = [...current];
        for (const [giftId, entry] of collected) {
          if (entry.orderId !== order.id) continue;
          if (pending.some(item => item.giftId === giftId)) continue;
          pending.push({
            giftId,
            itemId: entry.itemId,
            unitIndex: entry.unitIndex,
            recipientName: entry.recipientName,
            sentAt: entry.sentAt,
          });
          added += 1;
        }
        if (pending.length === current.length) return order;
        changed = true;
        return { ...order, giftRecipients: pending };
      });
      if (changed) saveShoppingState({ ...state, orders });
    } catch {
      /* 补写失败不影响正常使用 */
    }
  }

  if (sawSessions) {
    try {
      kvSet(GIFT_BACKFILL_KEY, new Date().toISOString());
    } catch {
      /* 标记写失败下次再补，不会丢数据 */
    }
  }
  return added;
}
