// 质量的底线：低于它就是退步了，不是说到这儿就够好。改好了就提上来。
export const FLOORS = {
  'ledger-core': {
    'zh-state': {
      dev: { history: 72, current: 51, stale: 63, negation: 100 },
      held: { history: 57, current: 53, stale: 62, negation: 100 },
      both: { history: 64, current: 52, stale: 63, negation: 100 },
    },
    locomo: {
      dev: { any: 69, frac: 64, all: 60 },
      held: { any: 69, frac: 63, all: 59 },
      both: { any: 69, frac: 64, all: 59 },
    },
    'locomo-session': {
      dev: { any: 90, frac: 86, all: 81 },
      held: { any: 91, frac: 85, all: 80 },
      both: { any: 91, frac: 85, all: 81 },
    },
    'beam-100k': {
      dev: { any: 60, frac: 43, all: 30 },
      held: { any: 66, frac: 42, all: 28 },
      both: { any: 63, frac: 42, all: 29 },
    },
  },
}
