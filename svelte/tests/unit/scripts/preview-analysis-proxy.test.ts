import { expect, test, vi } from 'vitest';
import { essentiaDevProxyPlugin, analysisProxyConfigFromEnv } from '../../../vite/essentiaDevProxy';

test('production preview installs the same guarded API handlers as the dev server',()=>{
  const plugin=essentiaDevProxyPlugin(analysisProxyConfigFromEnv({},'development'));
  expect(plugin.configurePreviewServer).toBe(plugin.configureServer);
  const use=vi.fn();
  const configure=plugin.configurePreviewServer as (server:unknown)=>unknown;
  configure({middlewares:{use}});
  expect(use.mock.calls.map(call=>call[0])).toEqual([
    '/__api/media','/__api/gate','/__api/storage/upload','/__api/analyze'
  ]);
});
