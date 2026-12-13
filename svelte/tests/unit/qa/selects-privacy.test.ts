import {describe, expect, it, vi} from 'vitest';
import type {ViteDevServer} from 'vite';
import {redlineSelects} from '../../../vite/redlineSelects';

function request(options: {address?: string; url?: string; method?: string; headers?: Record<string,string | undefined>} = {}) {
  const use = vi.fn();
  redlineSelects('no-local-shots')({middlewares: {use}} as unknown as ViteDevServer);
  const req = {
    method: options.method ?? 'GET',
    headers: {host: '127.0.0.1:5174', ...options.headers},
    url: options.url ?? '/redline-selects/available',
    socket: {remoteAddress: options.address ?? '127.0.0.1'},
  };
  const res = {statusCode: 200, setHeader: vi.fn(), end: vi.fn()};
  const next = vi.fn();
  use.mock.calls[0][0](req, res, next);
  return {res, next};
}

describe('private dev media', () => {
  it.each(['127.0.0.1', '::1', '::ffff:127.0.0.1'])('answers local availability on %s without caching', address => {
    const {res} = request({address, headers: {origin:'http://127.0.0.1:5174'}});
    expect(res.statusCode).toBe(200);
    expect(res.end).toHaveBeenCalledWith('false');
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  });

  it.each([
    {address:'192.0.2.1'},
    {headers: {host:'studio.example'}},
    {headers: {host:'localhost.example:5174'}},
    {headers: {'x-forwarded-for':'192.0.2.1'}},
    {headers: {forwarded:'host=studio.example'}},
    {headers: {origin:'https://example.test'}},
    {headers: {'sec-fetch-site':'cross-site'}},
    {url:'/redline-selects/unknown.mp4'},
    {method:'POST'}
  ])('does not expose local shots or availability to %o', options => {
    const {res, next} = request(options);
    expect(res.statusCode).toBe(404);
    expect(next).not.toHaveBeenCalled();
  });

  it('leaves normal app URLs alone', () => {
    expect(request({url:'/app'}).next).toHaveBeenCalledOnce();
  });
});
