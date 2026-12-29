// 质量的底线：低于它就是退步了，不是说到这儿就够好。改好了就提上来。
export const FLOORS = {
  'ledger-core': {
    'zh-state': {
      dev: { history: 86, current: 76, stale: 76, bare: 76, negation: 100, unsaid: 100 },
      held: { history: 65, current: 59, stale: 59, bare: 56, negation: 100, unsaid: 100 },
      both: { history: 75, current: 68, stale: 68, bare: 66, negation: 100, unsaid: 100 },
    },
    locomo: {
      dev: { any: 69, frac: 63, all: 59 },
      held: { any: 68, frac: 63, all: 58 },
      both: { any: 69, frac: 63, all: 59 },
    },
    'locomo-session': {
      dev: { any: 90, frac: 86, all: 82 },
      held: { any: 89, frac: 84, all: 80 },
      both: { any: 90, frac: 85, all: 81 },
    },
    'beam-100k': {
      dev: { any: 67, frac: 50, all: 39 },
      held: { any: 69, frac: 51, all: 40 },
      both: { any: 68, frac: 50, all: 40 },
    },
    'perltqa-zh': {
      dev: { any: 90, frac: 90, all: 90 },
      held: { any: 91, frac: 91, all: 91 },
      both: { any: 90, frac: 90, all: 90 },
    },
    longmemeval: {
      dev: { any: 96, frac: 91, all: 84 },
      held: { any: 94, frac: 90, all: 85 },
      both: { any: 95, frac: 90, all: 85 },
    },
    'longmemeval-turns': {
      dev: { any: 97, frac: 92, all: 85 },
      held: { any: 96, frac: 91, all: 83 },
      both: { any: 97, frac: 91, all: 84 },
    },
  },
}
