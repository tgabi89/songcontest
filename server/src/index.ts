import { createApp } from './app.js';
import { config, lanAddresses } from './config.js';
import { DeezerProvider } from './music/deezer.js';
import { MockProvider } from './music/mock.js';

const provider = config.musicProvider === 'mock' ? new MockProvider() : new DeezerProvider();
const { http, stop } = createApp({ provider });

http.listen(config.port, config.host, () => {
  console.log(`🎵 Gbor's Song Contest running on http://localhost:${config.port} (music: ${provider.name})`);
  for (const ip of lanAddresses()) console.log(`   on your network: http://${ip}:${config.port}`);
});

const shutdown = () => {
  stop();
  http.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
