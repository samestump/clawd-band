import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Act, Clawd, Memory, Mood, Season, TurnStats } from '../types'
import { FACTS, Q, plural } from './quips'
import type { QuipKey } from './quips'


const TPS = 10 // тиков в секунду
const WALK = 16 // ширина дорожки
const SLEEP_T = 180 * TPS // 3 минуты без дела — засыпает
const LONG_T = 90 * TPS // ход дольше 90с — жалуется
const SAY_HOLD = 6 * TPS // реплика висит 6с после того, как допечатана
const AI_EVERY = 60_000 // не чаще раза в минуту
const AI_CHANCE = 0.6 // и не после каждого ответа
const AI_SYSTEM = [
  'Ты Clawd — маленький оранжевый пиксельный персонаж, живёшь над строкой ввода в терминале Claude Code.',
  'Напиши ОДНУ короткую дружескую подколку пользователю по-русски: про то, что он попросил, и как прошёл ход.',
  'Юмор добрый и ироничный, как у приятеля-программиста. Без мата, без оскорблений, без кавычек и эмодзи.',
  'Не длиннее 45 символов. Ответь только самой фразой.',
].join(' ')

// ответ модели → одна строка для реплики, или null, если вышло не то
export function cleanLine(text: string): string | null {
  const line = (text.trim().split('\n')[0] ?? '').replace(/^[«"'„“\s-]+|[»"'“”\s]+$/g, '').trim()
  return line && line.length <= 60 ? line : null
}

export function aiAsk(prompt: string, t: TurnStats, secs: number): string {
  const facts = [
    `длился ${Math.round(secs)} с`, `правок ${t.edits}`, `файлов ${t.files}`, `команд ${t.bash}`,
    `прочитано ${t.reads}`, `ошибок ${t.fails}`, `красных тестов ${t.red}`, `помощников ${t.agents}`,
  ].join(', ')
  return `Пользователь попросил: ${prompt.slice(0, 300) || '(неизвестно)'}\nХод Claude: ${facts}.`
}

const MILESTONES = [10, 25, 50, 100, 150, 200]
const HOUR = 3600_000

export const INITIAL: Clawd = {
  t: 0, x: 0, target: 10, mood: 'idle', moodUntil: 0, busy: false, busySince: 0, sweated: false,
  lastSeen: 0, restUntil: 20, watchUntil: 0, say: '', sayAt: 0, recent: [], blinkAt: 30,
  quiet: false, ai: true, night: false, act: '', actUntil: 0, pokes: 0, pokeAt: -1e9,
  turn: { edits: 0, files: 0, paths: [], bash: 0, reads: 0, fails: 0, red: 0, agents: 0 },
  crew: [], season: '', ctx: 0, limitSaid: [],
}

export const isFestive = (d: Date) => (d.getMonth() === 11 && d.getDate() >= 20) || (d.getMonth() === 0 && d.getDate() <= 10)
const isNyEve = (d: Date) => (d.getMonth() === 11 && d.getDate() === 31) || (d.getMonth() === 0 && d.getDate() <= 2)
export const isHalloween = (d: Date) => (d.getMonth() === 9 && d.getDate() >= 24) || (d.getMonth() === 10 && d.getDate() <= 1)

// какой праздник сейчас: по дате или как выбрали в /clawd
export function seasonOf(d: Date, mode: Memory['holiday'] = 'auto'): Season {
  if (mode === 'ny' || mode === 'halloween') return mode
  if (mode === 'off') return ''
  return isFestive(d) ? 'ny' : isHalloween(d) ? 'halloween' : ''
}

// самый интересный факт хода (в конце списка FACTS — важнее)
export function turnFact(t: TurnStats, secs: number, rnd: Rnd): string | null {
  for (let i = FACTS.length - 1; i >= 0; i--) {
    const f = FACTS[i]
    if (!f || !f[0](t, secs)) continue
    const lines = f[1](t, secs)
    return lines[Math.floor(rnd() * lines.length)] ?? null
  }
  return null
}

type Rnd = () => number

const clawd = atom({ plugin: 'clawd-band', key: 'clawd' } as const, INITIAL)

const between = (rnd: Rnd, a: number, b: number) => a + Math.floor(rnd() * (b - a + 1))

function say(s: Clawd, text: string): Clawd {
  if (s.quiet) return s
  return { ...s, say: text, sayAt: s.t, recent: [text, ...s.recent].slice(0, 4) }
}

// реплика по ключу, кроме четырёх последних сказанных
function speak(s: Clawd, key: QuipKey, rnd: Rnd): Clawd {
  const all: string[] = Q[key]
  const fresh = all.filter(q => !s.recent.includes(q))
  const q = (fresh.length ? fresh : all)[Math.floor(rnd() * (fresh.length || all.length))]
  return q === undefined ? s : say(s, q)
}

const feel = (s: Clawd, mood: Mood, secs: number): Clawd => ({ ...s, mood, moodUntil: s.t + secs * TPS, act: '' })
const TEMP: Mood[] = ['happy', 'sad', 'error', 'scared', 'love', 'grumpy']
const ACTS: Exclude<Act, ''>[] = ['sit', 'squat', 'wave', 'dance', 'stretch', 'look', 'cool', 'coffee']

// следующая точка: в сторону, где больше места, минимум на 4 клетки
// шаг 4 клетки, а в широком терминале — подальше; cols — ширина дорожки
const wander = (s: Clawd, rnd: Rnd, cols: number) => {
  if (cols < 8) return between(rnd, 0, cols)
  const min = Math.min(4 + Math.floor(cols / 6), Math.floor(cols / 2))
  return s.x < cols / 2 ? between(rnd, Math.min(s.x + min, cols), cols) : between(rnd, 0, Math.max(s.x - min, 0))
}

const roams = (m: Mood) => m === 'idle' || m === 'work'
const isWalking = (s: Clawd) =>
  roams(s.mood) && s.x !== s.target && s.t >= s.restUntil && s.t >= s.watchUntil

export function step(prev: Clawd, rnd: Rnd, cols = WALK): Clawd {
  // старое состояние после перезагрузки мода могло быть без новых полей
  let s: Clawd = { ...INITIAL, ...prev, t: prev.t + 1 }
  const t = s.t
  // терминал сузился — не стоять за краем
  if (s.x > cols || s.target > cols) s = { ...s, x: Math.min(s.x, cols), target: Math.min(s.target, cols) }
  if (s.act && t >= s.actUntil) s = { ...s, act: '' }

  if (TEMP.includes(s.mood) && t >= s.moodUntil)
    s = { ...s, mood: s.busy ? 'work' : 'idle', restUntil: t + between(rnd, 10, 30) }
  if (s.mood === 'idle' && t - s.lastSeen > SLEEP_T) s = { ...s, mood: 'sleep', say: '', act: '' }
  if (s.say && t > s.sayAt + s.say.length + SAY_HOLD) s = { ...s, say: '' }
  if (t >= s.blinkAt + 2) s = { ...s, blinkAt: t + between(rnd, 20, 70) }
  if (s.busy && !s.sweated && t - s.busySince > LONG_T) s = speak({ ...s, sweated: true }, 'long', rnd)

  if (roams(s.mood) && t >= s.restUntil && t >= s.watchUntil) {
    const work = s.mood === 'work'
    if (s.x !== s.target) {
      if (t % (work ? 1 : 3) === 0) s = { ...s, x: s.x + Math.sign(s.target - s.x) }
    } else {
      s = { ...s, target: wander(s, rnd, cols), restUntil: t + (work ? between(rnd, 5, 20) : between(rnd, 40, 120)) }
      if (!work && rnd() < 0.4) {
        // остановился и занялся чем-нибудь
        const act = ACTS[Math.floor(rnd() * ACTS.length)] ?? 'sit'
        const until = t + between(rnd, 40, 90)
        s = { ...s, act, actUntil: until, restUntil: until }
        if (!s.say && rnd() < 0.5) s = speak(s, act, rnd)
      } else if (!s.say && rnd() < (work ? 0.3 : 0.6))
        s = speak(s, work ? 'work' : s.season && rnd() < 0.4 ? (s.season === 'ny' ? 'newyear' : 'halloween') : s.night && rnd() < 0.5 ? 'night' : 'idle', rnd)
    }
  }
  return s
}

export type Signal = 'start' | 'answer' | 'aborted' | 'error' | 'typing' | 'pet'

export function react(prev: Clawd, sig: Signal, rnd: Rnd, cols = WALK): Clawd {
  const t = prev.t
  const s: Clawd = { ...INITIAL, ...prev, lastSeen: t, act: '' }
  const asleep = prev.mood === 'sleep'
  switch (sig) {
    case 'start': {
      const w: Clawd = {
        ...s, busy: true, busySince: t, sweated: false, restUntil: t, watchUntil: 0, target: wander(s, rnd, cols),
        turn: INITIAL.turn,
        mood: TEMP.includes(s.mood) ? s.mood : 'work',
      }
      if (asleep) return speak(w, 'wake', rnd)
      return w.say && t - w.sayAt < 30 ? w : speak(w, 'work', rnd) // свежую реплику на промпт не перебиваем
    }
    case 'answer': {
      // по итогам хода подкалывает фактами, если было что считать
      const h = feel({ ...s, busy: false }, 'happy', 5)
      const fact = turnFact(s.turn, (t - s.busySince) / TPS, rnd)
      return fact && rnd() < 0.8 ? say(h, fact) : speak(h, 'happy', rnd)
    }
    case 'aborted':
      return speak(feel({ ...s, busy: false }, 'sad', 7), 'sad', rnd)
    case 'error':
      return speak(feel({ ...s, busy: false }, 'error', 7), 'error', rnd)
    case 'typing': {
      const w: Clawd = { ...s, watchUntil: t + 20 }
      return asleep ? speak({ ...w, mood: 'idle' }, 'wake', rnd) : w
    }
    case 'pet':
      return speak(feel(s, 'love', 4), 'love', rnd)
  }
}

// тычок мышкой (или Enter по Clawd): вздрагивает, потом злится, потом уходит
export function poke(prev: Clawd, rnd: Rnd, cols = WALK): Clawd {
  const t = prev.t
  const s: Clawd = { ...INITIAL, ...prev, lastSeen: t, act: '' }
  const pokes = t - s.pokeAt < 3 * TPS ? s.pokes + 1 : 1
  const p: Clawd = { ...s, pokes, pokeAt: t }
  if (prev.mood === 'sleep') return speak(feel(p, 'scared', 2), 'wake', rnd)
  if (pokes >= 6) {
    const far = p.x < cols / 2 ? cols : 0
    return speak({ ...feel(p, 'grumpy', 2), pokes: 0, target: far, restUntil: t }, 'flee', rnd)
  }
  if (pokes >= 3) return speak(feel(p, 'grumpy', 2), 'annoyed', rnd)
  return speak(feel(p, 'scared', 1), 'poke', rnd)
}

export type ToolKind =
  | 'read' | 'search' | 'edit' | 'bash' | 'web' | 'agent' | 'danger' | 'tests' | 'commit' | 'push'

const TOOL_KIND: Record<string, ToolKind> = {
  Read: 'read', Grep: 'search', Glob: 'search', Edit: 'edit', Write: 'edit', MultiEdit: 'edit',
  NotebookEdit: 'edit', WebFetch: 'web', WebSearch: 'web', Agent: 'agent', Task: 'agent',
}
const DANGER = /\brm\s+-\w*(rf|fr)|--force\b|\bpush\s+-f\b|reset\s+--hard|\bmkfs|\bdd\s+if=|drop\s+(table|database)|chmod\s+-R\s+777/i
const TESTS = /\b(npm|pnpm|yarn|bun)\s+(run\s+)?test|\bpytest\b|cargo\s+test|go\s+test|\bvitest\b|\bjest\b|plugin\s+test/

export function classify(tool: string, command = ''): ToolKind | null {
  if (tool !== 'Bash') return TOOL_KIND[tool] ?? null
  if (DANGER.test(command)) return 'danger'
  if (TESTS.test(command)) return 'tests'
  if (/\bgit\s+commit\b/.test(command)) return 'commit'
  if (/\bgit\s+push\b/.test(command)) return 'push'
  return 'bash'
}

const BASH_KINDS: ToolKind[] = ['bash', 'danger', 'tests', 'commit', 'push']

function count(t: TurnStats, kind: ToolKind, path: string): TurnStats {
  const paths = kind === 'edit' && path && !t.paths.includes(path) ? [...t.paths, path] : t.paths
  return {
    ...t, paths, files: paths.length,
    edits: t.edits + (kind === 'edit' ? 1 : 0),
    reads: t.reads + (kind === 'read' || kind === 'search' ? 1 : 0),
    bash: t.bash + (BASH_KINDS.includes(kind) ? 1 : 0),
    agents: t.agents + (kind === 'agent' ? 1 : 0),
  }
}

export function toolStart(prev: Clawd, kind: ToolKind, rnd: Rnd, path = '', onMain = false): Clawd {
  const s: Clawd = { ...INITIAL, ...prev, lastSeen: prev.t, turn: count({ ...INITIAL.turn, ...prev.turn }, kind, path) }
  if (kind === 'danger') return speak(feel(s, 'scared', 3), 'scared', rnd)
  if (kind === 'commit' && onMain) return speak(feel(s, 'scared', 2), 'commitMain', rnd)
  if (kind === 'tests' || kind === 'commit' || kind === 'push') return speak(s, kind, rnd)
  return !s.say && rnd() < 0.25 ? speak(s, kind, rnd) : s
}

export function toolEnd(prev: Clawd, kind: ToolKind, failed: boolean, rnd: Rnd): Clawd {
  const s0: Clawd = { ...INITIAL, ...prev }
  const turn = { ...INITIAL.turn, ...s0.turn }
  const s: Clawd = {
    ...s0,
    turn: { ...turn, fails: turn.fails + (failed ? 1 : 0), red: turn.red + (kind === 'tests' && failed ? 1 : 0) },
  }
  if (kind === 'tests')
    return failed ? speak(feel(s, 'error', 3), 'testsRed', rnd) : speak(feel(s, 'happy', 3), 'testsGreen', rnd)
  return failed && rnd() < 0.5 ? speak(feel(s, 'error', 2), 'oops', rnd) : s
}

// помощник живёт от начала до конца хода субагента, а не до возврата вызова Agent:
// фоновый субагент возвращает вызов сразу, а работает ещё долго
export function agentStart(prev: Clawd, id: string, rnd: Rnd): Clawd {
  const s: Clawd = { ...INITIAL, ...prev }
  if (s.crew.includes(id)) return s
  const n: Clawd = { ...s, crew: [...s.crew, id], lastSeen: s.t }
  return s.crew.length ? n : speak(n, 'buddyHi', rnd)
}

export function agentEnd(prev: Clawd, id: string, rnd: Rnd): Clawd {
  const s: Clawd = { ...INITIAL, ...prev }
  if (!s.crew.includes(id)) return s
  const n: Clawd = { ...s, crew: s.crew.filter(c => c !== id) }
  return n.crew.length === 0 && rnd() < 0.5 ? speak(n, 'buddyBye', rnd) : n
}

const DAY = 24 * HOUR

export const fmtDur = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000))
  const h = Math.floor(m / 60)
  return h ? (m % 60 ? `${h} ч ${m % 60} мин` : `${h} ч`) : `${m} мин`
}

// реплика с подстановками {p}, {t}, {r}, {d}
function sayFrom(s: Clawd, key: QuipKey, rnd: Rnd, vars: Record<string, string>): Clawd {
  const lines: string[] = Q[key]
  const line = lines[Math.floor(rnd() * lines.length)]
  return line ? say(s, line.replace(/\{(\w)\}/g, (_, k: string) => vars[k] ?? '')) : s
}

export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

// лимиты: подкалывает, если сжёг быстро (темп ≥ 40%/ч — всё уйдёт меньше чем за 2,5 ч),
// и на 80/95% пятичасового и 70/90% недельного окна; каждый порог окна — один раз
export function limitNote(prev: Clawd, limits: readonly Limit[], now: number, rnd: Rnd): Clawd {
  const s: Clawd = { ...INITIAL, ...prev }
  const mark = (k: string): Clawd => ({ ...s, limitSaid: [k, ...s.limitSaid].slice(0, 12) })
  const five = limits.find(l => l.kind === 'five_hour')
  if (five) {
    const p = five.percentUsed
    const level = p >= 95 ? 95 : p >= 80 ? 80 : p >= 50 ? 50 : 0
    const k = `5h:${five.resetsAt ?? ''}:${level}`
    if (level && !s.limitSaid.includes(k)) {
      const reset = five.resetsAt ? Date.parse(five.resetsAt) : NaN
      const left = Number.isNaN(reset) ? null : Math.max(0, reset - now)
      const spent = left === null ? null : Math.max(60_000, 5 * HOUR - left)
      const fast = spent !== null && p / (spent / HOUR) >= 40
      const vars = { p: String(Math.round(p)), t: spent ? fmtDur(spent) : '', r: left !== null ? fmtDur(left) : 'пару часов' }
      const key: QuipKey | null = fast ? 'limitFast' : level === 95 ? 'limit95' : level === 80 ? 'limit80' : null
      const m = mark(k)
      return key ? sayFrom(level === 95 ? feel(m, 'scared', 3) : m, key, rnd, vars) : m
    }
  }
  const week = limits.find(l => l.kind === 'seven_day')
  if (week) {
    const p = week.percentUsed
    const level = p >= 90 ? 90 : p >= 70 ? 70 : 0
    const k = `7d:${week.resetsAt ?? ''}:${level}`
    if (level && !s.limitSaid.includes(k)) return sayFrom(mark(k), 'limitWeek', rnd, { p: String(Math.round(p)) })
  }
  return s
}

// ближайшая дата продления (полночь, местное время); день 31 в коротком месяце — последний день
export function nextRenewal(renew: { day: number; month?: number }, now: number): Date {
  const d = new Date(now)
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const at = (y: number, m: number) => new Date(y, m, Math.min(renew.day, new Date(y, m + 1, 0).getDate()))
  if (renew.month !== undefined) {
    const c = at(today.getFullYear(), renew.month)
    return c < today ? at(today.getFullYear() + 1, renew.month) : c
  }
  const c = at(today.getFullYear(), today.getMonth())
  return c < today ? at(today.getFullYear(), today.getMonth() + 1) : c
}

// напоминание о продлении: за 7, 3, 1 день и в день оплаты, каждое один раз
export function renewNote(renew: { day: number; month?: number }, said: string | undefined, now: number) {
  const due = nextRenewal(renew, now)
  const d = new Date(now)
  const days = Math.round((due.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / DAY)
  const thr = days === 0 ? 0 : days === 1 ? 1 : days <= 3 ? 3 : days <= 7 ? 7 : null
  if (thr === null) return null
  const mark = `${dayKey(due.getTime())}:${thr}`
  if (said === mark) return null
  const key: QuipKey = thr === 0 ? 'renew0' : thr === 1 ? 'renew1' : thr === 3 ? 'renew3' : 'renew7'
  return { key, mark, d: `${days} ${plural(days, 'день', 'дня', 'дней')}` }
}

export const sayRenew = (s: Clawd, key: QuipKey, d: string, rnd: Rnd) => sayFrom({ ...INITIAL, ...s }, key, rnd, { d })

const CTX_LEVELS = [90, 75, 50]

// после хода: контекст перевалил за новый порог — жалуется; сжали — радуется
export function contextNote(prev: Clawd, pct: number, rnd: Rnd): Clawd {
  const s: Clawd = { ...INITIAL, ...prev }
  const level = CTX_LEVELS.find(l => pct >= l) ?? 0
  if (level < s.ctx) {
    const n: Clawd = { ...s, ctx: level }
    return s.ctx >= 75 && pct < 30 ? speak(n, 'ctxFresh', rnd) : n
  }
  if (level === s.ctx) return s
  const key: QuipKey = level === 90 ? 'ctx90' : level === 75 ? 'ctx75' : 'ctx50'
  const lines: string[] = Q[key]
  const line = (lines[Math.floor(rnd() * lines.length)] ?? '').replace('{p}', String(Math.round(pct)))
  const n: Clawd = { ...(level === 90 ? feel(s, 'scared', 3) : s), ctx: level }
  return line ? say(n, line) : n
}

export function promptKey(text: string): QuipKey | null {
  const t = text.trim().toLowerCase()
  if (!t || t.startsWith('/')) return null
  if (/спасибо|спс|благодарю|thank/.test(t)) return 'thanks'
  if (/сделай красиво|make it (pretty|beautiful|nice)/.test(t)) return 'pretty'
  if (/не работает|сломал|doesn'?t work|broken/.test(t)) return 'broken'
  if (/ещё раз|еще раз|снова|again/.test(t)) return 'again'
  if (/почини|исправь|\bfix\b/.test(t)) return 'fix'
  if (t.length <= 5) return 'short'
  return null
}

export function onPrompt(prev: Clawd, text: string, milestone: string | null, rnd: Rnd): Clawd {
  const s: Clawd = { ...INITIAL, ...prev, lastSeen: prev.t, watchUntil: 0 }
  if (milestone) return say(s, milestone)
  const key = promptKey(text)
  if (!key) return s
  return key === 'thanks' ? speak(feel(s, 'love', 4), 'thanks', rnd) : speak(s, key, rnd)
}

export function greetKey(gapMs: number | null, hour: number): QuipKey | null {
  if (gapMs === null) return 'hello'
  if (gapMs > 72 * HOUR) return 'missed'
  if (gapMs < 8 * HOUR) return null
  return hour < 5 ? 'nightGreet' : hour < 12 ? 'morning' : hour < 18 ? 'day' : 'evening'
}

const dayKey = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}
const freshMemory = (now: number): Memory =>
  ({ firstSeenAt: now, lastSeenAt: now, day: dayKey(now), today: 0, total: 0, pets: 0, quiet: false, ai: true })

// Позы собраны из тех же блоков, что и логотип Claude Code: ' ▐▛███▜▌ ' / '▝▜█████▛▘' / '  ▘▘ ▝▝  '
const EYES = {
  front: '▛███▜',
  cool: '▛▀▀▀▜',
  grumpy: '▄███▄',
  left: '▜███▜',
  right: '▛███▛',
  shut: '█████',
  joy: '▙███▟',
  wide: '▀███▀',
  dizzy: '▜███▛',
}

const SPRITE = 9
const SIDE = 4
const BLANK = ' '.repeat(SPRITE)
const LEGS = '  ▘▘ ▝▝  '
const STEP = '  ▝▘▝▘   '
// руки: левая половина головы, правая, туловище
const ARMS = {
  down: [' ▐', '▌ ', '▝▜█████▛▘'],
  up: ['▗▟', '▙▖', ' ▜█████▛ '],
  left: ['▗▟', '▌ ', ' ▜█████▛▘'],
  right: [' ▐', '▙▖', '▝▜█████▛ '],
} as const
const MARK: Partial<Record<Mood, string>> = { love: '<3', happy: '*', scared: '!!', error: '!', sad: '..', grumpy: '#' }

// шапки над головой: новогодняя (красная, белый помпон в последней клетке) и ведьмина
export const HATS = { ny: '  ▄███▀▀●', halloween: ' ▂▄▟█▙▄▂ ' } as const
export const HAT = HATS.ny
// помощник-субагент: маленький Clawd на две нижние строки
const MINI = 5

// кадр: строки спрайта (3, с шапкой 4), колонка справа и где голова/туловище
export function pose(s: Clawd, walking: boolean, hat: Season = '') {
  const { t, mood, act } = s
  const blink = t >= s.blinkAt && t < s.blinkAt + 2
  let eyes =
    mood === 'sleep' || blink ? EYES.shut
    : mood === 'scared' ? EYES.wide
    : mood === 'error' ? EYES.dizzy
    : mood === 'grumpy' ? EYES.grumpy
    : mood === 'happy' || mood === 'love' ? EYES.joy
    : walking ? (s.target < s.x ? EYES.left : EYES.right)
    : EYES.front
  let arms: keyof typeof ARMS = mood === 'happy' || mood === 'love' ? 'up' : 'down'
  let sitting = mood === 'sleep'
  let legs = walking && Math.floor(t / (mood === 'work' ? 1 : 3)) % 2 ? STEP : LEGS
  let mark = ''
  let cup = ''
  const beat = (n: number) => Math.floor(t / n) % 2 === 1
  switch (act) {
    case 'sit': sitting = true; break
    case 'squat': sitting = beat(6); break
    case 'wave': arms = beat(3) ? 'left' : 'down'; break
    case 'dance': arms = beat(4) ? 'left' : 'right'; legs = beat(4) ? STEP : LEGS; mark = '~'; break
    case 'stretch': arms = 'up'; eyes = EYES.shut; break
    case 'look': if (!blink) eyes = beat(10) ? EYES.left : EYES.right; break
    case 'cool': if (!blink) eyes = EYES.cool; break
    case 'coffee': mark = beat(4) ? ' ~' : '~'; cup = 'c[_]'; break
    case '': break
  }
  if (!mark) mark = mood === 'sleep' ? 'zZz'.slice(0, 1 + (Math.floor(t / 8) % 3)) : MARK[mood] ?? ''
  const [hl, hr, body] = ARMS[arms]
  const head = hl + eyes + hr
  const top = hat ? [HATS[hat], head] : [head]
  const rows = sitting ? [BLANK, ...top, body] : [...top, body, legs]
  const headRow = rows.indexOf(head)
  const side = rows.map((_, i) => (i === headRow ? mark : i === headRow + 1 ? cup : '').padEnd(SIDE))
  return { rows, side, headRow, hatRow: hat ? headRow - 1 : -1 }
}

// помощники: строки той же высоты, что спрайт; смотрят на Clawd (side — с какой они стороны)
export function buddies(n: number, height: number, t: number, side: 'L' | 'R'): string[] {
  const eyes = side === 'R' ? '▐▜█▜▌' : '▐▛█▛▌'
  const legs = (i: number) => (Math.floor(t / 4 + i) % 2 ? ' ▘ ▝ ' : ' ▝ ▘ ')
  return Array.from({ length: height }, (_, row) =>
    Array.from({ length: n }, (_, i) =>
      row === height - 2 ? eyes : row === height - 1 ? legs(i) : ' '.repeat(MINI)).join(' ') + ' ')
}

// снег: у каждой колонки своя фаза, хлопья ползут вниз раз в полсекунды
// летучие мыши: летят влево и машут крыльями (^ / v)
export function bats(len: number, row: number, t: number, from: number): string {
  let out = ''
  for (let j = 0; j < len; j++) {
    let h = Math.imul((from + j + Math.floor(t / 3)) ^ Math.imul(row + 1, 0x27d4eb2d), 0x85ebca6b)
    h = (h ^ (h >>> 15)) >>> 0
    out += h % 97 === 0 ? (Math.floor(t / 2) % 2 ? 'v' : '^') : ' '
  }
  return out
}

export function snow(len: number, row: number, t: number, from: number): string {
  let out = ''
  for (let j = 0; j < len; j++) {
    let h = Math.imul((from + j) ^ 0x9e3779b9, 0x85ebca6b)
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
    h = (h ^ (h >>> 16)) >>> 0
    const falling = h % 11 === 0 && (Math.floor(h / 11) + Math.floor(t / 5)) % 7 === row
    out += falling ? ((h >> 8) % 3 === 0 ? '*' : '·') : ' '
  }
  return out
}

export const isMainHead = (head: unknown) => typeof head === 'string' && /refs\/heads\/(main|master)\s*$/.test(head)

export const register: Register = on => {
  let typingAt = -1e9
  let lastPrompt = '' // для шуток Haiku: что просили в последний раз
  let aiAt = -1e15
  let cols = WALK // ширина дорожки; её знает только отрисовка, шаги берут отсюда

  on('session.start', async ($, e, next) => {
    const now = await $.clock.now()
    const stored = (await $.store.get('memory')) as Memory | undefined
    const mem = stored ?? freshMemory(now)
    const date = new Date(now)
    const hour = date.getHours()
    const season = seasonOf(date, mem.holiday)
    const base = greetKey(stored ? now - stored.lastSeenAt : null, hour)
    // в праздники здоровается по-праздничному
    const special: QuipKey =
      season === 'ny' ? (isNyEve(date) ? 'nyEve' : 'nyGreet')
      : date.getMonth() === 9 && date.getDate() === 31 ? 'hwNight' : 'hwGreet'
    const key: QuipKey | null =
      base && season ? (base === 'hello' || Math.random() < 0.4 ? base : special) : base
    await update($, clawd, s => {
      const n: Clawd = { ...INITIAL, ...s, quiet: mem.quiet, ai: mem.ai ?? true, night: hour < 5, season }
      return key ? speak(n, key, Math.random) : n
    })
    // напоминание о продлении подписки важнее приветствия
    const rn = mem.renew ? renewNote(mem.renew, mem.renewSaid, now) : null
    if (rn) await update($, clawd, s => sayRenew(s, rn.key, rn.d, Math.random))
    await $.store.set('memory', { ...mem, lastSeenAt: now, renewSaid: rn ? rn.mark : mem.renewSaid })

    $.command.register({
      name: 'clawd',
      description: 'Погладить Clawd. «тихо»/«говори», «ии» — Haiku, «ёлка»/«хэллоуин»/«праздники», «память»',
      argumentHint: '[тихо|говори|ии|ёлка|хэллоуин|праздники|подписка|память]',
      immediate: true,
    })
    $.clock.every(1000 / TPS, () => update($, clawd, s => step(s, Math.random, cols)))
    return next(e)
  })

  // только главный цикл: ходы субагентов Clawd не замечает
  on('turn.start', async ($, e, next) => {
    const id = e.agentId
    await update($, clawd, s => (id === undefined ? react(s, 'start', Math.random, cols) : agentStart(s, id, Math.random)))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      const sig: Signal = e.reason === 'answer' ? 'answer' : e.reason === 'aborted' ? 'aborted' : 'error'
      const before: Clawd = { ...INITIAL, ...(await read($, clawd)) }
      const reacted = await update($, clawd, s => react(s, sig, Math.random))
      // контекст и лимиты — бесплатно, без разбивки
      const now = await $.clock.now()
      const usage = await $.session.usage().catch(() => null)
      const c = usage?.context
      const pct = c ? (c.percent ?? ((c.tokens ?? 0) / Math.max(1, c.window)) * 100) : 0
      await update($, clawd, s => contextNote(s, pct, Math.random))
      const after = await update($, clawd, s => limitNote(s, usage?.rateLimits ?? [], now, Math.random))
      const ctxSpoke = after.say !== reacted.say
      // иногда вместо заготовки — шутка от Haiku; ответ не ждём, реплика подменится, когда придёт
      if (sig === 'answer' && !ctxSpoke && before.ai && !before.quiet && now - aiAt > AI_EVERY && Math.random() < AI_CHANCE) {
        aiAt = now
        const prompt = aiAsk(lastPrompt, { ...INITIAL.turn, ...before.turn }, (before.t - before.busySince) / TPS)
        void $.model
          .complete({ model: 'haiku', system: AI_SYSTEM, prompt, maxTokens: 60, effort: 'low', timeoutMs: 8000 })
          .then(r => {
            const line = r.isAnswered ? cleanLine(r.text) : null
            return line ? update($, clawd, s => say(s, line)) : undefined
          })
          .catch(() => undefined)
      }
    } else {
      const id = e.agentId
      await update($, clawd, s => agentEnd(s, id, Math.random))
    }
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const kind = e.agentId === undefined ? classify(e.tool, e.tool === 'Bash' ? e.command : '') : null
    if (!kind) return next(e)
    const path = 'file_path' in e && typeof e.file_path === 'string' ? e.file_path : ''
    let onMain = false
    // коммит прямо в main/master? Ветку берём из .git/HEAD; не вышло — считаем, что нет
    if (kind === 'commit') {
      try {
        const root = (await $.session.repo())?.root
        onMain = !!root && isMainHead(await $.fs.read(`${root}/.git/HEAD`))
      } catch {}
    }
    await update($, clawd, s => toolStart(s, kind, Math.random, path, onMain)).catch(() => undefined)
    const r = await next(e)
    const failed = r.isError === true || r.deny !== undefined
    await update($, clawd, s => toolEnd(s, kind, failed, Math.random)).catch(() => undefined)
    return r
  })

  on('prompt.submit', async ($, e, next) => {
    const now = await $.clock.now()
    const stored = ((await $.store.get('memory')) as Memory | undefined) ?? freshMemory(now)
    const day = dayKey(now)
    const counts = !e.text.trim().startsWith('/')
    if (counts) lastPrompt = e.text.trim()
    // shortcut: счётчик без ifVersion, в двух сессиях сразу может потерять промпт — для шутки неважно
    const mem: Memory = {
      ...stored, lastSeenAt: now, day,
      today: (stored.day === day ? stored.today : 0) + (counts ? 1 : 0),
      total: stored.total + (counts ? 1 : 0),
    }
    const rn = mem.renew ? renewNote(mem.renew, mem.renewSaid, now) : null
    await $.store.set('memory', rn ? { ...mem, renewSaid: rn.mark } : mem)
    const milestone = counts && MILESTONES.includes(mem.today) ? `это уже ${mem.today}-й промпт за сегодня` : null
    await update($, clawd, s => ({ ...onPrompt(s, e.text, milestone, Math.random), night: new Date(now).getHours() < 5, season: seasonOf(new Date(now), stored.holiday) }))
    if (rn) await update($, clawd, s => sayRenew(s, rn.key, rn.d, Math.random))
    return next(e)
  })

  // пока ты печатаешь, Clawd останавливается и смотрит; не чаще раза в секунду
  on('prompt.edit', ($, e, next) => {
    const now = performance.now()
    if (now - typingAt > 1000) {
      typingAt = now
      void update($, clawd, s => react(s, 'typing', Math.random)).catch(() => undefined)
    }
    return next(e)
  })

  on('command.run', { command: 'clawd' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    const now = await $.clock.now()
    const mem = ((await $.store.get('memory')) as Memory | undefined) ?? freshMemory(now)
    if (/^(тихо|quiet|mute|говори|loud|unmute)$/.test(arg)) {
      const quiet = /^(тихо|quiet|mute)$/.test(arg)
      await $.store.set('memory', { ...mem, quiet })
      await update($, clawd, s => ({ ...INITIAL, ...s, quiet, say: '' }))
      return { text: quiet ? 'Clawd молчит, но гуляет. «/clawd говори» — вернуть реплики' : 'Clawd снова болтает' }
    }
    if (/^(ёлка|елка|хэллоуин|хеллоуин|праздники)$/.test(arg)) {
      const was = mem.holiday ?? 'auto'
      const want = arg === 'праздники' ? (was === 'off' ? 'auto' : 'off') : arg.startsWith('х') ? 'halloween' : 'ny'
      const holiday = arg === 'праздники' ? want : was === want ? 'auto' : want // повторно — обратно по календарю
      await $.store.set('memory', { ...mem, holiday })
      await update($, clawd, s => ({ ...INITIAL, ...s, season: seasonOf(new Date(now), holiday) }))
      const text = { auto: 'праздники снова по календарю', off: 'праздники выключены', ny: 'новогодний режим включён', halloween: 'хэллоуин включён' }
      return { text: `Clawd: ${text[holiday]}` }
    }
    const sub = /^подписка(?:\s+(.+))?$/.exec(arg)
    if (sub) {
      const v = sub[1]?.trim() ?? ''
      const when = (r: { day: number; month?: number }) =>
        `${r.month === undefined ? `${r.day}-го числа каждый месяц` : `${r.day}.${String(r.month + 1).padStart(2, '0')} каждый год`}, ближайшее — ${nextRenewal(r, now).toLocaleDateString('ru-RU')}`
      if (!v)
        return { text: mem.renew ? `Продление: ${when(mem.renew)}` : 'Когда продление? /clawd подписка 15 — каждый месяц, /clawd подписка 15.01 — раз в год' }
      if (/^(выкл|нет|off)$/.test(v)) {
        await $.store.set('memory', { ...mem, renew: undefined, renewSaid: undefined })
        return { text: 'Clawd больше не напоминает о подписке' }
      }
      const m = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(v)
      const day = Number(m?.[1])
      const month = m?.[2] === undefined ? undefined : Number(m[2]) - 1
      if (!m || day < 1 || day > 31 || (month !== undefined && (month < 0 || month > 11)))
        return { text: 'Не понял дату. Пример: /clawd подписка 15 или /clawd подписка 15.01' }
      const renew = month === undefined ? { day } : { day, month }
      await $.store.set('memory', { ...mem, renew, renewSaid: undefined })
      return { text: `Запомнил: продление ${when(renew)}. Напомню за неделю, за 3 дня, накануне и в день оплаты` }
    }
    if (/^(ии|ai)$/.test(arg)) {
      const ai = !(mem.ai ?? true)
      await $.store.set('memory', { ...mem, ai })
      await update($, clawd, s => ({ ...INITIAL, ...s, ai }))
      return { text: ai ? 'Шутки от Haiku включены: изредка, после ответа' : 'Шутки от Haiku выключены, только заготовки' }
    }
    if (/^(память|stats|стата)$/.test(arg)) {
      const since = new Date(mem.firstSeenAt).toLocaleDateString('ru-RU')
      return { text: `Clawd помнит: сегодня промптов ${mem.today}, всего ${mem.total}, гладили ${mem.pets} раз, знакомы с ${since}` }
    }
    if (arg && !/^(pet|погладить)$/.test(arg)) return { text: 'Использование: /clawd [тихо|говори|ии|ёлка|хэллоуин|праздники|подписка|память]' }
    const pets = mem.pets + 1
    await $.store.set('memory', { ...mem, pets })
    await update($, clawd, s => react(s, 'pet', Math.random))
    return { text: `Clawd доволен (гладили ${pets} раз)` }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const avail = e.props.bodyColumns - 1 // колонка слева — под полоску фокуса кнопки
    // совсем тесно — сворачивается и не мешает
    if (e.props.hasSurvey || e.props.maxRows < 3 || avail < SPRITE + SIDE + 1) return next(e)
    cols = avail - SPRITE - SIDE - 1 // 0 — стоит на месте
    const s: Clawd = { ...INITIAL, ...(await read($, clawd)) }
    const x = Math.min(s.x, cols)
    const walking = isWalking(s)
    const { rows, side, headRow, hatRow } = pose(s, walking, e.props.maxRows >= 4 ? s.season : '')
    const bodyRow = headRow + 1
    const { Box, Text, Button } = $.ui.resolve(e)

    // помощники идут следом: сзади по ходу, а если там тесно — с другой стороны
    let n = Math.min(s.crew.length, 3)
    const behind: 'L' | 'R' = walking && s.target > s.x ? 'L' : 'R'
    const room = (w: 'L' | 'R') => (w === 'L' ? x : cols - x)
    while (n > 0 && n * (MINI + 1) > room(behind) && n * (MINI + 1) > room(behind === 'L' ? 'R' : 'L')) n--
    const bSide: 'L' | 'R' = n * (MINI + 1) <= room(behind) ? behind : behind === 'L' ? 'R' : 'L'
    const crew = n ? buddies(n, rows.length, s.t, bSide) : rows.map(() => '')
    const crewW = crew[0]?.length ?? 0

    // реплика печатается по букве с той стороны, где больше места; не влезает — молчит
    const bubble = s.say ? '💬 ' + s.say.slice(0, s.t - s.sayAt).padEnd(s.say.length) + ' ' : ''
    const free = (w: 'L' | 'R') => room(w) - (n && bSide === w ? crewW : 0)
    const order: ('L' | 'R')[] = x > cols / 2 ? ['L', 'R'] : ['R', 'L']
    const where = bubble ? order.find(w => bubble.length <= free(w)) : undefined

    const flakes = (len: number, row: number, from: number) =>
      s.season === 'ny' ? snow(len, row, s.t, from) : s.season === 'halloween' ? bats(len, row, s.t, from) : ' '.repeat(len)
    const left = rows.map((_, i) => {
      const items = (i === bodyRow && where === 'L' ? bubble : '') + (bSide === 'L' ? crew[i] ?? '' : '')
      return flakes(x + 1 - items.length, i, 0) + items
    })
    const right = rows.map((_, i) => {
      const items = (bSide === 'R' ? crew[i] ?? '' : '') + (i === bodyRow && where === 'R' ? bubble : '')
      const rest = Math.max(0, cols - x - items.length - 1)
      return (side[i] ?? '') + items + flakes(rest, i, x + SPRITE + SIDE + 2 + items.length)
    })

    return (
      <Box mono>
        <Box flexDirection="column">
          {left.map((l, i) => <Text key={'l' + i} dimColor>{l}</Text>)}
        </Box>
        <Button key="clawd" plain label="Clawd" onPress={() => update($, clawd, st => poke(st, Math.random, cols))}>
          <Box flexDirection="column">
            {rows.map((r, i) =>
              i === hatRow
                ? s.season === 'ny'
                  ? <Text key={'c' + i} color="#d42426">{r.slice(0, -1)}<Text color="#ffffff">{r.slice(-1)}</Text></Text>
                  : <Text key={'c' + i} color="#8e44ad">{r}</Text>
                : <Text key={'c' + i} color="claude">{r}</Text>)}
          </Box>
        </Button>
        <Box flexDirection="column">
          {right.map((r, i) => <Text key={'r' + i} dimColor>{r}</Text>)}
        </Box>
      </Box>
    )
  })
}
