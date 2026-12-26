// A portable local viewer. Load only the current sheet, as an entire report
// decoded at once can take several gigabytes. All links work without scripts.
const escape = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export function gallery(title, { files, language }) {
  const tr = (ru, en) => (language === 'en' ? en : ru)
  const root = tr('Хронос', 'Chronos')
  let last
  const nav = files
    .map(({ file, title, chapterTitle, chapter, width, height, camps = [] }, i) => {
      if (!/^\d+-[a-z0-9-]+\.png$/.test(file)) throw Error('Invalid PNG file name')
      const first = last !== chapter
      last = chapter
      const label =
        first && (title !== chapterTitle || files[i + 1]?.chapter === chapter)
          ? `<h2>${escape(chapterTitle)}</h2>`
          : ''
      return (
        label +
        `<a href="${file}" title="${width} × ${height}" data-search="${escape([chapterTitle, title, ...camps].join(' '))}"><small>${String(i + 1).padStart(2, '0')}</small><span>${escape(title)}</span></a>`
      )
    })
    .join('\n')
  return `<!doctype html><html lang="${language === 'en' ? 'en' : 'ru'}"><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)} · ${root}</title>
<style>
*{box-sizing:border-box}body{margin:0;height:100dvh;display:grid;grid-template-columns:clamp(260px,23vw,380px) 1fr;font:15px/1.4 system-ui;color:#172632;background:#e4e4dc}
aside{background:#f8f7f0;border-right:1px solid #c3c7c0;display:flex;flex-direction:column;min-height:0}header{padding:20px 18px 12px;border-bottom:1px solid #cccfc9}b{font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#6f2d32}h1{font-size:20px;line-height:1.2;margin:7px 0 15px;overflow-wrap:anywhere}
input{background:white;font:inherit;width:100%;padding:8px 12px;border:1px solid #c4c7bd;border-radius:5px}nav{overflow:auto;padding:8px 0 16px}h2{margin:16px 18px 6px;color:#586b73;font-size:12px;text-transform:uppercase;letter-spacing:.8px}
a{color:inherit;text-decoration:none}nav a{padding:9px 18px;display:flex;gap:10px}small{opacity:.7;font-variant-numeric:tabular-nums}nav a:hover,button:hover{background:#e8e8df}nav a[aria-current]{background:#25474c;color:white}
main{min-width:0;min-height:0;display:grid;grid-template-rows:auto 1fr}section{display:flex;align-items:center;gap:6px;padding:11px 18px;background:#f7f6ef;border-bottom:1px solid #c8ccc3}strong{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}button,section a{cursor:pointer;background:#fff;border:1px solid #ced2c9;padding:6px 11px;border-radius:4px;font:inherit}section a{color:#25474c;font-weight:600}article{overflow:auto;text-align:center;padding:16px}img{max-width:100%;box-shadow:0 2px 10px #2334;cursor:zoom-in}img.zoom{max-width:none;cursor:zoom-out}[hidden]{display:none!important}
@media(max-width:720px){body{grid-template-columns:1fr;grid-template-rows:34dvh 66dvh}header{padding:8px 12px}h1{font-size:16px;margin:2px 0 6px}article{padding:8px}section{padding:7px}nav a{padding:6px 12px}}
</style>
<aside><header><b>${root} &nbsp;·&nbsp; ${files.length} PNG</b><h1>${escape(title)}</h1><input type="search" placeholder="${tr('Альянс, страна, фронт или раздел', 'Alliance, country, front or section')}"></header><nav>${nav}</nav></aside>
<main><section><strong></strong><button aria-label="${tr('Назад', 'Previous')}">←</button><button aria-label="${tr('Вперёд', 'Next')}">→</button><a target="_blank" rel="noopener">PNG ↗</a></section><article><img alt=""></article></main>
<script>
const links = Array.from(document.querySelectorAll('nav a')), filter = document.querySelector('input'), image = document.querySelector('img'), buttons = document.querySelectorAll('button')
let active
function openSheet(link) {
 if (!link) return
 active?.removeAttribute('aria-current')
 active=link
 active.setAttribute('aria-current','page')
 active.scrollIntoView({block:'nearest'})
 document.querySelector('strong').textContent=image.alt=link.lastElementChild.textContent
 image.className=''
 image.src=document.querySelector('section a').href=active.href
 image.parentNode.scrollTo(0,0)
}
function move(delta) {
 const list=links.filter(a=>!a.hidden), i=list.indexOf(active)
 openSheet(list[(i+delta+list.length)%list.length])
}
for(const link of links) link.onclick=e=>{if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey){e.preventDefault();openSheet(link)}}
filter.oninput=()=>{
 const q=filter.value.toLowerCase().trim()
 for (const a of links) a.hidden=!a.dataset.search.toLowerCase().includes(q)
 for (const h of document.querySelectorAll('h2')) h.hidden=!!q
 if(active?.hidden)openSheet(links.find(a=>!a.hidden))
}
buttons[0].onclick=()=>move(-1)
buttons[1].onclick=()=>move(1)
document.onkeydown=e=>{if(e.target!==filter&&['ArrowLeft','ArrowRight'].includes(e.key))move(e.key==='ArrowLeft'?-1:1)}
image.onclick=e=>{
 const x=e.offsetX/image.width, y=e.offsetY/image.height, viewer=image.parentNode
 image.classList.toggle('zoom')
 viewer.scrollTo(x*image.width-viewer.clientWidth/2,y*image.height-viewer.clientHeight/2)
}
openSheet(links[0])
</script></html>`
}
