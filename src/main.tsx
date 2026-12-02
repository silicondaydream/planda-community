import { h, render } from 'preact'
import './styles/constants.css'
import './shared/tokens.css'
import './shared/app.css'
import './shared/kit.css'
import './app/theme.css'
import Planda from './app/App'

render(h(Planda, {}), document.getElementById('app')!)

// Offline: the app opens from this device when there's no network (public/sw.js).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}
