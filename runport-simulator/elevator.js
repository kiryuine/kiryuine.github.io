// The studio and the other Mapo floors have different renderers, but share one lift.
window.MapoLift = (() => {
  const floors = [
    ['4F', '탈의실'], ['3F', '사우나'], ['2F', '스튜디오'],
    ['1F', '로비'], ['B1', '웨이트'], ['B2', '카디오']
  ]
  // Call plates in each floor's local coordinates. The banks all face +X.
  const panels = {
    '4F': [[2.331, 1.02, 9.881]],
    '3F': [[.134, 1.04, 9.70], [.134, 1.04, 10.56]],
    '2F': [[2.531, 1.01, 16.517], [2.531, 1.01, 17.628]],
    '1F': [[2.26, 1.12, 7.38], [2.26, 1.12, 8.04]],
    'B1': [[5.747, 1.14, 19.8]],
    'B2': [[-.843, 1.067, 5.91]]
  }
  const root = new URL('./', document.currentScript.src)
  const file = location.protocol === 'file:'

  function destination(floor, quality) {
    const path = floor === '2F' ? (file ? 'mapo/index.html' : 'mapo/') : 'runport.html'
    const url = new URL(path, root)
    url.searchParams.set('quality', quality === 'low' ? 'low' : 'high')
    if (document.body.classList.contains('tour') || document.body.dataset.mode === 'tour') url.searchParams.set('mode', 'tour')
    if (floor !== '2F') url.searchParams.set('floor', floor)
    url.hash = 'lift'
    return url
  }

  function setup(floor, quality, show) {
    const button = document.createElement('button')
    button.type = 'button'
    button.id = 'callLift'
    button.hidden = true
    button.setAttribute('aria-label', '엘리베이터 층 선택')
    button.setAttribute('aria-keyshortcuts', 'V')
    button.setAttribute('aria-haspopup', 'dialog')
    button.innerHTML = '<svg viewBox="0 0 18 22" aria-hidden="true"><path d="M4 8l5-5 5 5M4 14l5 5 5-5"/></svg>엘리베이터<kbd>V</kbd>'

    const dialog = document.createElement('dialog')
    dialog.id = 'liftDialog'
    dialog.setAttribute('aria-labelledby', 'liftTitle')
    dialog.innerHTML = '<div class="liftHeading"><h2 id="liftTitle">층 선택</h2><button type="button" class="liftClose" aria-label="닫기" autofocus>×</button></div><div class="liftList"></div>'
    dialog.querySelector('.liftClose').onclick = () => dialog.close()
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return
      const rect = dialog.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) dialog.close()
    })
    for (const [id, name] of floors) {
      const choice = document.createElement('button')
      choice.type = 'button'
      choice.innerHTML = '<b>' + id + '</b>' + name
      if (id === floor) {
        choice.disabled = true
        choice.setAttribute('aria-label', id + ' ' + name + ' 현재 층')
        choice.title = '현재 층'
      } else {
        choice.onclick = () => {
          const host = window.frameElement?.matches('iframe[data-launched]') ? parent : window
          host.location.assign(destination(id, quality()))
        }
      }
      dialog.querySelector('.liftList').append(choice)
    }
    document.body.append(button, dialog)

    function open() {
      if (!document.querySelector('dialog[open]')) show(dialog)
    }
    button.onclick = open
    // Native dialog navigation must not activate the game's movement or view shortcuts.
    window.addEventListener('keydown', event => {
      if (dialog.open) {
        event.stopImmediatePropagation()
        return
      }
      if (button.hidden || event.code !== 'KeyV' || event.repeat || event.isComposing ||
          event.metaKey || event.altKey || event.ctrlKey || event.shiftKey ||
          document.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      open()
    }, true)
    window.addEventListener('pagehide', () => { if (dialog.open) dialog.close() })
    function update(x, z, active) {
      const near = active && panels[floor].some(([px, , pz]) =>
        x >= px - .15 && (floor !== '3F' || x < 1.78) && (x-px)**2 + (z-pz)**2 <= 1.85**2)
      if (button.hidden === near) button.hidden = !near
    }
    return { open, update, get paused() { return dialog.open } }
  }

  function annex({floor, mode, select, views, current, camera}) {
    const quality = new URLSearchParams(location.search).get('quality')
    const lift = setup(floor, () => quality, dialog => mode.showPanel(dialog))
    if (location.hash === '#lift') select(views.findIndex(([name]) => name === '엘리베이터'))
    function update() {
      lift.update(mode.position.x, mode.position.z, !mode.paused && current() !== '평면')
      requestAnimationFrame(update)
    }
    update()

    // A tap or a centered first-person click on the physical panel also calls the lift.
    const canvas = document.querySelector('canvas')
    const point = mode.position.clone()
    let press
    canvas.addEventListener('pointerdown', event => {
      press = event.button === 0 ? {id: event.pointerId, x: event.clientX, y: event.clientY} : null
    }, true)
    canvas.addEventListener('pointercancel', () => { press = null })
    canvas.addEventListener('pointerup', event => {
      const start = press
      press = null
      if (!start || start.id !== event.pointerId || mode.paused || current() === '평면' ||
          Math.hypot(start.x - event.clientX, start.y - event.clientY) > 9) return
      const looking = document.body.classList.contains('looking')
      const x = looking ? 0 : event.clientX * 2 / innerWidth - 1
      const y = looking ? 0 : 1 - event.clientY * 2 / innerHeight
      point.set(x, y, .5).unproject(camera).sub(camera.position).normalize()
      if (point.x >= -.1) return
      for (const [px, py, pz] of panels[floor]) {
        const distance = (px - camera.position.x) / point.x
        if (distance < 0 || distance > 2.25 || (floor === '3F' && mode.position.x >= 1.78)) continue
        if (Math.abs(camera.position.z + point.z * distance - pz) > .115 ||
            Math.abs(camera.position.y + point.y * distance - py) > .205) continue
        event.stopImmediatePropagation()
        event.preventDefault()
        lift.open()
        break
      }
    }, true)
  }
  return {setup, annex}
})()
