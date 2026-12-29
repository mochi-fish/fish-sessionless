// 质量的底线：低于它就是退步了，不是说到这儿就够好。改好了就提上来。
export const FLOORS = {
  'ledger-core': {
    'zh-state': {
      dev: { history: 78, current: 55, stale: 67, bare: 44, negation: 100, unsaid: 100 },
      held: { history: 53, current: 54, stale: 59, bare: 22, negation: 100, unsaid: 100 },
      both: { history: 66, current: 55, stale: 63, bare: 33, negation: 100, unsaid: 100 },
    },
    locomo: {
      dev: { any: 69, frac: 63, all: 59 },
      held: { any: 68, frac: 63, all: 58 },
      both: { any: 68, frac: 63, all: 59 },
    },
    'locomo-session': {
      dev: { any: 90, frac: 86, all: 82 },
      held: { any: 89, frac: 84, all: 80 },
      both: { any: 90, frac: 85, all: 81 },
    },
    'beam-100k': {
      dev: { any: 57, frac: 39, all: 26 },
      held: { any: 62, frac: 38, all: 24 },
      both: { any: 60, frac: 39, all: 25 },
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
