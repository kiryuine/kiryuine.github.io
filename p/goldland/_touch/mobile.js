// Mobile controls use the existing scene's action dispatcher and camera.
// No game state, thumbnails or user data are duplicated in the toolbar.
function installTouch(engine) {
  const media = matchMedia('(any-pointer: coarse), (max-width: 790px)')
  const touchDevice = navigator.maxTouchPoints > 0 && matchMedia('(hover: none)').matches
  if (!media.matches && !touchDevice) return
  const {state, act, design, kit} = engine
  const byId = name => document.getElementById(name)
  const root = byId('root'), stage = byId('stage'), view = byId('viewport')
  const modal = byId('modal')
  byId('touchStyles').media = 'all'
  const hud = document.createElement('div')
  hud.id = 'touchHud'
  hud.innerHTML = `
    <div id="stick" role="group" aria-label="이동 스틱" aria-describedby="touchHint">
      <i></i><i></i><i></i><i></i><span></span>
    </div>
    <div id="touchAim"></div>
    <div id="touchButtons">
      <button id="touchLow" aria-pressed="false">앉기</button>
      <button id="touchUse">사용</button>
    </div>
    <button id="touchStop" data-do="haltWalk">걷기 중지</button>
    <div id="touchHint" role="status"></div>
    <nav id="touchQuick" aria-label="빠른 도구"></nav>`
  view.append(hud)
  byId('bar').insertAdjacentHTML('beforeend',`
    <div id="touchHead">
      <button id="touchAudio" data-do="sound"></button>
      <button id="touchMore" aria-label="전체 메뉴" aria-haspopup="dialog">
        <svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
      </button>
    </div>`)
  const menu = document.createElement('dialog')
  menu.id='touchMenu'
  menu.setAttribute('aria-label','전체 메뉴')
  document.body.append(menu)
  const stick=byId('stick'), knob=stick.querySelector('span'), low=byId('touchLow')
  const hint=byId('touchHint'), use=byId('touchUse'), quick=byId('touchQuick')
  const audio=byId('touchAudio')
  const input={x:0,y:0,boost:0,low:false,drag,stop,ready,
    readout:s=>s.replace('클릭 발사　R 장전','탭 발사').replace('휠 배율','두 손가락 확대').replace('R 장전','장전').replace('R키로 장전하세요','장전 버튼을 누르세요')}
  let held=null, home, pinch=null, hinted='', armed=false
  const fingers=new Map()
  const point=e=>({x:e.clientX,y:e.clientY})
  function release() {
    held=null
    input.x=input.y=input.boost=0
    stick.classList.remove('held')
    knob.style.transform=''
  }
  function crouch(on) {
    input.low=on
    low.textContent=armed?'장전':on?'서기':'앉기'
    low.setAttribute('aria-pressed',String(on))
  }
  function stop() {
    release()
    crouch(false)
  }
  function abort() {
    stop()
    pinch=null
    fingers.clear()
    if (engine.drag()?.start.pointerType==='touch') engine.cancelDrag()
  }
  function blocked() {
    return !state.ready||state.busy||state.compare||state.peek||modal.open||menu.open
  }
  function steer(e) {
    if (held!==e.pointerId) return
    if (blocked()||design()||state.panel) return release()
    const x=e.clientX-home.x,y=e.clientY-home.y
    const len=Math.hypot(x,y)
    const scale=Math.min(home.radius,len)/Math.max(len,1)
    knob.style.transform='translate('+x*scale+'px,'+y*scale+'px)'
    const speed=Math.max(0,Math.min(1,(len/home.radius-.13)/.87))/Math.max(1,len)
    input.x=x*speed
    input.y=-y*speed
    input.boost=Math.min(1790,Math.max(0,(len/home.radius-1.28)*2100))
  }
  stick.addEventListener('pointerdown',e=>{
    if (held!==null||blocked()||e.button!==0) return
    e.preventDefault()
    stick.setPointerCapture(e.pointerId)
    held=e.pointerId
    const b=stick.getBoundingClientRect()
    home={x:b.left+b.width/2,y:b.top+b.height/2,radius:b.width*.34}
    stick.classList.add('held')
    steer(e)
    hint.hidden=true
  })
  stick.addEventListener('pointermove',steer)
  for (const name of ['pointerup','pointercancel','lostpointercapture'])
    stick.addEventListener(name,e=>{if (held===e.pointerId) release()})
  // Secondary pointers do not consistently produce click events while walking.
  function onPress(button,run) {
    button.addEventListener('pointerdown',e=>{
      if (e.button!==0||blocked()) return
      e.preventDefault()
      run()
    })
    button.addEventListener('click',e=>{if (!e.detail&&!blocked()) run()})
  }
  onPress(low,()=>armed?act('ifLoad'):crouch(!input.low))
  onPress(use,()=>armed?act('ifFire'):engine.use())
  hud.oncontextmenu=e=>e.preventDefault()
  function drag(d,e) {
    if (e.pointerType!=='touch'||!['tap','rifle'].includes(d.type)) return false
    const dx=e.clientX-d.lx,dy=e.clientY-d.ly
    d.lx=e.clientX
    d.ly=e.clientY
    hint.hidden=true
    if (design()) {
      if (state.view.mode==='plan') engine.pan(dx,dy)
      else engine.turn(dx/34,dy/23)
    } else {
      if (state.broadcast?.director) act('ifTrack')
      const gain=Math.min(3.7,Math.max(2.2,1300/Math.min(stage.clientWidth,stage.clientHeight)))
      engine.look(dx*gain,dy*gain*(stage.clientHeight>stage.clientWidth ? .68 : 1),true)
    }
    return true
  }
  function pair() {
    const [a,b]=fingers.values()
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.max(12,Math.hypot(a.x-b.x,a.y-b.y))}
  }
  stage.addEventListener('pointerdown',e=>{
    if (e.pointerType!=='touch'||blocked()||state.spotPicking||e.target.closest('button:not(#spinHandle)')) return
    fingers.set(e.pointerId,point(e))
    if (fingers.size<2) return
    e.stopImmediatePropagation()
    stage.setPointerCapture(e.pointerId)
    if (fingers.size===2) {
      // Restore the pre-drag snapshot if a second finger lands on a moving item.
      if (engine.drag()) engine.cancelDrag()
      pinch=pair()
      hint.hidden=true
    }
  },true)
  stage.addEventListener('pointermove',e=>{
    if (!fingers.has(e.pointerId)) return
    fingers.set(e.pointerId,point(e))
    if (!pinch||fingers.size!==2||blocked()) return
    e.stopImmediatePropagation()
    const prev=pinch, rect=stage.getBoundingClientRect()
    pinch=pair()
    const factor=Math.min(1.6,Math.max(.625,pinch.d/prev.d)), rifle=kit()
    if (rifle?.scope) {
      rifle.zoom=Math.max(2,Math.min(8,rifle.zoom*factor))
      engine.motion()
    } else {
      if (design()) engine.pan(pinch.x-prev.x,pinch.y-prev.y)
      engine.zoom(factor,(pinch.x-rect.left)/rect.width,(pinch.y-rect.top)/rect.height)
    }
  },true)
  for (const name of ['pointerup','pointercancel','lostpointercapture'])
    stage.addEventListener(name,e=>{
      if (fingers.delete(e.pointerId)) pinch=fingers.size===2?pair():null
    },true)
  window.addEventListener('blur',abort)
  window.addEventListener('pagehide',abort)
  window.addEventListener('resize',abort)
  document.addEventListener('visibilitychange',()=>{if (document.hidden) abort()})
  byId('space').addEventListener('webglcontextlost',abort)

  // Reuse current labels, actions, and pressed states without duplicating IDs.
  function copyButton(src,label) {
    const b=document.createElement('button')
    b.dataset.do=src.dataset.do
    if (src.dataset.value!=null) b.dataset.value=src.dataset.value
    b.disabled=src.disabled
    if (src.hasAttribute('aria-pressed')) b.setAttribute('aria-pressed',src.getAttribute('aria-pressed'))
    const icon=src.querySelector('svg')
    if (icon) b.append(icon.cloneNode(true))
    const text=document.createElement('span')
    text.textContent=label||src.querySelector('span')?.textContent||src.title.split(' · ')[0]
    b.setAttribute('aria-label',text.textContent)
    b.append(text)
    return b
  }
  const select=s=>document.querySelector(s)
  function update() {
    const top=design(), win=state.view.mode==='window'
    const gun=!!kit()?.equipped
    if (gun!==armed) {
      armed=gun
      crouch(false)
      use.textContent=armed?'발사':'사용'
      hud.classList.toggle('armed',armed)
    }
    if (top||state.panel||state.hidden||blocked()) stop()
    hud.classList.toggle('guided',!!state.guide)
    if (state.guide||state.broadcast?.menu||state.broadcast?.shade) release()
    hud.classList.toggle('windowMode',win)
    const carry=select('#side .carryHelp')
    if (carry?.querySelector('svg')) carry.textContent='사진을 누르면 선택한 공간에 가구가 추가됩니다.'
    for (const sub of document.querySelectorAll('#side .sub')) {
      if (sub.textContent.includes('마우스로 시선을 맞추고 E'))
        sub.textContent='문과 창, 서랍을 직접 누르거나 화면 중앙에 맞추고 ‘사용’을 누르세요.'
      if (sub.textContent.includes('F로 마우스 시선'))
        sub.textContent='화면을 밀어 둘러보고 스틱을 움직여 걸어 보세요. 바닥을 누르면 그곳까지 이동합니다.'
    }
    for (const sub of document.querySelectorAll('#side .hint')) {
      if (sub.textContent.includes('[ ] 로 이 세계')) sub.textContent='원하는 창가를 누르면 그 위치로 이동합니다.'
    }
    const speaker=select('#fileTools .audioToggle')
    if (speaker) {
      audio.replaceChildren(speaker.querySelector('svg').cloneNode(true))
      audio.setAttribute('aria-label',speaker.getAttribute('aria-label').split(' · ')[0])
      audio.setAttribute('aria-pressed',speaker.getAttribute('aria-pressed'))
    }
    for (const b of byId('modes').querySelectorAll('button')) {
      const text=b.querySelector('span')
      if (text) text.textContent=b.dataset.value==='tour'?'투어':'건축'
    }
    const items=top?['design','layouts','materials','catalog','objects']:
      ['sites','tourDoors','mode','power','mini']
    const buttons=[]
    for (const item of items) {
      const src=select(({mode:'#dock [data-do=mode]',power:'#modeTools .power-action',mini:win?'#sceneTitle .location[data-value=windows]':'#modeTools .mini-switch'})[item]||
        '#dock [data-value="'+item+'"]')
      if (src) buttons.push(copyButton(src,item==='power'?'조명':item==='mini'?(win?'다른 창':'미니맵'):''))
    }
    if (win&&buttons.length<5) {
      const b=copyButton(select('#dock [data-do=mode]'),'다른 창')
      b.dataset.do='panel'
      b.removeAttribute('aria-pressed')
      b.dataset.value='windows'
      buttons.push(b)
    }
    quick.replaceChildren(...buttons)
    if (!state.ready||state.panel||state.hidden||state.compare||modal.open) return
    const key=top?'design':'tour'
    if (win||!byId('ifDesk').hidden) hint.hidden=true
    else if (hinted!==key) {
      hinted=key
      hint.hidden=false
      hint.textContent=top?'빈 곳을 끌어 보기 · 두 손가락으로 확대 및 이동':'왼쪽 스틱으로 이동 · 화면을 밀어 둘러보기'
      hint.getAnimations().forEach(a=>{a.cancel();a.play()})
    }
  }
  function openMenu() {
    if (blocked()) return
    abort()
    menu.innerHTML=`<header><b>Goldland</b><button aria-label="메뉴 닫기">닫기</button></header>
      <section></section><section></section><section></section>
      <details><summary>터치 조작법</summary>
        <p>왼쪽 스틱으로 걷고, 바깥쪽까지 밀면 뛰어요. 다른 손으로 화면을 밀어 시선을 돌리세요. 두 손가락을 벌리면 확대됩니다.</p>
        <p>바닥을 누르면 그곳으로 걸어갑니다. 문과 스위치를 직접 누르거나 가운데 점에 맞추고 ‘사용’을 누르세요. ‘앉기’를 한 번 더 누르면 일어납니다.</p>
        <p>건축 모드에서는 가구를 끌어 옮기고 빈 곳을 밀어 집을 돌려 보세요. 두 손가락으로 화면을 옮기거나 확대할 수 있어요.</p>
        <p>왼쪽 위 Goldland에서 월드를 선택하세요. IF WORLD에서 장면 이름을 누르면 사건 목록이 열립니다. 사냥총은 화면을 밀어 조준하고 ‘발사’와 ‘장전’으로 조작하세요.</p>
      </details>`
    const groups=menu.querySelectorAll('section')
    for (const b of byId('dock').querySelectorAll('button')) groups[0].append(copyButton(b))
    for (const b of document.querySelectorAll('#modeTools button:not(.focusPlay),#steer [data-do=resetView],#compass button')) {
      if (b.matches('.full-tool')&&!document.fullscreenEnabled&&!document.webkitFullscreenEnabled) continue
      const label=({resetView:'시점 초기화',hide:'도구 숨기기',orient:'북쪽 정렬',collect:'여러 개',cutCycle:'절단 높이'})[b.dataset.do]
      if (b.dataset.do==='resetView'&&groups[1].querySelector('[data-do=resetView]')) continue
      groups[1].append(copyButton(b,label))
    }
    for (const b of byId('fileTools').querySelectorAll('button:not(.audioToggle)')) {
      groups[2].append(copyButton(b,({info:'공간 안내',drawings:'도면 대조',photo:'화면 저장',help:'PC 조작법'})[b.dataset.do]))
    }
    menu.showModal()
    menu.scrollTop=0
  }
  byId('touchMore').onclick=openMenu
  menu.addEventListener('click',e=>{
    if (e.target.closest('button')) menu.close()
    if (e.target===menu) {
      const r=menu.getBoundingClientRect()
      if (e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) menu.close()
    }
  })
  function ready() {
    update()
    const observer=new MutationObserver(update)
    for (const name of ['dock','modeTools','fileTools','ifDesk'])
      observer.observe(byId(name),{childList:true})
    observer.observe(modal,{attributes:true,attributeFilter:['open']})
    observer.observe(root,{attributes:true,attributeFilter:['class','data-panel','data-mode']})
    observer.observe(byId('modeTools'),{subtree:true,attributes:true,attributeFilter:['aria-pressed']})
  }
  return input
}
