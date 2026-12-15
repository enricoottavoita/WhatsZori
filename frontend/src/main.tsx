import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { windowKind } from './lib/window';

// One bundle, several windows: the main one, its notifications, chats opened on their own, and two
// empty pages Go parks a window on to free memory (the notifications between bursts, the main
// window asleep in the tray). Each loads only its own code, and the empty ones load nothing.
if (windowKind !== 'main') document.documentElement.dataset.window = windowKind;

async function start(): Promise<ReactNode | null> {
  if (windowKind === 'idle' || windowKind === 'sleep') return null;
  await Promise.all([import('./theme/tokens.css'), import('./theme/base.css')]);
  if (windowKind === 'toast') {
    const { ToastApp } = await import('./toast/ToastApp');
    return <ToastApp />;
  }
  if (windowKind === 'chat') {
    const { ChatWindowApp } = await import('./app/ChatWindowApp');
    return <ChatWindowApp />;
  }
  const { App } = await import('./app/App');
  return <App />;
}

void start().then((app) => {
  if (app) createRoot(document.getElementById('root')!).render(<StrictMode>{app}</StrictMode>);
});
