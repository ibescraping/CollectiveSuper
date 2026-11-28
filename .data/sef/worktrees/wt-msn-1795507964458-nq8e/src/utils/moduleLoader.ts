/**
 * Client-Side Lightweight Module Loader & Lazy Wrapper
 * Provides safe dynamic component loading, error recovery, prefetching on hover,
 * and idle memory optimization to keep the browser shell snappy.
 */

import React, { useState, useEffect, useRef } from 'react';

export type ClientModuleState = 'IDLE' | 'LOADING' | 'READY' | 'ERROR';

export interface ModuleLoadOptions {
  timeoutMs?: number;
  retryCount?: number;
}

const moduleCache = new Map<string, React.ComponentType<any>>();
const prefetchInProgress = new Set<string>();

/**
 * Preload a dynamic import on intent (e.g., hover over navigation link).
 */
export function prefetchModule(moduleId: string, importFn: () => Promise<{ default: React.ComponentType<any> }>): void {
  if (moduleCache.has(moduleId) || prefetchInProgress.has(moduleId)) return;
  prefetchInProgress.add(moduleId);
  importFn()
    .then(mod => {
      moduleCache.set(moduleId, mod.default);
    })
    .catch(() => {
      // Non-blocking prefetch failure
    })
    .finally(() => {
      prefetchInProgress.delete(moduleId);
    });
}

/**
 * React hook to lazily resolve a heavy module with loading & error fallbacks.
 */
export function useLazyModule<T extends React.ComponentType<any>>(
  moduleId: string,
  importFn: () => Promise<{ default: T }>,
  options: ModuleLoadOptions = {}
): {
  Component: T | null;
  state: ClientModuleState;
  error: string | null;
  retry: () => void;
} {
  const [state, setState] = useState<ClientModuleState>(() => {
    return moduleCache.has(moduleId) ? 'READY' : 'IDLE';
  });
  const [error, setError] = useState<string | null>(null);
  const [Component, setComponent] = useState<T | null>(() => {
    return (moduleCache.get(moduleId) as T) || null;
  });

  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const load = () => {
    if (moduleCache.has(moduleId)) {
      setComponent(moduleCache.get(moduleId) as T);
      setState('READY');
      setError(null);
      return;
    }

    setState('LOADING');
    setError(null);

    const timeoutMs = options.timeoutMs || 15000;
    const timeoutPromise = new Promise<{ default: T }>((_, reject) =>
      setTimeout(() => reject(new Error(`Module ${moduleId} load timed out after ${timeoutMs}ms`)), timeoutMs)
    );

    Promise.race([importFn(), timeoutPromise])
      .then(mod => {
        if (!isMounted.current) return;
        moduleCache.set(moduleId, mod.default);
        setComponent(mod.default);
        setState('READY');
      })
      .catch(err => {
        if (!isMounted.current) return;
        setError(err?.message || 'Failed to load module');
        setState('ERROR');
      });
  };

  useEffect(() => {
    if (!Component && state === 'IDLE') {
      load();
    }
  }, [moduleId]);

  return { Component, state, error, retry: load };
}

/**
 * Clean unused cached modules when memory pressure occurs.
 */
export function clearModuleCache(preserveIds: string[] = []): void {
  for (const key of moduleCache.keys()) {
    if (!preserveIds.includes(key)) {
      moduleCache.delete(key);
    }
  }
}
