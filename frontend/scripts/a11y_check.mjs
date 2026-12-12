#!/usr/bin/env node
// Accessibility check for the deployed dashboard.
//
// The smoke test proves the page loads; this proves the parts a screen reader
// actually consumes: the accessibility tree, the named controls, the chart's
// keyboard inspection and the polite announcements. It drives a real Chrome
// over the DevTools Protocol using only Node built-ins, so CI needs no
// dependencies beyond a browser.
//
// Usage:
//   node scripts/a11y_check.mjs
//   LIVE_URL=https://... CHROME_PATH=/usr/bin/google-chrome node scripts/a11y_check.mjs
//
// Exit 0 on pass, 1 on an accessibility failure, 2 when Chrome or the page
// cannot be driven at all.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const LIVE_URL = (process.env.LIVE_URL || 'https://goldbot-dashboard-dep.pages.dev').replace(/\/$/, '')
const PORT = Number(process.env.A11Y_DEBUG_PORT || 9444)
const HYDRATE_TIMEOUT_MS = 30_000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const results = []
function check(label, ok, detail = '') {
  results.push({ label, ok, detail })
}

function skip(label, detail = '') {
  results.push({ label, ok: null, detail })
}

function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH
  const lookup = process.platform === 'win32' ? 'where' : 'which'
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome']) {
    try {
      const found = execFileSync(lookup, [name], { stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .split(/\r?\n/)[0]
        .trim()
      if (found && existsSync(found)) return found
    } catch {
      /* not on PATH */
    }
  }
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
          process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
        ]
      : ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  return candidates.find((path) => path && existsSync(path))
}

async function connect() {
  const chrome = findChrome()
  if (!chrome) throw new Error('Chrome not found; set CHROME_PATH')

  const profile = mkdtempSync(join(tmpdir(), 'a11y-check-'))
  const child = spawn(
    chrome,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--hide-scrollbars',
      `--remote-debugging-port=${PORT}`,
      '--remote-allow-origins=*',
      `--user-data-dir=${profile}`,
      '--window-size=1440,1000',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  let wsUrl = null
  for (let attempt = 0; attempt < 80 && !wsUrl; attempt++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const page = targets.find((target) => target.type === 'page')
      if (page) wsUrl = page.webSocketDebuggerUrl
    } catch {
      /* still starting */
    }
    if (!wsUrl) await sleep(250)
  }
  if (!wsUrl) {
    child.kill()
    throw new Error(`DevTools endpoint never came up on port ${PORT}`)
  }

  const socket = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = () => reject(new Error('DevTools websocket failed'))
  })

  let nextId = 1
  const pending = new Map()
  const listeners = new Set()
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) reject(new Error(JSON.stringify(message.error)))
      else resolve(message.result)
    } else if (message.method) {
      for (const listener of listeners) listener(message)
    }
  }

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params }))
    })

  const once = (method) =>
    new Promise((resolve) => {
      const listener = (message) => {
        if (message.method !== method) return
        listeners.delete(listener)
        resolve(message.params)
      }
      listeners.add(listener)
    })

  const evaluate = async (expression, awaitPromise = false) => {
    const response = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
      userGesture: true,
    })
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.text || 'evaluate failed')
    }
    return response.result.value
  }

  const press = async (key, code, keyCode) => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', {
        type,
        key,
        code,
        windowsVirtualKeyCode: keyCode,
        nativeVirtualKeyCode: keyCode,
      })
    }
    await sleep(120)
  }

  const close = () => {
    socket.close()
    child.kill()
    try {
      rmSync(profile, { recursive: true, force: true })
    } catch {
      /* best effort */
    }
  }

  return { send, once, evaluate, press, close }
}

// The chart's own live region is the atomic one; the price summary is the
// other polite paragraph, so the two must never be confused for each other.
const chartAnnouncement = (page) =>
  page.evaluate(
    `(document.querySelector('p.sr-only[aria-live="polite"][aria-atomic="true"]')?.textContent || '')
       .replace(/\\s+/g, ' ').trim()`,
  )

const priceSummary = (page) =>
  page.evaluate(
    `[...document.querySelectorAll('p.sr-only[aria-live="polite"]')]
       .map((node) => node.textContent.replace(/\\s+/g, ' ').trim())
       .find((text) => /Gold ₹/.test(text)) || ''`,
  )

async function main() {
  let browser
  try {
    browser = await connect()
  } catch (error) {
    console.error(`SETUP: ${error.message}`)
    process.exit(2)
  }
  const { send, once, evaluate, press, close } = browser

  try {
    await send('Page.enable')
    await send('Runtime.enable')
    await send('Accessibility.enable')
    const loaded = once('Page.loadEventFired')
    await send('Page.navigate', { url: LIVE_URL + '/' })
    await loaded

    const hydration = await evaluate(
      `new Promise((resolve) => {
         const started = Date.now()
         const timer = setInterval(() => {
           const pill = document.querySelector('.status-pill')
           const hasPrice = /₹\\s?[\\d,]/.test(document.body.innerText)
           const data = document.querySelector('.chart-wrap, #chart-table')
           if (pill && hasPrice && data) { clearInterval(timer); resolve('ready') }
           else if (Date.now() - started > ${HYDRATE_TIMEOUT_MS}) { clearInterval(timer); resolve('timeout') }
         }, 200)
       })`,
      true,
    )
    if (hydration !== 'ready') {
      check('page hydrates with a price and a status', false, hydration)
      throw new Error('page did not hydrate')
    }
    check('page hydrates with a price and a status', true)

    // The chart only mounts with two saved readings; the live tab may have one.
    if (!(await evaluate(`Boolean(document.querySelector('.chart-wrap'))`))) {
      await evaluate(
        `(() => {
           const button = [...document.querySelectorAll('button')].find(
             (node) => node.textContent.trim() === '7D',
           )
           if (button) button.click()
           return Boolean(button)
         })()`,
      )
      await evaluate(
        `new Promise((resolve) => {
           const started = Date.now()
           const timer = setInterval(() => {
             if (document.querySelector('.chart-wrap')) { clearInterval(timer); resolve(true) }
             else if (Date.now() - started > 20000) { clearInterval(timer); resolve(false) }
           }, 200)
         })`,
        true,
      )
    }
    const chartMounted = await evaluate(`Boolean(document.querySelector('.chart-wrap'))`)
    check('price chart mounts with saved readings', chartMounted)

    const shell = await evaluate(
      `(() => {
         const tabbable = [...document.querySelectorAll(
           'a[href],button,input,select,textarea,summary,[tabindex]',
         )].filter((el) => el.tabIndex >= 0 && el.getBoundingClientRect().width > 0)
         return {
           title: document.title,
           lang: document.documentElement.lang,
           skipTarget: Boolean(document.getElementById('main')),
           firstTabIsSkip: tabbable[0]?.classList.contains('skip-link') === true,
         }
       })()`,
    )
    check('page has a title', Boolean(shell.title), shell.title)
    check('page declares its language', Boolean(shell.lang), shell.lang)
    check('skip link target exists', shell.skipTarget)
    check('skip link is the first control', shell.firstTabIsSkip)

    const { nodes } = await send('Accessibility.getFullAXTree')
    const interactive = new Set(['button', 'link', 'textbox', 'combobox', 'checkbox', 'radio', 'tab', 'switch', 'slider'])
    const unnamed = nodes
      .filter((node) => !node.ignored && interactive.has(node.role?.value))
      .filter((node) => !(node.name?.value || '').trim() && !(node.description?.value || '').trim())
      .map((node) => node.role.value)
    check(
      'every interactive control has an accessible name',
      unnamed.length === 0,
      unnamed.length ? `${unnamed.length} unnamed: ${unnamed.join(', ')}` : '',
    )

    const chartNode = nodes
      .filter((node) => !node.ignored)
      .map((node) => ({
        role: node.role?.value,
        name: (node.name?.value || '').replace(/\s+/g, ' ').trim(),
      }))
      .find((node) => node.role === 'group' && node.name.startsWith('Price history'))
    check('price chart is a named group', Boolean(chartNode), chartNode?.name || 'not found')
    check(
      'chart name explains the arrow keys',
      Boolean(chartNode && /arrow keys/i.test(chartNode.name)),
    )

    if (chartMounted) {
      await evaluate(`document.querySelector('.chart-wrap').focus(); true`)
      const focused = await evaluate(`document.activeElement?.className || ''`)
      check('chart is keyboard focusable', focused.includes('chart-wrap'), focused)

      await press('ArrowRight', 'ArrowRight', 39)
      const afterKey = await chartAnnouncement(browser)
      check(
        'arrow key announces the inspected reading',
        /₹[\d,]+\.\d{2} per (10 grams|kilogram|gram), .+ IST\.$/.test(afterKey),
        afterKey || 'live region empty',
      )
      check(
        'announcement speaks a unit instead of the legend',
        Boolean(afterKey && !afterKey.includes('₹ /')),
        afterKey || '',
      )

      await press('Tab', 'Tab', 9)
      const afterTab = await chartAnnouncement(browser)
      check('leaving the chart clears the reading', !afterTab, afterTab || '')
    }

    const summary = await priceSummary(browser)
    check(
      'price summary is announced once without a ticking age',
      Boolean(summary && /^Gold ₹[\d,]+ per 10 grams, Silver ₹[\d,]+ per kilogram\.$/.test(summary)),
      summary || 'no summary',
    )

    const stateAnnouncement = await evaluate(
      `(document.querySelector('[role="status"]')?.textContent || '')
         .replace(/\\s+/g, ' ').trim()`,
    )
    check(
      'status pill announces its state in its own live region',
      /^(Market (live|closed)|Feed (delayed|unavailable)|Connecting)\.$/.test(stateAnnouncement),
      stateAnnouncement || 'no role=status region',
    )
    check(
      'status announcement does not tick with the age',
      Boolean(stateAnnouncement) && !/ago|updated/i.test(stateAnnouncement),
      stateAnnouncement,
    )

    // Reduced motion --------------------------------------------------------
    const navigate = async () => {
      const navigated = once('Page.loadEventFired')
      await send('Page.navigate', { url: LIVE_URL + '/' })
      await navigated
    }
    const waitForDashboard = () =>
      evaluate(
        `new Promise((resolve) => {
           const started = Date.now()
           const timer = setInterval(() => {
             const pill = document.querySelector('.status-pill')
             const card = document.querySelector('.quote-card')
             if (pill && card && /₹\\s?[\\d,]/.test(document.body.innerText)) {
               clearInterval(timer)
               resolve(true)
             } else if (Date.now() - started > 20000) {
               clearInterval(timer)
               resolve(false)
             }
           }, 200)
         })`,
        true,
      )

    await send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    })
    await navigate()
    check('page still renders under reduced motion', await waitForDashboard())
    const motion = await evaluate(`(() => {
      const seconds = (value) => Math.max(0, ...String(value || '').split(',').map((part) => {
        const text = part.trim()
        const number = parseFloat(text) || 0
        return text.endsWith('ms') ? number / 1000 : number
      }))
      let worst = 0
      for (const node of document.querySelectorAll('*')) {
        const style = getComputedStyle(node)
        worst = Math.max(worst, seconds(style.transitionDuration), seconds(style.animationDuration))
      }
      return {
        emulated: matchMedia('(prefers-reduced-motion: reduce)').matches,
        worst,
        scroll: getComputedStyle(document.documentElement).scrollBehavior,
      }
    })()`)
    check('reduced motion is emulated', motion.emulated)
    check(
      'reduced motion stops animation and transitions',
      motion.worst <= 0.001,
      `longest ${motion.worst}s`,
    )
    check(
      'reduced motion stops smooth scrolling',
      motion.scroll !== 'smooth',
      motion.scroll,
    )

    // High contrast / forced colours ----------------------------------------
    await send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'active' }],
    })
    await navigate()
    check('page still renders under forced colours', await waitForDashboard())
    const contrast = await evaluate(`(() => {
      const border = (node) => (node ? parseFloat(getComputedStyle(node).borderTopWidth) || 0 : 0)
      const optedOut = [...document.querySelectorAll('*')].filter(
        (node) => getComputedStyle(node).forcedColorAdjust === 'none',
      ).length
      return {
        emulated: matchMedia('(forced-colors: active)').matches,
        pill: border(document.querySelector('.status-pill')),
        card: border(document.querySelector('.quote-card')),
        optedOut,
      }
    })()`)
    if (!contrast.emulated) {
      skip('forced colours are emulated', 'Chrome ignored the forced-colors feature')
    } else {
      check(
        'forced colours keep borders on the status pill and cards',
        contrast.pill > 0 && contrast.card > 0,
        `pill ${contrast.pill}px, card ${contrast.card}px`,
      )
      check(
        'nothing opts out of forced colours',
        contrast.optedOut === 0,
        `${contrast.optedOut} element(s) with forced-color-adjust: none`,
      )
    }

    await send('Accessibility.disable').catch(() => {})
  } catch (error) {
    check('check run completed', false, error.message)
  } finally {
    close()
  }

  let failed = 0
  let skipped = 0
  for (const { label, ok, detail } of results) {
    if (ok === null) {
      skipped++
      console.log(`SKIP: ${label}${detail ? ` (${detail})` : ''}`)
    } else if (ok) {
      console.log(`PASS: ${label}`)
    } else {
      failed++
      console.log(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`)
    }
  }
  console.log(
    `\n${results.length - failed - skipped} passed, ${failed} failed, ${skipped} skipped (${LIVE_URL})`,
  )
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error(`SETUP: ${error.message}`)
  process.exit(2)
})
