/**
 * Mode discret automatique (cf. `useDiscreet`) : actif à l'ouverture et après
 * le délai d'inactivité choisi (aucun si « jamais »). L'onglet masqué compte
 * comme inactif : au retour, le délai écoulé est vérifié (les minuteries sont
 * ralenties en arrière-plan).
 */
export default defineNuxtPlugin(() => {
  const discreet = useDiscreet()
  let timer: ReturnType<typeof setTimeout> | undefined
  let hiddenAt: number | undefined

  const delayMs = () => discreet.settings.value.delay * 60_000
  const arm = () => {
    clearTimeout(timer)
    if (delayMs() > 0 && !discreet.masked.value) timer = setTimeout(() => discreet.mask(), delayMs())
  }

  // À l'ouverture : délai automatique choisi, ou mode discret laissé actif avant le rechargement.
  if (delayMs() > 0 || wasDiscreetActive()) discreet.mask()

  for (const event of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) {
    window.addEventListener(event, arm, { passive: true })
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now()
      return
    }
    if (hiddenAt !== undefined && delayMs() > 0 && Date.now() - hiddenAt >= delayMs()) discreet.mask()
    hiddenAt = undefined
    arm()
  })
  watch([discreet.masked, () => discreet.settings.value.delay], arm, { immediate: true })

  // Flou des « X » du masque : surlignage CSS (Custom Highlight API), sans toucher au DOM
  // géré par Vue. Navigateurs sans cette API : « X » nets, toujours masqués.
  const HIGHLIGHT = 'finemix-masked'
  const supported = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined'
  let observer: MutationObserver | undefined
  let frame = 0
  const scan = () => {
    frame = 0
    const ranges: Range[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue ?? ''
      for (let start = text.indexOf(MASK_CHAR); start !== -1; start = text.indexOf(MASK_CHAR, start)) {
        let end = start
        while (text[end] === MASK_CHAR) end++
        if (end - start < MASK_MIN_RUN) {
          start = end
          continue
        }
        const range = new Range()
        range.setStart(node, start)
        range.setEnd(node, end)
        ranges.push(range)
        start = end
      }
    }
    CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges))
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(scan)
  }
  watch(discreet.masked, (masked) => {
    if (!supported) return
    if (masked) {
      observer ??= new MutationObserver(schedule)
      observer.observe(document.body, { subtree: true, childList: true, characterData: true })
      schedule()
    } else {
      observer?.disconnect()
      cancelAnimationFrame(frame)
      frame = 0
      CSS.highlights.delete(HIGHLIGHT)
    }
  }, { immediate: true })
})
