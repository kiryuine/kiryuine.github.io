// Run node _touch/build.mjs from this directory. The original public 9.2
// core remains available for cached clients and is the immutable build input.
import fs from 'node:fs'
import {gzipSync, gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {Script} from 'node:vm'
const hash = bytes => createHash('sha256').update(bytes).digest('hex').slice(0,32)
const read = file => fs.readFileSync(file,'utf8')
const manifest = JSON.parse(read('bundle.json'))
assert.equal(manifest.format,3)
assert(['9.2','9.2.1'].includes(manifest.revision))
function part({id,n,ext='bin'}) {
  const data=fs.readFileSync('parts/'+id+'.'+ext)
  assert.equal(hash(data),id)
  if (n) assert.equal(data.length,n)
  return data
}
let core=gunzipSync(part({id:'0fdac836763dff0f742168960d37db1f'})).toString()
const media=manifest.media.map(f=>{
  const mime={png:'image/png',jpg:'image/jpeg',webp:'image/webp'}[f.ext]
  assert(mime||f.ext==='dat')
  return (mime?'data:'+mime+';base64,':'')+part(f).toString('base64')
})
const assemble=()=>core.replace(/@@ATELIER(\d+)@@/g,(_,i)=>media[i])
assert.equal(hash(assemble()),'05df39134a03b1df981fdc6124eab265')
function edit(from,to){
  assert.equal(core.split(from).length,2,'Expected one 9.2 hook: '+from)
  core=core.replace(from,()=>to)
}
edit('content="width=1280"','content="width=device-width, initial-scale=1, viewport-fit=cover"')
edit('</style></head><body><canvas id="space">','</style><style id="touchStyles" media="not all">\n'+read('_touch/mobile.css')+'\n</style></head><body><canvas id="space">')
// On touch screens bound automatic resolution without changing the user's
// fast/fine choices or the exported screenshot resolution.
edit('return Math.min(r,Math.sqrt((a?54e5:e?105e4:268e4)/(A*t))',
     'return Math.min(touchUI&&!a&&!e?Math.min(1.2,r):r,Math.sqrt((a?54e5:e||touchUI?105e4:268e4)/(A*t))')
// Keep the original collision, item, history and action handlers. Add the
// stick vector before normalisation so diagonal motion stays speed-limited.
edit('a=t("KeyD")-t("KeyA"),e=t("KeyW")-t("KeyS")',
     'a=t("KeyD")-t("KeyA")+(touchUI?.x||0),e=t("KeyW")-t("KeyS")+(touchUI?.y||0)')
edit('b=t("ShiftLeft","ShiftRight")?3370:1580','b=t("ShiftLeft","ShiftRight")?3370:1580+(touchUI?.boost||0)')
edit('!k.view.seat&&(k.keys.has("ControlLeft")','!k.view.seat&&(touchUI?.low||k.keys.has("ControlLeft")')
edit('function na(){k.keys.clear()','function na(){touchUI?.stop(),k.keys.clear()')
edit('if(!A.isPrimary||fr||A.button>2','if(!A.isPrimary&&!(touchUI&&A.pointerType==="touch")||fr||A.button>2')
edit('A.clientY-t.by)<3)return;if(t.moved=!0,t.type==="rifle"',
     'A.clientY-t.by)<(touchUI&&A.pointerType==="touch"?7:3))return;if(t.moved=!0,touchUI?.drag(t,A))return;if(t.type==="rifle"')
// Keep catalogue scrolling native. Tapping still adds the item in the chosen room.
edit('k.panel!=="catalog"||!At(k)||!t.isPrimary','k.panel!=="catalog"||!At(k)||touchUI&&t.pointerType==="touch"||!t.isPrimary')
edit('r.textContent!==n&&(r.textContent=n)','if(touchUI)n=touchUI.readout(n);r.textContent!==n&&(r.textContent=n)')
edit('k.ready=!0,NE(k,','k.ready=!0,touchUI?.ready(),NE(k,')
edit('await mG();let A=AA("space")',`await mG();
touchUI=installTouch({
  state:k, act:Fa(Gp), look:eJ, turn:Av, pan:wc, zoom:ju, motion:K2, kit:Hz,
  design:()=>At(k), drag:()=>fr, cancelDrag:()=>Yz(true),
  use:()=>evA({code:'KeyE',key:'e',target:AA('stage'),preventDefault(){}},Qp)
});
let A=AA("space")`)
edit('}ivA().catch(A=>','}\nlet touchUI;\n'+read('_touch/mobile.js')+'\nivA().catch(A=>')
new Script(core.split('<script id="program">')[1].split('</script>')[0])
const source=assemble()
assert(!/@@ATELIER|file:\/\/\/|\/Users\/|window\.studio\s*=|127\.0\.0\.1:/.test(source))
const packed=gzipSync(core,{level:8})
assert.equal(gunzipSync(packed).toString(),core)
const id=hash(packed)
manifest.files[0]={id,n:packed.length}
Object.assign(manifest,{revision:'9.2.1',id:hash(source),len:source.length})
fs.writeFileSync('parts/'+id+'.bin',packed)
fs.writeFileSync('bundle.json',JSON.stringify(manifest))
console.log(manifest.revision,manifest.id,id,packed.length)
