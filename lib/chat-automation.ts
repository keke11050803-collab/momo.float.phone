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
const STORY_STRENGTH:Record<string,string> = {
  low: "你只有在非常渴望立刻见到 TA、或者对话已经发展到非见不可的时候，才开线下剧情。",
  medium: "你只要有明显的念头——想见面、想哄 TA、想给个惊喜——就可以开线下剧情。",
  high: "你随时都能开线下剧情：想 TA、想抱 TA、吵架了怕失去 TA，都算理由。",
};
export function chatAutomationPrompt(session:ChatSession) {
  if(session.isGroup)return "";
  const story=resolveStoryAutomation(session),reverse=resolveReverseAutomation(session.contactId,reverseScope());
  const strength=STORY_STRENGTH[story.intensity]??STORY_STRENGTH.medium;
  return ["【可选隐藏控制，只判断当前这轮与最近对话，不解释控制标记】",
    story.proactive&&`【自主开启线下剧情能力】${strength}决定直接进入线下剧情时，在本次回复最后额外输出且只输出一次：[强制开启线下剧情:用一句话描述见面地点、行动和衔接场景]。该标记是隐藏控制指令，不要解释标记，也不要假装用户已经同意、替用户说话或替用户决定反应。同一次见面只开一次，别重复。`,
    story.arrival&&"【已见面进入剧情能力】判断你和用户是否已经实际见面/处于同一现场，结合实际地点、时间与前后文。用户说看到你到了、你确认到他门口或已进他的门，就可以触发；只是出发、还在路上这种还没到的，不算。确认本次已见面后在回复末尾输出[已见面进入剧情:具体到场证据与地点]。",
    reverse.invitation&&"用户当前明确邀请你看他的手机时，按人设决定接受或拒绝。接受则在答复末尾加[反查岗:接受邀请]；拒绝不加。不要把用户拒绝/反问/引用别人邀请当成邀请。",
    reverse.proactive&&"允许你主动提出查看用户手机。只有本轮确实想现在查看时，在自己的自然话语后加[反查岗:主动提出]；泛泛讨论查岗不要触发。",
    "以上标记各最多一次，正常答复不含代码解释；未开启的能力禁止使用。"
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
/** 兜底：用户已经到现场 / 说了重话 / 角色自己已经到了。只当保险，正常靠提示词。 */
const HEAVY_NEG = /(?:开玩笑|说着玩|说说而已|假设|如果|假如|要是|昨天|上次|前几天|别人|他说|她说|朋友说|电影|小说|台词|剧本|歌词)/;
const HEAVY_WORD = /(?:分手|算了吧|我们完了|到此为止|别联系|再也不(?:理|找|见|联系)|不想过了|过不下去|你走吧|滚吧|别管我|不想理你|不要我了|不稀罕|拉黑|删了(?:你|我)|我走了|我不在|去找别人|找别人了|跟别人在一起|有别人了|喜欢上别人)/;
const ARRIVE_NEG = /(?:还没|没到|别|不要|不用|不想|明天|后天|下次|到时候|如果|假如|要是|昨天|上次|改天|开玩笑|等你|等我|一会儿|等下|等会|晚点|马上出发|准备出发|出发了|出门了|在路|正在去|还在|快到了|要不要)/;
const USER_ARRIVE = /(?:我(?:已经)?(?:到|回到?)(?:你)?(?:家|楼下|门口|这儿|这里)|我(?:已经)?在(?:你)?(?:家)?(?:门口|楼下|门外|外面|外边)|我(?:敲|按)(?:了)?(?:一下)?(?:门|门铃)|我上来了|我进(?:门|屋)|我在门口|我在楼下)/;
const ROLE_ARRIVE = /(?:我(?:已经)?(?:到|在)(?:你)?(?:家)?(?:门口|楼下|门外|这儿)|我按了?门铃|我敲了?门|开门吧|我进来了|我在门外|我在你门口)/;
const MOOD_NEG = /(?:开玩笑|说着玩|假设|如果|假如|要是|昨天|上次|别人|他说|她说|台词|剧本|小说|电影)/;
/**
 * 本地判断「现在该进线下剧情了」。
 * 不只等你下指令：你说到门口/说重话、或者角色自己说自己到了，都直接起。
 */
export type StoryCue={kind:"proactive";description:string;urgent?:boolean};
export function localStoryCue(sessionId:string):StoryCue|undefined {
  const messages=loadChatMessages(sessionId).filter(m=>["user","assistant"].includes(m.role)&&!m.isRetracted&&!m.mediaData?.reversePhoneOperationId);
  const user=[...messages].reverse().find(m=>m.role==="user");
  const last=[...messages].reverse().find(m=>m.role==="assistant");
  if(user&&!HEAVY_NEG.test(user.content)&&HEAVY_WORD.test(user.content)){
    return {kind:"proactive",description:`用户说了重话（原话：${user.content.slice(0,80)}）`,urgent:true};
  }
  if(user&&!ARRIVE_NEG.test(user.content)&&USER_ARRIVE.test(user.content)){
    return {kind:"proactive",description:`用户已经在现场（原话：${user.content.slice(0,80)}）`,urgent:true};
  }
  if(last&&!MOOD_NEG.test(last.content)&&!ARRIVE_NEG.test(last.content)&&ROLE_ARRIVE.test(last.content)){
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
  if(user&&MOOD_NEG.test(user.content))return;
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
