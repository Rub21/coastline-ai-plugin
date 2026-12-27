// Entry of the plugin: the editor does `import(url)` and calls `activate`.
import { API_VERSION, type Plugin } from './api'
import { Detect } from './detect'
import { renderPanel } from './panel'

const plugin: Plugin = {
  id: 'coastline-ai',
  name: 'Coastline AI',
  version: '0.1.0',
  apiVersion: API_VERSION,
  activate(api) {
    const detect = new Detect(api)
    api.addPanel({ id: 'ai', title: 'AI', render: (el) => renderPanel(el, detect) })
  },
}

export default plugin
