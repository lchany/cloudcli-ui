import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  getCodexSubagent,
  type CodexSubagentThreadDetail,
} from './subagentApi';
import {
  clampSubagentDrawerWidth,
  popSubagentPath,
  pushSubagentPath,
  shouldPollSubagent,
  type SubagentPathEntry,
} from './subagentState';

const DRAWER_STORAGE_KEY = 'cloudcli-subagent-drawer-width';

function readPathFromLocation(): SubagentPathEntry[] {
  if (typeof window === 'undefined') return [];
  const statePath = window.history.state?.subagentPath;
  if (Array.isArray(statePath) && statePath.every((entry) => (
    entry && typeof entry.threadId === 'string' && typeof entry.label === 'string'
  ))) {
    return statePath;
  }
  const threadId = new URLSearchParams(window.location.search).get('subagent');
  return threadId ? [{ threadId, label: 'Sub-agent' }] : [];
}

function replaceUrlForPath(path: SubagentPathEntry[], mode: 'push' | 'replace'): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  const current = path[path.length - 1];
  if (current) url.searchParams.set('subagent', current.threadId);
  else url.searchParams.delete('subagent');
  window.history[mode === 'push' ? 'pushState' : 'replaceState'](
    { ...window.history.state, subagentPath: path },
    '',
    url,
  );
}

export function useSubagentDrawer(parentSessionId: string | null) {
  const [path, setPath] = useState<SubagentPathEntry[]>(readPathFromLocation);
  const [detail, setDetail] = useState<CodexSubagentThreadDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isStale, setIsStale] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => (
    typeof document === 'undefined' || !document.hidden
  ));
  const requestRef = useRef<AbortController | null>(null);
  const previousParentRef = useRef(parentSessionId);
  const [width, setWidthState] = useState(() => {
    if (typeof window === 'undefined') return 720;
    const saved = Number(window.localStorage.getItem(DRAWER_STORAGE_KEY));
    return clampSubagentDrawerWidth(Number.isFinite(saved) && saved > 0 ? saved : window.innerWidth * 0.56, window.innerWidth);
  });
  const current = path[path.length - 1] ?? null;
  const currentThreadId = current?.threadId;

  const refresh = useCallback(async (quiet = false) => {
    if (!parentSessionId || !currentThreadId) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    if (!quiet) setLoading(true);
    try {
      const next = await getCodexSubagent(parentSessionId, currentThreadId, controller.signal);
      setDetail(next);
      setError(null);
      setIsStale(false);
    } catch (requestError) {
      if ((requestError as Error).name !== 'AbortError') {
        setError(requestError instanceof Error ? requestError.message : 'Unable to load sub-agent.');
        setIsStale(quiet);
      }
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        if (!quiet) setLoading(false);
      }
    }
  }, [currentThreadId, parentSessionId]);

  useEffect(() => {
    setDetail(null);
    void refresh();
    return () => requestRef.current?.abort();
  }, [currentThreadId, parentSessionId, refresh]);

  const pollingEnabled = shouldPollSubagent(detail?.status, path.length > 0);
  useEffect(() => {
    if (!pollingEnabled || !pageVisible) return;
    const timer = window.setInterval(() => void refresh(true), 2_000);
    return () => window.clearInterval(timer);
  }, [pageVisible, pollingEnabled, refresh]);

  useEffect(() => {
    const onVisibilityChange = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    const onPopState = () => setPath(readPathFromLocation());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (previousParentRef.current === null && parentSessionId !== null) {
      previousParentRef.current = parentSessionId;
      return;
    }
    if (previousParentRef.current !== parentSessionId) {
      setPath([]);
      setDetail(null);
      replaceUrlForPath([], 'replace');
      previousParentRef.current = parentSessionId;
    }
  }, [parentSessionId]);

  useEffect(() => {
    const onResize = () => setWidthState((currentWidth) => (
      clampSubagentDrawerWidth(currentWidth, window.innerWidth)
    ));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const open = useCallback((threadId: string, label = 'Sub-agent', nested = false) => {
    setPath((previous) => {
      const next = nested
        ? pushSubagentPath(previous, { threadId, label })
        : [{ threadId, label }];
      replaceUrlForPath(next, 'push');
      return next;
    });
  }, []);

  const close = useCallback(() => {
    setPath((previous) => {
      const next = popSubagentPath(previous);
      replaceUrlForPath(next, 'replace');
      if (next.length === 0) setDetail(null);
      return next;
    });
  }, []);

  const dismiss = useCallback(() => {
    setPath([]);
    setDetail(null);
    replaceUrlForPath([], 'replace');
  }, []);

  const setWidth = useCallback((nextWidth: number) => {
    const clamped = clampSubagentDrawerWidth(nextWidth, window.innerWidth);
    setWidthState(clamped);
    window.localStorage.setItem(DRAWER_STORAGE_KEY, String(clamped));
  }, []);

  return useMemo(() => ({
    isOpen: path.length > 0,
    path,
    detail,
    loading,
    error,
    isStale,
    width,
    open,
    close,
    dismiss,
    refresh: () => refresh(false),
    setWidth,
  }), [path, detail, loading, error, isStale, width, open, close, dismiss, refresh, setWidth]);
}
