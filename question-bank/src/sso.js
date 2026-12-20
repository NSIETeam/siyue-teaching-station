import {createHash} from 'node:crypto';

const digest = value => createHash('sha256').update(value).digest('hex');

/**
 * 主站统一登录校验：把会话令牌交给教研室身份源（打印站 5082 的 /api/me）确认。
 * 结果按令牌哈希缓存，避免把明文令牌放进内存字典的键里。
 */
export function createSsoVerifier({upstream, timeoutMs = 5000, ttlMs = 60_000, negativeTtlMs = 10_000, fetchImpl = fetch} = {}) {
  if (!upstream) return null;
  const cache = new Map();
  const unavailable = () => Object.assign(new Error('身份服务暂时不可用，请稍后再试'), {status: 503});

  return {
    async verify(token) {
      const key = digest(token);
      const now = Date.now();
      const hit = cache.get(key);
      if (hit && now - hit.at < hit.ttl) return hit.value;

      let response;
      try {
        response = await fetchImpl(upstream, {
          headers: {Authorization: 'Bearer ' + token, Accept: 'application/json'},
          signal: AbortSignal.timeout(timeoutMs),
          redirect: 'error'
        });
      } catch { throw unavailable(); }

      if (response.status === 401 || response.status === 403) {
        cache.set(key, {at: now, ttl: negativeTtlMs, value: null});
        return null;
      }
      if (!response.ok) throw unavailable();

      const profile = await response.json().catch(() => null);
      if (!profile?.id) return null;
      const value = {
        id: String(profile.id),
        name: String(profile.name ?? '').slice(0, 160),
        role: profile.role === 'admin' ? 'admin' : 'teacher',
        mustChangePassword: profile.mustChangePassword === true
      };
      cache.set(key, {at: now, ttl: ttlMs, value});
      if (cache.size > 2000) for (const [k, v] of cache) if (now - v.at >= v.ttl) cache.delete(k);
      return value;
    }
  };
}
