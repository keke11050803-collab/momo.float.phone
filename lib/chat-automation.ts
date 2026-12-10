import { loadChatAppSettings, loadChatMessages, type ChatSession } from "./chat-storage";
import { kvUpdatePersisted } from "./kv-db";
import { resolveReverseAutomation } from "./reverse-phone-automation";
import { assertReverseScope, createReverseSession, readReverseJson, reverseScope, saveReverseSession, REVERSE_PREFIX } from "./reverse-phone-storage";

export type StoryAutomation = { proactive: boolean; arrival: boolean; intensity: "low" | "medium" | "high" };
export const DEFAULT_STORY_AUTOMATION: StoryAutomation = { proactive:true, arrival:false, intensity:"medium" };
export function resolveStoryAutomation(session?: Partial<ChatSession>): StoryAutomation {
  const global = loadChatAppSettings().storyAutomation;
  const value = { ...DEFAULT_STORY_AUTOMATION, ...global, ...(session?.allowForcedOfflineStory !== undefined ? { proactive:session.allowForcedOfflineStory } : {}), ...session?.storyAutomation };
  return { proactive:value.proactive === true, arrival:value.arrival === true, intensity:["low","medium","high"].includes(value.intensity) ? value.intensity : "medium" };
}
const CONTROL = /\[(强制开启线下剧情|已见面进入剧情|反查岗)\s*[:：]\s*([^\]\r\n]{1,500})\]/g;
export function extractChatAutomation(text:string) {
  let story: {kind:"proactive"|"arrival";description:string}|undefined, reverse:"invitation"|"proactive"|undefined;
  const clean = text.replace(CONTROL, (_,kind:string,value:string)=>{
    if (kind === "反查岗") { if(value.trim()==="接受邀请")reverse="invitation";else if(value.trim()==="主动提出")reverse="proactive"; }
    else if(!story) story={kind:kind==="已见面进入剧情"?"arrival":"proactive",description:value.trim()};
    return "";
  }).replace(/\[(?:强制开启线下剧情|已见面进入剧情|反查岗)[\s\S]*$/g,"").trim();
  return {text:clean,story,reverse};
}
export function chatAutomationPrompt(session:ChatSession) {
  if(session.isGroup)return "";
  const story=resolveStoryAutomation(session),reverse=resolveReverseAutomation(session.contactId,reverseScope());
  const strength={low:"保守，仅在明确、强烈而具体的意愿或现场确认时触发。",medium:"自然推进，有明确意愿或清楚的到场证据时触发。",high:"可以更积极主动推进；情绪强烈或确实很想见面时可以自己提出见面，但不能每轮重复触发，不能虚构用户已经到场或替用户决定行为。"}[story.intensity];
  return ["【可选隐藏控制，只判断当前这轮与最近对话，不解释控制标记】",strength,
    story.proactive&&"允许按人设主动带入剧情APP。只有满足下面任一条才触发：你在本轮对话里已经答应和用户见面，并且说清了时间与地点；用户明确说自己已到现场、已在门口或已见到你，需要你出现；你的设定本身就是会主动上门、主动靠近的类型；或者当前情绪已经无法只用文字承载、必须当面。确实决定开始当前线下互动时，回复末尾输出[强制开启线下剧情:具体地点与衔接场景]。普通未来邀约、假设、回忆、引用、别人到场都不算；同一次见面不必重复输出，但在新情境下可以再次主动。",
    story.arrival&&"判断你和用户是否已经实际见面/处于同一现场。结合谁、地点、现在/过去/将来及前后文；用户说看到你到了、你确认到他门口或已进他的门，可以触发。仅出发/正在开车去、未来计划、假设、回忆、引用或别人到达不能触发。确认本次已见面后在回复末尾输出[已见面进入剧情:具体到场证据与地点]。",
    reverse.invitation&&"用户当前明确邀请你看他的手机时，按人设决定接受或拒绝。接受则在答复末尾加[反查岗:接受邀请]；拒绝不加。不要把用户拒绝/反问/引用别人邀请当成邀请。",
    reverse.proactive&&"允许你主动提出查看用户手机。只有本轮确实想现在查看时，在自己的自然话语后加[反查岗:主动提出]；泛泛讨论查岗不要触发。",
    "以上标记各最多一次，正常答复不含代码解释；未开启的能力禁止使用。不要反复使用同一次见面或已接受的手机邀请。"
  ].filter(Boolean).join("\n");
}

export function explicitPhoneInvitation(text:string) {
  return !/(?:不让|不要|不想|别看|不能|不许|拒绝|假如|如果|上次|昨天|他说|她说)/.test(text.replace(/要不要|想不想|愿不愿意/g,"")) && /(?:要不要|想不想|愿不愿意|可以|给你|让你|请你).{0,12}(?:看|查).{0,8}(?:我|我的|手机)|(?:看|查)(?:一下|看)?我的手机|我的手机.{0,10}(?:给你|随便看|随便查)|(?:要不要|想不想|请你)(?:来)?查岗|手机在这.{0,8}随便翻/.test(text);
}
export function inferReverseIntent(sessionId:string,reply:string):"invitation"|"proactive"|undefined {
  const user=[...loadChatMessages(sessionId)].reverse().find(message=>message.role==="user");
  if(/(?:不看|不想看|先不|现在不|不用了|不了|下次再看|没兴趣)/.test(reply))return;
  if(user&&explicitPhoneInvitation(user.content)&&(/(?:让我|给我|我来).{0,6}(?:看|查|翻)/.test(reply)||/^(?:好(?:的|啊|呀)?(?:[，。！!\s]|$)|可以|当然可以|行(?:啊)?(?:[，。！!\s]|$))/.test(reply)))return "invitation";
  if(/(?:我想|让我|我来).{0,5}(?:看|查|翻).{0,5}你的手机|把你的手机.{0,5}给我/.test(reply))return "proactive";
}
const LOCAL_ARRIVE = /(?:我(?:已经)?(?:到|回到?)(?:你)?(?:家|楼下|门口|这儿|这里)(?:了)?|我(?:已经)?在(?:你)?(?:家)?(?:门口|楼下|门外)(?:了)?|我(?:敲|按)(?:了)?(?:一下)?(?:门|门铃)|我上来了|我进(?:门|屋)了|我到了)/;
const LOCAL_ROLE_ARRIVE = /(?:我(?:已经)?到(?:了)?(?:你家|你楼下|你门口|你这里)|我(?:已经)?在(?:你)?(?:家门口|门口|楼下)|开门(?:吧)?[，,、\s]|我按(?:了)?门铃)/;
const LOCAL_NEGATIVE = /(?:还没|没到|别|不要|不想|不用|没空|明天|后天|下次|到时候|如果|假如|要是|昨天|上次|改天|开玩笑)/;
/** 用户自己说了重话（分手 / 去找别人）→ 直接当极端情绪，不看冷却。 */
const USER_HEAVY = /(?:我们(?:还是)?(?:分手|算了吧)|分手吧|别联系了|不想过了|你走吧|我们(?:结束|到此为止)|我(?:去|要|想)?找别人了|跟别人在一起|有别人了)/;
/**
 * 本地判断「现在该进线下剧情了」。
 * 不再指望模型自己吐隐藏标记：用户明确说自己已经到门口 / 楼下 / 敲门，
 * 或者角色这边明确说自己已经到现场，就直接起。
 */
export type StoryCue={kind:"proactive";description:string;urgent?:boolean};
export function localStoryCue(sessionId:string):StoryCue|undefined {
  const messages=loadChatMessages(sessionId).filter(m=>["user","assistant"].includes(m.role)&&!m.isRetracted&&!m.mediaData?.reversePhoneOperationId);
  const user=[...messages].reverse().find(m=>m.role==="user");
  if(user&&!LOCAL_NEGATIVE.test(user.content)&&USER_HEAVY.test(user.content)){
    return {kind:"proactive",description:`用户说了重话（原话：${user.content.slice(0,80)}）`,urgent:true};
  }
  if(user&&!LOCAL_NEGATIVE.test(user.content)&&LOCAL_ARRIVE.test(user.content)){
    return {kind:"proactive",description:`用户已经在现场（原话：${user.content.slice(0,80)}）`,urgent:true};
  }
  const last=[...messages].reverse().find(m=>m.role==="assistant");
  const near=messages.slice(-6).some(m=>/(?:找你|见你|过来|来我家|去你家|等你|开门|见面|到楼下|楼下等)/.test(m.content));
  if(last&&near&&!LOCAL_NEGATIVE.test(last.content)&&LOCAL_ROLE_ARRIVE.test(last.content)){
    return {kind:"proactive",description:`角色已经到现场（原话：${last.content.slice(0,80)}）`,urgent:true};
  }
  return;
}
const EXTREME_MOOD = /(?:好想(?:立刻|马上|现在)?(?:见你|抱你|亲你)|现在就想要你|受不了了?|快疯了|要疯了|崩溃|哭(?:了|得|着)|喝(?:多|醉)了|不想一个人(?:待着|睡)?|一个人待不住|你现在(?:能|就)?过来|你(?:能|就)?过来(?:吗|吧|好不好|陪我)|我(?:去|来)找你|你在哪(?:儿|里)?|等你(?:到|过来)|见不到你)/;
const MEDIUM_MOOD = /(?:想你|想见你|睡不着|睡不好|心情不好|心里(?:难受|空|慌)|好难受|好孤单|好寂寞|抱抱(?:我)?|想要你陪|陪陪我|别走)/;
const SOFT_MOOD = /(?:见面|孤单|寂寞|无聊|一个人|陪我|抱|亲(?:你|亲)|喜欢你|爱你|舍不得|想(?:要)?见|你有空|在干嘛|睡了吗|你睡了吗)/;
/**
 * 情绪触发的线下剧情：角色自己「上头」了就想见面，不等用户下指令。
 * 强度档位决定多容易触发：低只认极端情绪，中再加常见想念/低落，高再放宽。
 * 极端情绪标记 urgent，可以无视冷却。
 */
export function roleMoodCue(sessionId:string,intensity:"low"|"medium"|"high"="medium"):StoryCue|undefined {
  const messages=loadChatMessages(sessionId).filter(m=>["user","assistant"].includes(m.role)&&!m.isRetracted&&!m.mediaData?.reversePhoneOperationId);
  const last=[...messages].reverse().find(m=>m.role==="assistant");
  const user=[...messages].reverse().find(m=>m.role==="user");
  if(!last)return;
  if(user&&LOCAL_NEGATIVE.test(user.content))return;
  const tail=last.content.slice(-400);
  if(EXTREME_MOOD.test(tail))return {kind:"proactive",description:`角色情绪强烈（原话：${last.content.slice(0,80)}）`,urgent:true};
  if(intensity==="low")return;
  if(MEDIUM_MOOD.test(tail))return {kind:"proactive",description:`角色情绪上头（原话：${last.content.slice(0,80)}）`};
  if(intensity==="high"&&SOFT_MOOD.test(last.content.slice(-300)))return {kind:"proactive",description:`角色主动想靠近（原话：${last.content.slice(0,80)}）`};
  return;
}
export function confirmedArrival(sessionId:string):string|undefined {
  const messages=loadChatMessages(sessionId).filter(m=>["user","assistant"].includes(m.role)&&!m.isRetracted&&!m.mediaData?.reversePhoneOperationId);
  const user=[...messages].reverse().find(m=>m.role==="user"),last=[...messages].reverse().find(m=>m.role==="assistant");
  const reject=/(?:明天|后天|到时候|如果|假如|要是|昨天|上次|他说|她说|没到|还没|没看到|等你到了|等我到了)/;
  if(user&&/(?:我(?:已经)?(?:回家了|离开了|到家了|走了)|下次再见)/.test(user.content))return;
  if(user&&!reject.test(user.content)&&/(?:我(?:已经)?看(?:见|到)你(?:了|到)|你(?:已经)?到(?:我家|门口|这里|这儿)了)/.test(user.content))return user.content.slice(0,500);
  if(last&&!reject.test(last.content)&&/(?:我(?:已经)?到了.{0,10}(?:你家|你楼下|你门口)|我(?:已经)?(?:开门|推门|进门).{0,8}(?:进来|进去了|进你))/s.test(last.content)) {
    const context=messages.slice(-10,-1).some(m=>/(?:来找你|去找你|来我家|到我家|等你|给你开门|来看我)/.test(m.content));
    if(context)return last.content.slice(0,500);
  }
}
type Episode={source?:string;active?:boolean;lastDeparture?:string;at?:number};
const episodeKey=(sessionId:string)=>REVERSE_PREFIX+"story-episode:"+reverseScope().key+":"+sessionId;
/** 普通触发的冷却时间；明确指令或极端情绪（urgent）可无视。 */
export const STORY_COOLDOWN_MS=5*60*1000;
export async function claimStoryEpisode(sessionId:string,source:string,options?:{force?:boolean}) {
  let claimed=false;
  const now=Date.now();
  await kvUpdatePersisted(episodeKey(sessionId),raw=>{
    const old=readReverseJson<Episode>(raw,{});
    if(old.source===source)return raw??"{}";
    if(!options?.force&&old.at&&now-old.at<STORY_COOLDOWN_MS)return raw??"{}";
    claimed=true;return JSON.stringify({...old,source,active:true,at:now});
  });return claimed;
}
export async function releaseStoryEpisode(sessionId:string,source?:string) {
  await kvUpdatePersisted(episodeKey(sessionId),raw=>{const old=readReverseJson<Episode>(raw,{});return !source||old.source===source?JSON.stringify({...old,active:false}):raw??"{}";});
}
export async function rearmStoryAfterDeparture(sessionId:string) {
  const last=loadChatMessages(sessionId).filter(m=>m.role==="user").at(-1);
  if(last&&/(?:我(?:已经)?(?:回家了|离开了|到家了|走了)|你(?:已经)?(?:回家了|离开了|走了)|下次再见|今天先到这里)/.test(last.content))await kvUpdatePersisted(episodeKey(sessionId),raw=>{const old=readReverseJson<Episode>(raw,{});return old.lastDeparture===last.id?raw!:JSON.stringify({...old,active:false,lastDeparture:last.id});});
}
export async function createDialogueReverse(session:ChatSession,source:string,kind:"invitation"|"proactive") {
  const scope=reverseScope(),options=resolveReverseAutomation(session.contactId,scope);
  if(!options[kind]||session.isGroup)return null;
  const user=[...loadChatMessages(session.id)].reverse().find(m=>m.role==="user");
  if(kind==="invitation"&&(!user||!explicitPhoneInvitation(user.content)))return null;
  if((session.chatAccountId??null)!==scope.chatAccountId)return null;
  const sourceId=kind==="invitation"?user!.id:source;
  let accepted=false;
  await kvUpdatePersisted(REVERSE_PREFIX+"dialogue:"+scope.key+":"+session.id+":"+sourceId,raw=>{if(raw)return raw;accepted=true;return "1";});
  if(!accepted)return null;
  assertReverseScope(scope);
  const character=(await import("./character-storage")).loadCharacters().find(c=>c.id===session.contactId);
  if(!character)return null;
  const record={...createReverseSession(character,scope),origin:"dialogue" as const,accepted:true,inviteSessionId:session.id};
  await saveReverseSession(record);return record;
}
