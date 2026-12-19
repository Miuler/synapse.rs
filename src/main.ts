import { mount } from 'svelte'
import '@app/styles/app.css'
import App from '@app/App.svelte'
import { startMainThreadProbe } from '@shared/lib/perf-probe'
import { installTextUndo } from '@shared/lib/text-undo'
import { installExternalLinks } from '@shared/lib/external-link'

if (import.meta.env.DEV || import.meta.env.VITE_SYNAPSE_IPC_LOG === '1') startMainThreadProbe()
installTextUndo()
installExternalLinks()

const app = mount(App, {
  target: document.getElementById('app')!,
})

export default app
