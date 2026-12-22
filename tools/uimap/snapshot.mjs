/* Runs INSIDE the page (page.evaluate). Freezes what is on screen into plain markup: no script, no
 * listeners, form state written into attributes, every <canvas> turned into a picture, the scroll
 * position of every scrolled box kept. Unlike a screenshot the result stays sharp at any zoom and
 * its text can be selected and read.
 *
 * Returns the parts; capture.mjs collects the assets and build.mjs writes one HTML file per screen.
 */
export function snapshot(strip) {
  for (const sel of strip) for (const el of document.querySelectorAll(sel)) el.remove()

  // Form state lives in properties; the markup only knows attributes.
  for (const el of document.querySelectorAll('input')) {
    if (el.type === 'checkbox' || el.type === 'radio') el.toggleAttribute('checked', el.checked)
    else if (el.type !== 'file' && el.type !== 'password') el.setAttribute('value', el.value)
  }
  for (const el of document.querySelectorAll('textarea')) el.textContent = el.value
  for (const el of document.querySelectorAll('option')) el.toggleAttribute('selected', el.selected)

  for (const c of document.querySelectorAll('canvas')) {
    const img = document.createElement('img')
    for (const a of c.attributes) if (a.name !== 'width' && a.name !== 'height') img.setAttribute(a.name, a.value)
    img.setAttribute('alt', '')
    const { width, height } = getComputedStyle(c)
    img.style.width = width
    img.style.height = height
    img.style.maxWidth = 'none'
    try {
      const data = c.toDataURL('image/webp', 0.9)
      if (data.length > 100) img.setAttribute('src', data)
    } catch {
      // A tainted canvas leaves an empty box of the right size.
    }
    c.replaceWith(img)
  }

  for (const el of document.querySelectorAll('body *'))
    if (el.scrollTop > 0 || el.scrollLeft > 0) el.setAttribute('data-snap-scroll', `${el.scrollTop},${el.scrollLeft}`)

  const body = document.body.cloneNode(true)
  for (const el of body.querySelectorAll('script,noscript,template,link,meta,style')) el.remove()
  for (const el of body.querySelectorAll('*')) {
    for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name)
    // A frozen link would navigate the frame away from the frozen screen.
    if (el.tagName === 'A' && el.hasAttribute('href')) {
      el.setAttribute('data-href', el.getAttribute('href'))
      el.removeAttribute('href')
    }
  }

  const sheets = []
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    try {
      sheets.push({ href: sheet.href || '', text: [...sheet.cssRules].map((r) => r.cssText).join('\n') })
    } catch {
      // Another origin's stylesheet cannot be read.
    }
  }

  const attrs = (el) => [...el.attributes].filter((a) => !/^on/i.test(a.name)).map((a) => [a.name, a.value])
  return {
    url: location.href,
    title: document.title,
    width: innerWidth,
    height: innerHeight,
    pageScroll: document.scrollingElement?.scrollTop ?? 0,
    htmlAttrs: attrs(document.documentElement),
    bodyAttrs: attrs(document.body),
    markup: body.innerHTML,
    sheets,
  }
}
