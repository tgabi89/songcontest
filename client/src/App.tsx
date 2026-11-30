import { usePath } from './lib/router';
import { Home } from './pages/Home';
import { Host } from './pages/Host';
import { Player } from './pages/Player';

export function App() {
  const path = usePath();
  const join = /^\/join\/([a-z]+)\/?$/i.exec(path);
  const play = /^\/play\/([a-z]+)\/?$/i.exec(path);

  if (path === '/host' || path === '/host/') return <Host />;
  if (play) return <Player code={play[1].toUpperCase()} />;
  return <Home initialCode={join?.[1] ?? new URLSearchParams(location.search).get('code') ?? ''} />;
}
