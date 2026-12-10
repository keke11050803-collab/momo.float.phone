import { loadShoppingState } from "./shopping-storage";
import type {
  CheckPhoneShoppingGiftRecipient,
  CheckPhoneShoppingOrder,
  CheckPhoneShoppingOrderItem,
  CheckPhoneShoppingPayload,
} from "./checkphone-config";

/** 真实订单在角色手机里的 id 前缀，避免跟 AI 生成的订单撞车 */
const REAL_ORDER_ID_PREFIX = "real_";

function normalizeName(value?: string | null): string {
  return (value ?? "").trim().replace(/\s+/g, "").toLowerCase();
}

function giftEntriesFor(order: CheckPhoneShoppingOrder, characterName: string): CheckPhoneShoppingGiftRecipient[] {
  const target = normalizeName(characterName);
  if (!target) return [];
  return (order.giftRecipients ?? []).filter((entry) => normalizeName(entry.recipientName) === target);
}

function toPayloadOrder(
  order: CheckPhoneShoppingOrder,
  characterName: string,
  entries: CheckPhoneShoppingGiftRecipient[],
): CheckPhoneShoppingOrder {
  const target = normalizeName(characterName);
  const giftItemIds = new Set(entries.map((entry) => entry.itemId));
  const wholeOrderGifted = normalizeName(order.recipientName) === target;
  const items: CheckPhoneShoppingOrderItem[] = order.items
    .filter((item) => (giftItemIds.size === 0 ? wholeOrderGifted : giftItemIds.has(item.id)))
    .map((item) => ({ ...item }));
  const shownItems = items.length > 0 ? items : order.items.slice(0, 1).map((item) => ({ ...item }));
  return {
    id: `${REAL_ORDER_ID_PREFIX}${order.id}`,
    statusLabel: order.statusLabel,
    timeLabel: order.timeLabel,
    totalLabel: order.totalLabel,
    merchantLabel: order.merchantLabel,
    summary: order.summary,
    note: order.note || order.summary,
    items: shownItems,
    recipientName: order.recipientName,
    giftRecipients: entries,
  };
}

/**
 * 真实购物订单里「至少有一件送给这个角色」的单子，按件裁好，转成角色手机订单页的形状。
 * 只显示送给他/她的那几件，别的订单不会露出来。
 */
export function buildRealShoppingGiftOrders(characterName: string, limit = 8): CheckPhoneShoppingOrder[] {
  const name = (characterName ?? "").trim();
  if (!name) return [];
  let orders: CheckPhoneShoppingOrder[] = [];
  try {
    orders = loadShoppingState().orders;
  } catch {
    return [];
  }
  const rows = orders
    .map((order) => {
      const entries = giftEntriesFor(order, name);
      const wholeOrderGifted = normalizeName(order.recipientName) === normalizeName(name);
      if (entries.length === 0 && !wholeOrderGifted) return null;
      const sentAt =
        entries
          .map((entry) => entry.sentAt ?? "")
          .filter(Boolean)
          .sort()
          .at(-1) || order.paidAt || "";
      return { order, entries, sentAt };
    })
    .filter(Boolean) as Array<{ order: CheckPhoneShoppingOrder; entries: CheckPhoneShoppingGiftRecipient[]; sentAt: string }>;
  rows.sort((a, b) => (b.sentAt || "").localeCompare(a.sentAt || ""));
  return rows.slice(0, Math.max(1, limit)).map((row) => toPayloadOrder(row.order, name, row.entries));
}

/**
 * 把真实礼物订单并进角色手机的购物数据。
 * 真实订单排最前；AI 生成的订单保持原样跟在后面。
 */
export function mergeRealShoppingGiftOrders(
  payload: CheckPhoneShoppingPayload | null,
  characterName: string,
): CheckPhoneShoppingPayload | null {
  const realOrders = buildRealShoppingGiftOrders(characterName);
  if (realOrders.length === 0) return payload;
  if (!payload) {
    return {
      headerTitle: "购物",
      headerSubtitle: "最近买过的东西",
      searchHint: "搜索商品",
      stats: { pendingCount: 0, cartCount: 0, savedCount: 0 },
      recentlyViewed: [],
      recommendations: [],
      savedItems: [],
      cartItems: [],
      orders: realOrders,
    };
  }
  const realIds = new Set(realOrders.map((order) => order.id));
  return {
    ...payload,
    orders: [...realOrders, ...payload.orders.filter((order) => !realIds.has(order.id))],
  };
}

/**
 * 生成角色手机购物内容时附上的真实礼物摘要，让角色「知道」发生过什么。
 * 没送过就返回空串，prompt 不受影响。
 */
export function buildRealShoppingGiftPromptSummary(characterName: string): string {
  const orders = buildRealShoppingGiftOrders(characterName, 6);
  if (orders.length === 0) return "";
  const lines = orders.map((order) => {
    const titles = order.items.map((item) => item.title).join("、");
    const time = order.timeLabel ? `${order.timeLabel} ` : "";
    return `- ${time}${order.merchantLabel}：${titles}`;
  });
  return [
    "[真实礼物记录]",
    `你手机购物 App 里真实存在这些订单：用户确实买下并送给了${characterName}。`,
    "可以自然提及这些已发生的事；不要新编其他订单，也不要改价格和日期。",
    ...lines,
  ].join("\n");
}
