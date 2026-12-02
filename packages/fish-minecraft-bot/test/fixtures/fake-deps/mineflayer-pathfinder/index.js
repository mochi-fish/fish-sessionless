'use strict'
// 测试用的假寻路：走到哪儿都马上到
const goal = (name) => class { constructor (...a) { this.kind = name; this.args = a } }
module.exports = {
  pathfinder (bot) {
    bot.pathfinder = { goal: null, setMovements (m) { bot.movements = m }, setGoal (g) { this.goal = g }, async goto (g) { this.goal = g } }
  },
  Movements: class { constructor (bot) { this.bot = bot } },
  goals: { GoalFollow: goal('follow'), GoalNear: goal('near'), GoalNearXZ: goal('nearxz'), GoalGetToBlock: goal('getto') },
}
