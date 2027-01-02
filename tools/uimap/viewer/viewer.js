/* Draws an atlas (see ../README.md, "The format") as one zoomable canvas. No dependencies. Text from
 * the atlas goes in through textContent only. */
{
  const $ = (id) => document.getElementById(id)
  const stage = $('stage')
  const world = $('world')
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag)
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === false) continue
      if (k === 'class') n.className = v
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v)
      else if (k in n && k !== 'style') n[k] = v
      else n.setAttribute(k, v)
    }
    n.append(...kids.filter((x) => x !== undefined && x !== null && x !== false))
    return n
  }
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  const SEVERITY = ['blocker', 'major', 'minor', 'polish']
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)

  let atlas
  const byId = new Map()
  const frames = new Map()
  const cam = { x: 0, y: 0, z: 0.1 }
  const now = {
    tab: 'screens',
    filter: '',
    query: '',
    screen: null,
    finding: null,
    flow: null,
    step: 0,
    before: false,
    split: 50,
  }

  fetch('atlas.json')
    .then((r) => r.json())
    .then(start)
    .catch((e) => {
      $('loading').textContent = `The map could not be loaded (${e.message}).`
    })

  function start(data) {
    atlas = data
    for (const s of atlas.screens) byId.set(s.id, s)
    document.title = `${atlas.title} UI map`
    $('title').textContent = `${atlas.title} UI map`
    const day = new Date(atlas.recorded).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    $('stamp').textContent = `${atlas.screens.length} screens, recorded ${day}`
    $('loading').remove()
    $('versions').hidden = !atlas.compare
    $('tab-review').hidden = !atlas.findings.length && !atlas.paths.length
    $('tab-flows').hidden = !atlas.flows.length
    for (const g of atlas.groups) {
      const label = el('div', { class: 'group' }, g.title)
      label.style.cssText = `left:${g.x}px;top:${g.y}px`
      world.append(label)
    }
    for (const s of atlas.screens) world.append(frame(s))
    drawList()
    new ResizeObserver(() => apply()).observe(stage)
    if (!openHash()) {
      // A phone is too narrow for the whole map to be readable: start on the first group.
      if (stage.clientWidth < 700) look(around(atlas.screens.filter((s) => s.group === atlas.groups[0].id)), false)
      else fit(false)
    }
    addEventListener('hashchange', openHash)
  }

  /* ---------------------------------------------------------------- frames */

  function frame(s) {
    const thumb = el('div', { class: 'pic' })
    const t = atlas.thumbs
    const up = 1 / t.scale
    thumb.style.cssText = `background:url(thumbs.webp) ${-s.t[0] * up}px ${-s.t[1] * up}px / ${t.width * up}px ${t.height * up}px`
    const node = el(
      'div',
      { class: 'frame' },
      thumb,
      el('button', {
        class: 'hit',
        'aria-label': `${group(s)}: ${s.title}`,
        tabIndex: -1,
        onclick: () => !moved && select(s.id),
      }),
      el('div', { class: 'name' }, el('b', {}, s.title), s.changed ? '  · changed' : ''),
    )
    node.style.cssText = `left:${s.x}px;top:${s.y}px;width:${s.w}px;height:${s.h}px`
    const used = []
    for (const f of atlas.findings) {
      if (f.screen !== s.id) continue
      const m = s.marks?.[f.id]
      // Without a place of its own a finding sits in the screen's corner; pins that would cover each other step aside.
      let [x, y] = m ? [clamp(m[0] + Math.min(m[2] / 2, 60), 20, s.w - 20), clamp(m[1], 20, s.h - 20)] : [s.w - 24, 24]
      while (used.some(([a, b]) => Math.hypot(a - x, b - y) < 44)) {
        x -= 46
        if (x < 20) [x, y] = [s.w - 24, y + 46]
      }
      used.push([x, y])
      const pin = el(
        'button',
        {
          class: `pin ${f.status === 'fixed' ? '' : 'open'}`,
          tabIndex: -1,
          'aria-label': `Finding ${f.id}: ${f.title}`,
          onclick: () => !moved && select(s.id, f.id),
        },
        f.id.replace(/^\D+0*/, ''),
      )
      pin.dataset.f = f.id
      pin.style.cssText = `left:${x}px;top:${y}px`
      node.append(pin)
    }
    frames.set(s.id, node)
    return node
  }

  /* A packed map keeps its pictures and pages in two files per group (build.mjs --pack). */
  const packs = new Map()
  const urls = new Map()
  const MIME = { svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', gif: 'image/gif' }
  function pack(name) {
    if (!packs.has(name))
      packs.set(
        name,
        fetch(`packs/${name}.json`).then((r) => r.json()),
      )
    return packs.get(name)
  }
  function blob(key, base64) {
    if (!urls.has(key)) {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
      urls.set(key, URL.createObjectURL(new Blob([bytes], { type: MIME[key.split('.').pop()] })))
    }
    return urls.get(key)
  }
  function picture(kind, s) {
    if (!atlas.packed) return el('img', { alt: '', src: `${kind}/${s.id}.webp` })
    const img = el('img', { alt: '' })
    img.style.visibility = 'hidden'
    pack(s.group).then((p) => {
      img.src = blob(`${kind}/${s.id}.webp`, p[kind][s.id])
      img.style.visibility = ''
    })
    return img
  }
  function page(s) {
    const f = el('iframe', { title: s.title, tabIndex: -1 })
    if (!atlas.packed) f.src = `screens/${s.id}.html`
    else
      pack(`${s.group}-pages`).then((p) => {
        f.srcdoc = p.screens[s.id]
          .replace(/\.\.\/assets\/([a-f0-9]{16}\.[a-z0-9]+)/g, (_, name) => blob(name, p.assets[name]))
          .replaceAll('"../css/', '"css/')
      })
    return f
  }

  /* Sharper pictures come and go with the zoom: the sheet of thumbs far out, the screenshot nearer,
     the frozen page itself (sharp at any size) for the few screens that fill the view. */
  let sharpen
  function detail() {
    clearTimeout(sharpen)
    sharpen = setTimeout(() => {
      const r = stage.getBoundingClientRect()
      const seen = atlas.screens.filter((s) => {
        const [x, y] = [s.x * cam.z + cam.x, s.y * cam.z + cam.y]
        return x < r.width && y < r.height && x + s.w * cam.z > 0 && y + s.h * cam.z > 0
      })
      const near = cam.z > 0.22
      const live = cam.z > 0.7 && seen.length <= 6
      for (const s of atlas.screens) {
        const n = frames.get(s.id)
        const on = seen.includes(s)
        layer(n, 'shot', on && near, () => picture('shots', s))
        layer(n, 'live', on && live, () => {
          const f = page(s)
          f.style.opacity = 0
          f.addEventListener('load', () => (f.src || f.srcdoc) && setTimeout(() => (f.style.opacity = 1), 120))
          return f
        })
        const split = now.screen === s.id && now.split < 100 && now.split > 0
        layer(n, 'was', on && s.changed && (now.before || split), () => picture('before', s))
        const was = n.querySelector('.was')
        if (was) was.style.clipPath = now.before ? 'none' : `inset(0 0 0 ${now.split}%)`
      }
    }, 90)
  }
  const ORDER = ['shot', 'live', 'was']
  function layer(node, kind, want, make) {
    const has = node.querySelector(`:scope > .${kind}`)
    if (has && !want) has.remove()
    if (has || !want) return
    const n = make()
    n.classList.add('pic', kind)
    const after = [...node.children]
      .filter((c) => c.classList.contains('pic') && ORDER.indexOf(c.classList[1]) < ORDER.indexOf(kind))
      .pop()
    after.after(n)
  }

  /* ---------------------------------------------------------------- camera */

  const clamp = (v, a, b) => Math.min(Math.max(v, a), b)
  function apply() {
    world.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.z})`
    world.style.setProperty('--z', cam.z)
    world.classList.toggle('far', cam.z < 0.12)
    $('zoom').textContent = `${Math.round(cam.z * 100)}%`
    detail()
  }
  let flight
  function fly(to, animate = true) {
    cancelAnimationFrame(flight)
    if (!animate || calm.matches) {
      Object.assign(cam, to)
      return apply()
    }
    const from = { ...cam }
    const r = stage.getBoundingClientRect()
    const [cx, cy] = [r.width / 2, r.height / 2]
    // The centre and the zoom travel together, so the camera does not swing past its target.
    const a = [(cx - from.x) / from.z, (cy - from.y) / from.z]
    const b = [(cx - to.x) / to.z, (cy - to.y) / to.z]
    const t0 = performance.now()
    const tick = (t) => {
      const k = clamp((t - t0) / 420, 0, 1)
      const e = 1 - (1 - k) ** 3
      cam.z = from.z * (to.z / from.z) ** e
      const p = Math.abs(to.z / from.z - 1) < 1e-3 ? e : (1 / from.z - 1 / cam.z) / (1 / from.z - 1 / to.z)
      cam.x = cx - (a[0] + (b[0] - a[0]) * p) * cam.z
      cam.y = cy - (a[1] + (b[1] - a[1]) * p) * cam.z
      if (k === 1) Object.assign(cam, to)
      apply()
      if (k < 1) flight = requestAnimationFrame(tick)
    }
    flight = requestAnimationFrame(tick)
  }
  /* The part of the canvas nothing lies over: on narrow windows the details cover a side of it. */
  function clear(foot) {
    const r = stage.getBoundingClientRect()
    const top = $('walk').hidden ? 0 : 60
    const over = $('detail')
    const o = !over.hidden && getComputedStyle(over).position === 'fixed' ? over.getBoundingClientRect() : null
    const below = o && o.top > r.top + 1
    return {
      w: r.width - (o && !below ? o.width : 0) || r.width,
      h: r.height - top - (below ? o.height : foot),
      top,
    }
  }
  function look(box, animate = true, pad = 60, max = 1, foot = 0) {
    const { w, h, top } = clear(foot)
    const edge = Math.min(pad, w * 0.06)
    const z = clamp(Math.min((w - edge * 2) / box.w, (h - edge * 2) / box.h), 0.01, max)
    fly({ z, x: (w - box.w * z) / 2 - box.x * z, y: top + (h - box.h * z) / 2 - box.y * z }, animate)
  }
  const around = (list) => {
    const x = Math.min(...list.map((s) => s.x))
    const y = Math.min(...list.map((s) => s.y))
    return { x, y, w: Math.max(...list.map((s) => s.x + s.w)) - x, h: Math.max(...list.map((s) => s.y + s.h)) - y }
  }
  const fit = (animate) =>
    look(around([...atlas.screens, ...atlas.groups.map((g) => ({ ...g, w: 1, h: 1 }))]), animate, 30, 1, 60)
  function zoomAt(px, py, k) {
    cancelAnimationFrame(flight)
    const z = clamp(cam.z * k, 0.01, 4)
    cam.x = px - ((px - cam.x) * z) / cam.z
    cam.y = py - ((py - cam.y) * z) / cam.z
    cam.z = z
    apply()
  }
  const zoomBy = (k) => zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, k)

  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const r = stage.getBoundingClientRect()
      const unit = e.deltaMode === 1 ? 18 : 1
      // A mouse wheel zooms; two fingers on a trackpad pan, and pinch (which arrives with ctrl) zooms.
      const mouse = e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 80)
      if (e.ctrlKey || e.metaKey || (mouse && !e.shiftKey))
        return zoomAt(
          e.clientX - r.x,
          e.clientY - r.y,
          Math.exp(-clamp(e.deltaY * unit, -120, 120) * (e.ctrlKey && !mouse ? 0.012 : 0.0022)),
        )
      cancelAnimationFrame(flight)
      cam.x -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit
      cam.y -= (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit
      apply()
    },
    { passive: false },
  )
  const fingers = new Map()
  let moved = false
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('#bar,#walk') || e.button > 1) return
    cancelAnimationFrame(flight)
    if (!fingers.size) moved = false
    fingers.set(e.pointerId, [e.clientX, e.clientY])
  })
  addEventListener('pointermove', (e) => {
    const was = fingers.get(e.pointerId)
    if (!was) return
    const at = [e.clientX, e.clientY]
    if (!moved && Math.hypot(at[0] - was[0], at[1] - was[1]) < 5) return
    if (!moved) {
      moved = true
      stage.classList.add('dragging')
    }
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1]
    if (other) {
      const r = stage.getBoundingClientRect()
      const mid = [(at[0] + other[0]) / 2 - r.x, (at[1] + other[1]) / 2 - r.y]
      zoomAt(...mid, Math.hypot(at[0] - other[0], at[1] - other[1]) / Math.hypot(was[0] - other[0], was[1] - other[1]))
      cam.x += (at[0] - was[0]) / 2
      cam.y += (at[1] - was[1]) / 2
    } else {
      cam.x += at[0] - was[0]
      cam.y += at[1] - was[1]
    }
    fingers.set(e.pointerId, at)
    apply()
  })
  for (const type of ['pointerup', 'pointercancel'])
    addEventListener(type, (e) => {
      fingers.delete(e.pointerId)
      if (!fingers.size) stage.classList.remove('dragging')
    })

  /* ---------------------------------------------------------------- choosing */

  const group = (s) => atlas.groups.find((g) => g.id === s.group)?.title ?? ''
  const slug = (id) => id.toLowerCase().replace(/[^a-z0-9]+/g, '-')

  function select(id, finding = null, { move = true } = {}) {
    if (now.flow && !now.flow.steps.some((x) => x.screen === id)) endFlow()
    now.screen = id
    now.finding = finding
    now.split = 100
    for (const [k, n] of frames) n.classList.toggle('on', k === id)
    mark()
    drawDetail()
    drawList()
    $('rail').classList.remove('open')
    $('menu').setAttribute('aria-expanded', 'false')
    setHash(finding ? `finding-${slug(finding)}` : `screen-${id}`)
    // The panel opening changes the canvas's width; aim once it has.
    if (move) requestAnimationFrame(() => look(byId.get(id)))
  }
  function mark() {
    for (const n of world.querySelectorAll('.area')) n.remove()
    for (const p of world.querySelectorAll('.pin')) p.classList.toggle('on', p.dataset.f === now.finding)
    const m = byId.get(now.screen)?.marks?.[now.finding]
    if (!m) return
    const a = el('div', { class: 'area' })
    a.style.cssText = `left:${m[0]}px;top:${m[1]}px;width:${m[2]}px;height:${m[3]}px`
    frames.get(now.screen).append(a)
  }
  function close() {
    now.screen = null
    now.finding = null
    for (const n of frames.values()) n.classList.remove('on')
    mark()
    $('detail').hidden = true
    drawList()
    setHash(now.flow ? `flow-${slug(now.flow.id)}` : '')
    detail()
  }

  function drawDetail() {
    const s = byId.get(now.screen)
    const box = $('detail')
    const found = atlas.findings.filter((f) => f.screen === s.id)
    const flows = atlas.flows.filter((f) => f.steps.some((x) => x.screen === s.id))
    const kind = [group(s), `${s.w} × ${s.h}`, s.theme === 'dark' ? 'dark theme' : null].filter(Boolean).join(', ')
    const parts = [
      el(
        'div',
        { class: 'top' },
        el('h2', {}, s.title),
        el('button', { class: 'close', 'aria-label': 'Close details', onclick: close }, '×'),
      ),
      el('section', {}, s.note && el('p', {}, s.note), el('p', { class: 'meta' }, kind), el('code', {}, s.route)),
      s.changed &&
        el(
          'label',
          {},
          el('h3', {}, 'Slide between after and before'),
          el('input', {
            type: 'range',
            min: 0,
            max: 100,
            value: 100 - now.split,
            'aria-valuetext': 'After',
            oninput: (e) => {
              now.split = 100 - e.target.value
              e.target.setAttribute('aria-valuetext', `${e.target.value}% before`)
              detail()
            },
          }),
        ),
      flows.length > 0 &&
        el(
          'section',
          {},
          el('h3', {}, 'Part of'),
          el(
            'div',
            { class: 'links' },
            ...flows.map((f) =>
              el(
                'button',
                {
                  onclick: () =>
                    playFlow(
                      f,
                      f.steps.findIndex((x) => x.screen === s.id),
                    ),
                },
                f.title,
              ),
            ),
          ),
        ),
      found.length > 0 &&
        el(
          'div',
          {},
          el('h3', {}, found.length === 1 ? 'One finding here' : `${found.length} findings here`),
          ...sorted(found).map(finding),
        ),
    ]
    box.replaceChildren(...parts.filter(Boolean))
    box.hidden = false
    const open = box.querySelector('.find.on')
    box.scrollTop = open && open.offsetTop > box.clientHeight * 0.6 ? open.offsetTop - 20 : 0
  }
  function finding(f) {
    const on = f.id === now.finding
    const part = (name, text) => text && el('section', {}, el('h3', {}, name), el('p', {}, text))
    return el(
      'div',
      { class: `find${on ? ' on' : ''}` },
      el(
        'button',
        { 'aria-expanded': String(on), onclick: () => select(now.screen, on ? null : f.id, { move: false }) },
        `${f.id}  ${f.title}`,
      ),
      el(
        'p',
        { class: 'tags' },
        el('span', { class: `state ${f.status}` }, STATUS[f.status] ?? cap(f.status)),
        `, ${f.severity}, ${f.kind}`,
      ),
      ...(on
        ? [
            part(f.status === 'fixed' ? 'What happened' : 'What happens', f.what),
            part(f.status === 'fixed' ? 'Why it mattered' : 'Why it matters', f.why),
            f.status === 'fixed' ? part('What changed', f.fix) : part('Suggestion', f.fix ?? f.suggestion),
            part('Not done because', f.reason),
            f.code?.length > 0 && el('section', {}, el('h3', {}, 'Code'), ...f.code.map((c) => el('code', {}, c))),
          ]
        : []),
    )
  }
  const STATUS = { fixed: 'Fixed', open: 'Open', declined: 'Left as it is' }
  const sorted = (list) => [...list].sort((a, b) => SEVERITY.indexOf(a.severity) - SEVERITY.indexOf(b.severity))

  /* ---------------------------------------------------------------- flows */

  function playFlow(f, step = 0) {
    now.flow = f
    if (now.tab !== 'flows') openTab($('tab-flows'))
    world.classList.add('flow')
    for (const [id, n] of frames)
      n.classList.toggle(
        'step',
        f.steps.some((x) => x.screen === id),
      )
    drawPath(f)
    $('walk').hidden = false
    goStep(step)
  }
  function goStep(i) {
    now.step = clamp(i, 0, now.flow.steps.length - 1)
    const s = now.flow.steps[now.step]
    $('step').textContent = `${now.step + 1} of ${now.flow.steps.length}. ${s.do ?? byId.get(s.screen).title}`
    $('prev').disabled = now.step === 0
    $('next').textContent = now.step === now.flow.steps.length - 1 ? 'Done' : 'Next'
    select(s.screen)
    setHash(`flow-${slug(now.flow.id)}`)
  }
  function endFlow() {
    now.flow = null
    world.classList.remove('flow')
    $('walk').hidden = true
    $('paths').replaceChildren()
    for (const n of world.querySelectorAll('.count')) n.remove()
  }
  function drawPath(f) {
    for (const n of world.querySelectorAll('.count')) n.remove()
    // From the side of one screen to the facing side of the next, bowed so a way back does not cover the way there.
    let d = ''
    for (let i = 1; i < f.steps.length; i++) {
      const [a, b] = [byId.get(f.steps[i - 1].screen), byId.get(f.steps[i].screen)]
      if (a === b) continue
      const across = a.x + a.w <= b.x || b.x + b.w <= a.x
      const dir = across ? Math.sign(b.x - a.x) : Math.sign(b.y - a.y)
      const [x1, y1] = across ? [dir > 0 ? a.x + a.w : a.x, a.y + a.h / 2] : [a.x + a.w / 2, dir > 0 ? a.y + a.h : a.y]
      const [x2, y2] = across ? [dir > 0 ? b.x : b.x + b.w, b.y + b.h / 2] : [b.x + b.w / 2, dir > 0 ? b.y : b.y + b.h]
      const reach = Math.max(60, Math.hypot(x2 - x1, y2 - y1) * 0.4)
      const [cx, cy] = across ? [reach * dir, 0] : [0, reach * dir]
      const head = 44
      d += `M${x1},${y1} C${x1 + cx},${y1 + cy} ${x2 - cx},${y2 - cy} ${x2},${y2} `
      d += across
        ? `m${-dir * head},${-head} l${dir * head},${head} l${-dir * head},${head} `
        : `m${-head},${-dir * head} l${head},${dir * head} l${head},${-dir * head} `
    }
    const path = (c) => {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      p.setAttribute('class', c)
      p.setAttribute('d', d)
      return p
    }
    $('paths').replaceChildren(path('edge'), path('line'))
    const at = new Map()
    f.steps.forEach((x, i) => at.set(x.screen, [...(at.get(x.screen) ?? []), i + 1]))
    for (const [id, list] of at) {
      const s = byId.get(id)
      list.forEach((nr, i) => {
        const c = el('div', { class: 'count' }, String(nr))
        c.style.cssText = `left:${s.x + i * 40}px;top:${s.y}px`
        world.append(c)
      })
    }
  }

  /* ---------------------------------------------------------------- the list */

  const has = (q, ...texts) => texts.some((t) => t?.toLowerCase().includes(q))
  function drawList() {
    const list = $('list')
    const keep = list.scrollTop
    const q = now.query.trim().toLowerCase()
    const out = []
    const chips = []
    if (now.tab === 'screens') {
      chips.push(['', 'All'], ...(atlas.compare ? [['changed', 'Changed']] : []), ['open', 'With open findings'])
      for (const g of atlas.groups) {
        const rows = atlas.screens.filter((s) => {
          if (s.group !== g.id || !has(q, s.title, s.note, s.route, g.title)) return false
          if (now.filter === 'changed') return s.changed
          if (now.filter === 'open') return atlas.findings.some((f) => f.screen === s.id && f.status === 'open')
          return true
        })
        if (!rows.length) continue
        out.push(el('h2', {}, g.title))
        for (const s of rows) {
          const n = atlas.findings.filter((f) => f.screen === s.id).length
          out.push(
            row(s.title, n ? `${n} finding${n > 1 ? 's' : ''}` : '', null, now.screen === s.id, () => select(s.id)),
          )
        }
      }
    } else if (now.tab === 'flows') {
      for (const f of atlas.flows)
        if (has(q, f.title, f.goal, f.persona))
          out.push(
            row(
              f.title,
              `${f.steps.length} steps`,
              [f.persona, f.goal].filter(Boolean).join(': '),
              now.flow === f,
              () => playFlow(f),
            ),
          )
    } else {
      const states = [...new Set(atlas.findings.map((f) => f.status))]
      chips.push(
        ['', `All ${atlas.findings.length}`],
        ...states.map((s) => [s, `${STATUS[s] ?? cap(s)} ${atlas.findings.filter((f) => f.status === s).length}`]),
        ...(atlas.paths.length ? [['paths', 'Paths walked']] : []),
      )
      if (now.filter === 'paths') {
        if (atlas.pathsNote) out.push(el('p', { class: 'lead' }, atlas.pathsNote))
        for (const p of atlas.paths)
          if (has(q, p.title, p.notes, p.persona))
            out.push(
              el(
                'div',
                { class: 'path' },
                el('p', {}, p.title),
                el(
                  'p',
                  {},
                  [p.persona, p.result, p.clicks ? `${p.clicks} clicks, shortest ${p.shortest}` : '']
                    .filter(Boolean)
                    .join(', '),
                ),
                p.notes && el('p', {}, p.notes),
              ),
            )
      } else {
        for (const sev of SEVERITY) {
          const rows = atlas.findings.filter(
            (f) =>
              f.severity === sev && (!now.filter || f.status === now.filter) && has(q, f.id, f.title, f.what, f.kind),
          )
          if (!rows.length) continue
          out.push(el('h2', {}, `${cap(sev)}, ${rows.length}`))
          for (const f of rows)
            out.push(
              row(
                `${f.id}  ${f.title}`,
                '',
                `${STATUS[f.status] ?? f.status}${f.screen ? `, ${group(byId.get(f.screen))}` : ''}`,
                now.finding === f.id,
                () => (f.screen ? select(f.screen, f.id) : loose(f)),
              ),
            )
        }
      }
    }
    if (!out.some((n) => !n.classList.contains('lead')))
      out.push(el('p', { class: 'none' }, 'Nothing matches. Clear the search or the filter.'))
    list.replaceChildren(...out)
    list.scrollTop = keep
    $('chips').replaceChildren(
      ...chips.map(([k, name]) =>
        el(
          'button',
          {
            'aria-pressed': String(now.filter === k),
            onclick: () => {
              now.filter = k
              drawList()
              $('chips').querySelector('[aria-pressed=true]')?.focus()
            },
          },
          name,
        ),
      ),
    )
  }
  const row = (name, n, sub, on, go) =>
    el(
      'button',
      { class: 'row', 'aria-current': on ? 'true' : undefined, onclick: go },
      el('span', {}, name),
      el('span', { class: 'n' }, n),
      sub && el('span', { class: 'sub' }, sub),
    )

  /* A finding about something no single screen shows. */
  function loose(f) {
    if (now.flow) endFlow()
    close()
    now.finding = f.id
    const box = $('detail')
    box.replaceChildren(
      el(
        'div',
        { class: 'top' },
        el('h2', {}, 'Across the product'),
        el('button', { class: 'close', 'aria-label': 'Close details', onclick: close }, '×'),
      ),
      finding(f),
    )
    box.hidden = false
    drawList()
  }

  /* ---------------------------------------------------------------- controls */

  const tabs = ['screens', 'flows', 'review'].map((t) => $(`tab-${t}`))
  function openTab(b) {
    now.tab = b.id.slice(4)
    now.filter = ''
    for (const t of tabs) {
      t.setAttribute('aria-selected', String(t === b))
      t.tabIndex = t === b ? 0 : -1
    }
    $('list').setAttribute('aria-labelledby', b.id)
    $('list').scrollTop = 0
    drawList()
  }
  for (const b of tabs) {
    b.addEventListener('click', () => openTab(b))
    b.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
      if (!d) return
      e.stopPropagation()
      const shown = tabs.filter((t) => !t.hidden)
      const to = shown[(shown.indexOf(b) + d + shown.length) % shown.length]
      openTab(to)
      to.focus()
    })
  }
  $('search').addEventListener('input', (e) => {
    now.query = e.target.value
    drawList()
  })
  $('menu').addEventListener('click', () =>
    $('menu').setAttribute('aria-expanded', String($('rail').classList.toggle('open'))),
  )
  stage.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#bar')) $('rail').classList.remove('open')
  })
  $('in').addEventListener('click', () => zoomBy(1.4))
  $('out').addEventListener('click', () => zoomBy(1 / 1.4))
  $('fit').addEventListener('click', () => {
    if (now.flow) endFlow()
    close()
    requestAnimationFrame(() => fit(true))
  })
  const version = (before) => {
    now.before = before
    $('show-before').setAttribute('aria-pressed', String(before))
    $('show-after').setAttribute('aria-pressed', String(!before))
    detail()
  }
  $('show-before').addEventListener('click', () => version(true))
  $('show-after').addEventListener('click', () => version(false))
  $('prev').addEventListener('click', () => goStep(now.step - 1))
  $('next').addEventListener('click', () => {
    if (now.step < now.flow.steps.length - 1) return goStep(now.step + 1)
    const steps = now.flow.steps.map((x) => byId.get(x.screen))
    endFlow()
    close()
    requestAnimationFrame(() => look(around(steps)))
  })
  addEventListener('keydown', (e) => {
    if (e.target.matches('input') || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === '+' || e.key === '=') zoomBy(1.4)
    else if (e.key === '-') zoomBy(1 / 1.4)
    else if (e.key === '0') $('fit').click()
    else if (e.key === 'Escape') {
      if (now.flow) endFlow()
      close()
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const d = e.key === 'ArrowRight' ? 1 : -1
      if (now.flow) goStep(now.step + d)
      else {
        const i = atlas.screens.findIndex((s) => s.id === now.screen)
        select(atlas.screens[clamp(i + d, 0, atlas.screens.length - 1)].id)
      }
    } else return
    e.preventDefault()
  })

  /* ---------------------------------------------------------------- links */

  let ours = ''
  function setHash(h) {
    ours = h
    if (location.hash.slice(1) !== h) history.replaceState(null, '', h ? `#${h}` : '#')
  }
  function openHash() {
    const h = location.hash.slice(1)
    if (!h || h === ours) return false
    const [, kind, id] = /^(screen|flow|finding)-(.+)$/.exec(h) ?? []
    if (kind === 'screen' && byId.has(id)) select(id)
    else if (kind === 'flow') {
      const f = atlas.flows.find((x) => slug(x.id) === id)
      if (!f) return false
      playFlow(f)
    } else if (kind === 'finding') {
      const f = atlas.findings.find((x) => slug(x.id) === id)
      if (!f) return false
      f.screen ? select(f.screen, f.id) : loose(f)
    } else return false
    return true
  }
}
