import { createRoot } from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import './styles.css';
import { App } from './App';
import { api } from './api';
import * as store from './store';
import { runCommand } from './commands';
import * as terms from "./terminals";

createRoot(document.getElementById('root')!).render(<App />);
api.connect();

// Handy for debugging from DevTools (F12): __tmt.store.useStore.getState()
(window as any).__tmt = { store, api, runCommand, terms };
