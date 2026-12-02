  // ---- 这一轮里有没有别人的话：借的是主人的号，别人引起的那一轮不替她在头顶说话、不动身体（交还身体不拦） ----
  const vrcTurnOthers = new Set()
  // 第 41 条：上一轮结束时的这两样。DSH 的「失败后继续」会在同一段历史上开一轮，头一条 user/message 是空的、
  // source.kind 'retry'：它不是 im- 来的，triggerRoles 里也没有，这一轮的记号就全丢了（群友那一轮失败、主人点继续，头顶就能说话、身体就能动）。
  // turn/end 存一份，retry 时恢复；没有存档（中间重启过、dsh-fish 换过会话）不知道失败的那一轮是谁的，按别人的轮算
  let vrcTurnSnap = null
  // 第 42 条：没有存档的 retry 不往 vrcTurnOthers 里加 'other'（那样拒绝的话会是「这一轮里有别处别人的话」）：
  // 单记一个「分不清」，照样拦，拒绝的话照第 12 条的 RETRY_BLIND_WHY 说（主人的话进来以后改说等下一轮，retryAsk）。turn/start 清掉，存进 vrcTurnSnap
  // 第 43 条：头顶聊天框、do、join 在她自己的一轮里本来就能用，结尾两条路都说（retryAskOwn：「等你自己的一轮，或者主人再说一句。」，
  // 主人说过以后「这一轮先停下；你自己的一轮，或者主人下一句来的时候再说。」）
  let vrcRetryBlind = false
  const VRC_PLACE = { qq: 'QQ 上', mc: '我的世界里', claude: 'Claude 那边', sts: '杀戮尖塔里', other: '别处' }
  const vrcOthers = () => {
    // 第 46 条：这一轮读到了 dsh-fish 递来的便条（B 站的 @、在她下面回话）：头顶聊天框、do、正在输入都按「这一轮里有别人的话」拦，
    // 拒绝的话照实说是便条（join 先看 mainTriggerRole，说的是「不是主人或你自己引起的」）
    if (mainNoteOthers) return 'dsh-fish 递来的便条里的话（B 站那边的）'
    if (foreignRead) return 'QQ 空间里别人写的东西'
    if (vrcReadOthers) return 'QQ 聊天记录里别人的话'
    if (mainOtherLines) return '群里别人的话'
    const others = [...vrcTurnOthers].filter((c) => c !== 'vrc')
    return others.length > 0 ? `${others.map((c) => VRC_PLACE[c] ?? `${c} 那边`).join('、')}别人的话` : ''
  }
