// The "AI" tab: model, start / add / cancel, status. Plain DOM, no framework.
import type { Detect } from './detect'
import { MODELS, getModel, setModel } from './models'

export function renderPanel(el: HTMLElement, detect: Detect): () => void {
  el.innerHTML = `
    <div class="cai">
      <label>Model <select class="cai-model"></select></label>
      <div class="cai-buttons">
        <button class="cai-start">Detect in view</button>
        <button class="cai-accept">Add</button>
        <button class="cai-cancel">Cancel</button>
      </div>
      <p class="cai-status"></p>
    </div>`
  const $ = <T extends HTMLElement>(s: string) => el.querySelector(s) as T
  const select = $<HTMLSelectElement>('.cai-model')
  const start = $<HTMLButtonElement>('.cai-start')
  const accept = $<HTMLButtonElement>('.cai-accept')
  const cancel = $<HTMLButtonElement>('.cai-cancel')
  const status = $<HTMLParagraphElement>('.cai-status')

  for (const m of MODELS) select.add(new Option(m.label, m.id, false, m.id === getModel().id))
  select.onchange = () => setModel(select.value)
  start.onclick = () => void detect.start()
  accept.onclick = () => detect.accept()
  cancel.onclick = () => detect.cancel()

  const paint = () => {
    const s = detect.status
    const busy = s === 'capturing' || s === 'encoding' || s === 'decoding'
    start.disabled = busy
    select.disabled = s !== 'idle' && s !== 'error'
    accept.disabled = busy || !detect.lines.length
    cancel.disabled = s === 'idle'
    status.textContent = detect.message
    status.classList.toggle('cai-error', s === 'error')
  }
  paint()
  return detect.subscribe(paint)
}
