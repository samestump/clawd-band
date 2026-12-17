export type Mood = 'idle' | 'work' | 'happy' | 'sad' | 'error' | 'sleep' | 'scared' | 'love' | 'grumpy'

// чем Clawd занят, пока стоит
export type Act = '' | 'sit' | 'squat' | 'wave' | 'dance' | 'stretch' | 'look' | 'cool' | 'coffee'

// что Clawd насчитал за текущий ход Claude
export type TurnStats = {
  edits: number
  files: number
  paths: string[] // какие файлы правились (для files)
  bash: number
  reads: number
  fails: number
  red: number // упавшие прогоны тестов
  agents: number
}

// праздничный режим: '' — обычные дни
export type Season = '' | 'ny' | 'halloween'

export type Clawd = {
  t: number // тики с начала сессии
  x: number // 0..ширина дорожки (зависит от терминала)
  target: number // куда идёт
  mood: Mood
  moodUntil: number // тик, когда временное настроение пройдёт
  busy: boolean // идёт ход Claude
  busySince: number
  sweated: boolean // уже пожаловался на долгий ход
  lastSeen: number // тик последней активности (для засыпания)
  restUntil: number // до этого тика стоит на месте
  watchUntil: number // смотрит, как ты печатаешь
  say: string // текущая реплика, '' — молчит
  sayAt: number // тик, с которого печатается реплика
  recent: string[] // последние реплики, чтобы не повторяться
  blinkAt: number // тик следующего моргания
  quiet: boolean // без реплик
  ai: boolean // иногда шутит через Haiku
  night: boolean // сейчас ночь (0–5 ч)
  act: Act
  actUntil: number
  pokes: number // тычков подряд
  pokeAt: number
  turn: TurnStats
  crew: string[] // agentId работающих сейчас субагентов
  limitSaid: string[] // о каких порогах лимитов уже сказал (окно:порог)
  tokens: number // токенов потрачено за сессию (вход + выход)
  tokLvl: number // сколько вех по токенам уже озвучено
  wins: number // пятичасовых лимитов, выжранных до 95% за эту неделю
  winWeek: string // сброс недельного окна, к которому относится wins
  ctx: number // о каком заполнении контекста уже сказал: 0, 50, 75, 90
  season: Season // Новый год: 20.12–10.01, Хэллоуин: 24.10–01.11
}

// то, что Clawd помнит между сессиями ($.store)
export type Memory = {
  firstSeenAt: number
  lastSeenAt: number
  day: string
  today: number
  total: number
  pets: number
  quiet: boolean
  ai?: boolean // нет в памяти старых версий — считаем включённым
  holiday?: 'auto' | 'ny' | 'halloween' | 'off' // праздники по дате, вручную или выключены
}

declare module 'claude-code' {
  interface PluginState {
    'clawd-band': { clawd: Clawd }
  }
}
