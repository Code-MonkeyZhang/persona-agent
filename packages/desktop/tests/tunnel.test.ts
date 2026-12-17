import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { startTunnel, stopTunnel, getTunnelStatus } from '@/lib/api';

/**
 * Stub window.api so getBaseUrl() resolves to a known URL.
 * log is required too because a failed request is reported through it.
 */
const TEST_BASE_URL = 'http://localhost:9999';

/** 构造连接事实快照，current 与 local 指向同一条就绪的本机连接 */
const TEST_SNAPSHOT = {
  current: { hostId: 'local', address: TEST_BASE_URL, status: 'connected' },
  local: { hostId: 'local', address: TEST_BASE_URL, status: 'connected' },
};

function setupWindowApi() {
  Object.defineProperty(globalThis, 'window', {
    value: {
      api: {
        getConnection: vi.fn().mockResolvedValue(TEST_SNAPSHOT),
        log: vi.fn(),
      },
    },
    writable: true,
  });
}

describe('API Tunnel Functions', () => {
  beforeEach(() => {
    setupWindowApi();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('startTunnel', () => {
    it('calls POST /api/tunnel/start', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'starting' }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const result = await startTunnel();
      expect(result.status).toBe('starting');
      expect(mockFetch).toHaveBeenCalledWith(
        `${TEST_BASE_URL}/api/tunnel/start`,
        expect.objectContaining({ method: 'POST' })
      );
    });

    it('throws on non-ok response', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
          json: () => Promise.reject(new SyntaxError('Unexpected end of JSON input')),
        })
      );

      await expect(startTunnel()).rejects.toThrow(
        'Failed to start tunnel: 500'
      );
    });
  });

  describe('stopTunnel', () => {
    it('calls POST /api/tunnel/stop', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        })
      );

      const result = await stopTunnel();
      expect(result.success).toBe(true);
    });
  });

  describe('getTunnelStatus', () => {
    it('calls GET /api/tunnel/status and returns running', async () => {
      const mockResponse = {
        status: 'running',
        url: 'https://abc.trycloudflare.com',
        error: null,
        health: 'healthy',
        onlineDevices: [],
      };
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve(mockResponse),
        })
      );

      const result = await getTunnelStatus();
      expect(result.status).toBe('running');
      expect(result.url).toBe('https://abc.trycloudflare.com');
    });

    it('returns error status from server', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () =>
            Promise.resolve({
              status: 'error',
              url: null,
              error: 'Binary not found',
              health: 'unknown',
              onlineDevices: [],
            }),
        })
      );

      const result = await getTunnelStatus();
      expect(result.status).toBe('error');
      expect(result.error).toBe('Binary not found');
    });

    it('throws on non-ok response', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 400,
          json: () => Promise.reject(new SyntaxError('Unexpected end of JSON input')),
        })
      );

      await expect(getTunnelStatus()).rejects.toThrow(
        'Failed to get tunnel status: 400'
      );
    });
  });
});
