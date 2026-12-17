import { expect, mock, test } from 'claude-code/testing'

import {
  HAT, INITIAL, agentEnd, agentStart, aiAsk, buddies, classify, cleanLine, contextNote, fmtDur, greetKey, limitNote, nextRenewal, renewNote, sayRenew, HATS, bats, isFestive, isHalloween, seasonOf, isMainHead, onPrompt, poke, pose, promptKey, react, snow, step,
  toolEnd, toolStart, turnFact,
} from './register'
import { Q } from './quips'
import type { Clawd } from '../types'

// детерминированный «рандом» для повторяемости
const seq = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
const run = (s: Clawd, n: number, rnd = seq()) => {
  for (let i = 0; i < n; i++) s = step(s, rnd)
  return s
}

test('без дела засыпает, от набора текста просыпается и смотрит', async () => {
  const asleep = run(INITIAL, 180 * 10 + 1)
  expect(asleep.mood).toBe('sleep')
  const woke = react(asleep, 'typing', seq())
  expect(woke.mood).toBe('idle')
  expect(woke.say !== '').toBe(true)
  // пока смотрит — не ходит
  expect(run(woke, 15).x).toBe(woke.x)
})

test('после ответа радуется 5с и возвращается в idle', async () => {
  const happy = react(react(run(INITIAL, 10), 'start', seq()), 'answer', seq())
  expect(happy.mood).toBe('happy')
  expect(happy.busy).toBe(false)
  expect(run(happy, 49).mood).toBe('happy')
  expect(run(happy, 50).mood).toBe('idle')
})

test('испуг посреди работы проходит обратно в работу', async () => {
  const s = toolStart(react(INITIAL, 'start', seq()), 'danger', seq())
  expect(s.mood).toBe('scared')
  expect(run(s, 31).mood).toBe('work')
})

test('Esc — грустит, ошибка — в шоке, долгий ход — жалуется', async () => {
  expect(react(INITIAL, 'aborted', seq()).mood).toBe('sad')
  expect(react(INITIAL, 'error', seq()).mood).toBe('error')
  const long = run(react(INITIAL, 'start', seq()), 90 * 10 + 1)
  expect(long.sweated).toBe(true)
})

test('реплики не повторяются подряд', async () => {
  let s = INITIAL
  const said: string[] = []
  const rnd = seq(7)
  for (let i = 0; i < 4; i++) {
    s = react(s, 'aborted', rnd)
    said.push(s.say)
  }
  expect(new Set(said).size).toBe(4)
})

test('в тихом режиме молчит', async () => {
  expect(react({ ...INITIAL, quiet: true }, 'answer', seq()).say).toBe('')
})

test('инструменты: классификация и тесты', async () => {
  expect(classify('Bash', 'rm -rf build')).toBe('danger')
  expect(classify('Bash', 'git push --force')).toBe('danger')
  expect(classify('Bash', 'npm test')).toBe('tests')
  expect(classify('Bash', 'git commit -m x')).toBe('commit')
  expect(classify('Bash', 'ls')).toBe('bash')
  expect(classify('Read')).toBe('read')
  expect(classify('TodoWrite')).toBe(null)
  expect(toolEnd(INITIAL, 'tests', true, seq()).mood).toBe('error')
  expect(toolEnd(INITIAL, 'tests', false, seq()).mood).toBe('happy')
})

test('промпты и приветствия', async () => {
  expect(promptKey('спасибо!')).toBe('thanks')
  expect(promptKey('Сделай красиво')).toBe('pretty')
  expect(promptKey('fix')).toBe('fix')
  expect(promptKey('/clawd')).toBe(null)
  expect(promptKey('добавь кнопку логина на главную')).toBe(null)
  expect(onPrompt(INITIAL, 'спасибо', null, seq()).mood).toBe('love')
  expect(onPrompt(INITIAL, 'x', 'это уже 10-й промпт за сегодня', seq()).say).toBe('это уже 10-й промпт за сегодня')
  expect(greetKey(null, 12)).toBe('hello')
  expect(greetKey(3600_000, 12)).toBe(null)
  expect(greetKey(10 * 3600_000, 2)).toBe('nightGreet')
  expect(greetKey(100 * 3600_000, 9)).toBe('missed')
  expect(typeof new Date().getHours()).toBe('number')
})

test('не выходит за дорожку и двигается', async () => {
  let s = INITIAL
  const xs = new Set<number>()
  const rnd = seq(3)
  for (let i = 0; i < 3000; i++) {
    s = step(s, rnd)
    if (i % 500 === 0) s = react(s, 'start', rnd)
    if (i % 500 === 250) s = react(s, 'answer', rnd)
    expect(s.x >= 0 && s.x <= 16).toBe(true)
    xs.add(s.x)
  }
  expect(xs.size > 5).toBe(true)
})

test('старое состояние без новых полей не ломает шаг', async () => {
  const legacy = { t: 5, x: 3, target: 9, mood: 'idle', hopAt: -99 } as unknown as Clawd
  const s = step(legacy, seq())
  expect(s.watchUntil).toBe(0)
  expect(s.t).toBe(6)
})

test('тычки: вздрагивает, злится, убегает', async () => {
  let s = { ...INITIAL, t: 100, x: 2 }
  s = poke(s, seq(), 40)
  expect(s.mood).toBe('scared')
  s = poke(poke(s, seq(), 40), seq(), 40)
  expect(s.mood).toBe('grumpy')
  for (let i = 0; i < 3; i++) s = poke(s, seq(), 40)
  expect(s.target).toBe(40) // удрал в дальний конец
  expect(poke({ ...INITIAL, mood: 'sleep' }, seq()).mood).toBe('scared')
})

test('ходит по всей ширине терминала', async () => {
  let s = INITIAL
  let max = 0
  const rnd = seq(5)
  for (let i = 0; i < 20000; i++) {
    s = step(s, rnd, 120)
    if (i % 1000 === 0) s = { ...s, lastSeen: s.t, mood: s.mood === 'sleep' ? 'idle' : s.mood } // не даём уснуть
    max = Math.max(max, s.x)
  }
  expect(max > 100).toBe(true)
  // терминал сузили — Clawd не остаётся за краем
  expect(step({ ...s, x: 120, target: 120 }, rnd, 30).x <= 30).toBe(true)
})

test('позы: всё шириной 9, сидя ноги исчезают', async () => {
  const acts = ['', 'sit', 'squat', 'wave', 'dance', 'stretch', 'look', 'cool', 'coffee'] as const
  const moods = ['idle', 'work', 'happy', 'sad', 'error', 'sleep', 'scared', 'love', 'grumpy'] as const
  for (const act of acts)
    for (const mood of moods)
      for (let t = 0; t < 12; t++) {
        const { rows, side } = pose({ ...INITIAL, act, mood, t }, t % 2 === 0)
        expect(rows.length).toBe(3)
        for (const r of rows) expect(r.length).toBe(9)
        for (const m of side) expect(m.length).toBe(4)
      }
  expect(pose({ ...INITIAL, act: 'sit' }, false).rows[0]).toBe(' '.repeat(9))
  expect(pose(INITIAL, false).rows).toEqual([' ▐▛███▜▌ ', '▝▜█████▛▘', '  ▘▘ ▝▝  '])
})

test('итоги хода: подкалывает фактами', async () => {
  let s = react(INITIAL, 'start', seq())
  for (let i = 0; i < 7; i++) s = toolStart(s, 'edit', seq(), `/src/f${i % 5}.ts`)
  expect(s.turn.edits).toBe(7)
  expect(s.turn.files).toBe(5)
  s = toolEnd(toolStart(s, 'tests', seq()), 'tests', true, seq())
  s = toolEnd(toolStart(s, 'tests', seq()), 'tests', true, seq())
  expect(s.turn.red).toBe(2)
  // красные тесты важнее правок
  expect(turnFact(s.turn, 10, seq())).toContain('2 раза')
  expect(turnFact(INITIAL.turn, 10, seq())).toBe(null)
  expect(turnFact({ ...INITIAL.turn, edits: 21 }, 10, () => 0)).toBe('21 правка за ход. Ты хоть одну прочитал?')
  expect(turnFact({ ...INITIAL.turn, reads: 12 }, 10, () => 0)).toContain('12 файлов')
  expect(turnFact(INITIAL.turn, 420, () => 0)).toContain('7 минут')
  // новый ход — счёт заново
  expect(react(s, 'start', seq()).turn.edits).toBe(0)
})

test('помощники-субагенты приходят и уходят', async () => {
  let s = agentStart(react(INITIAL, 'start', seq()), 'a1', seq())
  expect(s.crew).toEqual(['a1'])
  expect(s.say !== '').toBe(true)
  s = agentStart(agentStart(s, 'a2', seq()), 'a2', seq()) // второй ход того же агента — не новый малыш
  expect(s.crew).toEqual(['a1', 'a2'])
  // фоновый субагент: вызов Agent вернулся и главный ход закончился, а малыши ещё работают
  s = react(toolEnd(toolStart(s, 'agent', seq()), 'agent', false, seq()), 'answer', seq())
  expect(s.crew.length).toBe(2)
  s = agentEnd(agentEnd(s, 'a1', seq()), 'zzz', seq())
  expect(s.crew).toEqual(['a2'])
  expect(agentEnd(s, 'a2', seq()).crew).toEqual([])
  const crew = buddies(2, 3, 0, 'R')
  expect(crew.length).toBe(3)
  expect(new Set(crew.map(r => r.length)).size).toBe(1)
  expect(crew[1]).toContain('▐▜█▜▌')
})

test('Новый год: сезон, шапка, снег', async () => {
  expect(isFestive(new Date(2026, 11, 20))).toBe(true)
  expect(isFestive(new Date(2027, 0, 10))).toBe(true)
  expect(isFestive(new Date(2026, 11, 17))).toBe(false)
  expect(isFestive(new Date(2027, 0, 11))).toBe(false)
  const p = pose(INITIAL, false, 'ny')
  expect(p.rows.length).toBe(4)
  expect(p.rows[0]).toBe(HAT)
  expect(p.hatRow).toBe(0)
  const sit = pose({ ...INITIAL, act: 'sit' }, false, 'ny')
  expect(sit.rows).toEqual([' '.repeat(9), HAT, ' ▐▛███▜▌ ', '▝▜█████▛▘'])
  expect(HAT.length).toBe(9)
  const flakes = snow(200, 1, 0, 0)
  expect(flakes.length).toBe(200)
  expect(/[*·]/.test(flakes)).toBe(true)
  expect(snow(200, 1, 5, 0) === flakes).toBe(false) // падает
})

test('Хэллоуин и переключатель праздников', async () => {
  expect(isHalloween(new Date(2026, 9, 24))).toBe(true)
  expect(isHalloween(new Date(2026, 10, 1))).toBe(true)
  expect(isHalloween(new Date(2026, 9, 23))).toBe(false)
  expect(seasonOf(new Date(2026, 9, 31))).toBe('halloween')
  expect(seasonOf(new Date(2026, 11, 25))).toBe('ny')
  expect(seasonOf(new Date(2026, 5, 1))).toBe('')
  expect(seasonOf(new Date(2026, 5, 1), 'ny')).toBe('ny')
  expect(seasonOf(new Date(2026, 5, 1), 'halloween')).toBe('halloween')
  expect(seasonOf(new Date(2026, 11, 25), 'off')).toBe('')
  expect(pose(INITIAL, false, 'halloween').rows[0]).toBe(HATS.halloween)
  expect(HATS.halloween.length).toBe(9)
  const sky = bats(300, 0, 0, 0)
  expect(sky.length).toBe(300)
  expect(/[v^]/.test(sky)).toBe(true)
  expect(bats(300, 0, 3, 0) === sky).toBe(false) // летят
})

test('контекст: жалуется на порогах, радуется после /compact', async () => {
  let s = contextNote(INITIAL, 40, seq())
  expect(s.ctx).toBe(0)
  s = contextNote(s, 52, () => 0)
  expect(s.ctx).toBe(50)
  expect(s.say).toBe('контекст уже 52%. Начинаю забывать начало')
  expect(contextNote(s, 60, seq()).say).toBe(s.say) // тот же порог — молчит
  s = contextNote(s, 93, seq())
  expect(s.ctx).toBe(90)
  expect(s.mood).toBe('scared')
  s = contextNote({ ...s, say: '' }, 12, () => 0)
  expect(s.ctx).toBe(0)
  expect(s.say).toBe('о, полегчало. Что я забыл?')
})

test('лимиты: быстро сжёг — подколка, медленно — молчит до 80%', async () => {
  const now = Date.parse('2026-12-17T12:00:00Z')
  const at = (h: number) => new Date(now + h * 3600_000).toISOString()
  // 60% за 1 час (сброс через 4 ч) — темп 60%/ч
  let s = limitNote(INITIAL, [{ kind: 'five_hour', percentUsed: 60, resetsAt: at(4) }], now, () => 0)
  expect(s.say).toBe('уже 60% лимита за 1 ч. Это рекорд?')
  // тот же порог того же окна — молчит
  expect(limitNote({ ...s, say: '' }, [{ kind: 'five_hour', percentUsed: 65, resetsAt: at(4) }], now, () => 0).say).toBe('')
  // 55% за 4 часа — нормальный темп, молчит
  expect(limitNote(INITIAL, [{ kind: 'five_hour', percentUsed: 55, resetsAt: at(1) }], now, () => 0).say).toBe('')
  // 96% медленно — пугается, говорит, когда сброс
  s = limitNote(INITIAL, [{ kind: 'five_hour', percentUsed: 96, resetsAt: at(0.5) }], now, () => 0.4)
  expect(s.mood).toBe('scared')
  expect(s.say).toBe('лимит почти всё. Обновится через 30 мин')
  // недельный
  expect(limitNote(INITIAL, [{ kind: 'seven_day', percentUsed: 72, resetsAt: at(48) }], now, () => 0).say)
    .toBe('недельный лимит 72%, а неделя не кончилась')
  expect(limitNote(INITIAL, [], now, () => 0).say).toBe('')
  expect(fmtDur(80 * 60_000)).toBe('1 ч 20 мин')
})

test('подписка: даты продления и напоминания по одному разу', async () => {
  const d = (y: number, m: number, day: number) => new Date(y, m, day, 15).getTime()
  expect(nextRenewal({ day: 20 }, d(2026, 11, 17)).getDate()).toBe(20)
  expect(nextRenewal({ day: 10 }, d(2026, 11, 17)).getMonth()).toBe(0) // уже прошло — следующий месяц (январь)
  expect(nextRenewal({ day: 31 }, d(2027, 1, 10)).getDate()).toBe(28) // в феврале — последний день
  expect(nextRenewal({ day: 15, month: 0 }, d(2026, 11, 17)).getFullYear()).toBe(2027)
  expect(renewNote({ day: 30 }, undefined, d(2026, 11, 17))).toBe(null) // 13 дней — рано
  const r7 = renewNote({ day: 22 }, undefined, d(2026, 11, 17))
  expect(r7?.key).toBe('renew7')
  expect(r7?.d).toBe('5 дней')
  expect(renewNote({ day: 22 }, r7?.mark, d(2026, 11, 18))).toBe(null) // уже напоминал на этом пороге
  expect(renewNote({ day: 22 }, r7?.mark, d(2026, 11, 20))?.key).toBe('renew3')
  expect(renewNote({ day: 22 }, undefined, d(2026, 11, 21))?.key).toBe('renew1')
  expect(renewNote({ day: 22 }, undefined, d(2026, 11, 22))?.key).toBe('renew0')
  expect(sayRenew(INITIAL, 'renew3', '2 дня', () => 0).say).toBe('через 2 дня оплата. Проверь карту')
})

test('все фразы короткие', async () => {
  const long = Object.values(Q).flat().filter(q => q.replace(/\{\w\}/g, '99%').length > 46)
  expect(long).toEqual([])
})

test('коммит в main пугает', async () => {
  expect(isMainHead('ref: refs/heads/main\n')).toBe(true)
  expect(isMainHead('ref: refs/heads/feature/main-page\n')).toBe(false)
  expect(toolStart(INITIAL, 'commit', seq(), '', true).mood).toBe('scared')
})

test('шутки Haiku: чистка ответа и запрос', async () => {
  expect(cleanLine('«ты опять про кнопки?»\nвторая строка')).toBe('ты опять про кнопки?')
  expect(cleanLine('  "сделал. Не благодари"  ')).toBe('сделал. Не благодари')
  expect(cleanLine('')).toBe(null)
  expect(cleanLine('a'.repeat(80))).toBe(null)
  const ask = aiAsk('почини логин', { ...INITIAL.turn, edits: 3, red: 1 }, 42)
  expect(ask).toContain('почини логин')
  expect(ask).toContain('правок 3')
  expect(ask).toContain('42 с')
})

test('после ответа иногда зовёт именно haiku, и его фраза становится репликой', async ($, on) => {
  const clock = mock.clock(on)
  const asked: string[] = []
  let said = ''
  // под модом нет движка: ход начинается и кончается тем, что ответят эти хуки
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  on('state.set', (_, e, next) => {
    said = (e.value as { say?: string } | undefined)?.say ?? said
    return next(e)
  })
  on('model.complete', (_, e) => {
    asked.push(e.model)
    return { value: { isAnswered: true, text: '«опять кнопки двигаем?»', usage: { inputTokens: 1, outputTokens: 1 } } } as never
  })
  // шанс 35% и пауза 3 минуты: 30 ходов по 4 минуты — промахнуться все не могут (0.65^30)
  for (let i = 0; i < 30 && asked.length === 0; i++) {
    await clock.advance(4 * 60_000)
    await $.turn.start({ turnId: `t${i}` } as never)
    await $.turn.complete({ turnId: `t${i}`, reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false } as never)
    await clock.settle()
  }
  expect(asked).toEqual(['haiku'])
  for (let k = 0; k < 50 && said !== 'опять кнопки двигаем?'; k++) await clock.advance(10) // ответ модели асинхронный
  expect(said).toBe('опять кнопки двигаем?')
})

const props = (maxRows: number, bodyColumns = 100) => ({
  hasSurvey: false, isCollapsed: false, isWorking: false, maxRows, bodyColumns,
  scroll: { bodyRows: maxRows, top: 0 }, view: {},
}) as never // shortcut: scroll/view в тесте не читаются, полный тип не собираем

for (const surface of ['terminal', 'desktop'] as const) {
  test(`рисуется на ${surface}, по нему можно ткнуть`, async $ => {
    const ui = await $.ui.mount({ plugin: 'clawd-band', surface, component: 'AbovePrompt', props: props(10) })
    expect(await ui.find({ type: 'Button' })).toBeDefined()
    await ui.press({ key: 'clawd' })
    await ui.unmount()
  })
}

for (const season of ['ny', 'halloween'] as const)
test(`в праздник ${season} с шапкой и помощниками рисуется`, async ($, on) => {
  on('state.get', () => ({
    value: { value: { ...INITIAL, season, crew: ['a', 'b'], x: 30, say: 'хо-хо-хо', t: 5 }, version: 1 },
  }))
  const ui = await $.ui.mount({ plugin: 'clawd-band', surface: 'terminal', component: 'AbovePrompt', props: props(10, 120) })
  expect(await ui.find({ type: 'Button' })).toBeDefined()
  await ui.unmount()
})

test('в крошечном терминале сворачивается', async $ => {
  const ui = await $.ui.mount({ plugin: 'clawd-band', surface: 'terminal', component: 'AbovePrompt', props: props(10, 12) })
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})
