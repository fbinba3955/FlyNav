import { useCallback, useEffect, useState } from 'react';
import { ping } from '../lib/api';
import { isPrivateHostname, type NetworkChannel } from '../lib/utils';

export type NetworkModePreference = 'auto' | 'lan' | 'wan';

const STORAGE_KEY = 'flynav:network-mode';

function readStoredMode(): NetworkModePreference | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'auto' || raw === 'lan' || raw === 'wan') {
      return raw;
    }
  } catch {
    // Ignore storage errors (private mode / SSR)
  }
  return null;
}

export interface UseNetworkModeOptions {
  defaultMode?: NetworkModePreference;
  lanProbeUrl?: string;
}

export interface UseNetworkModeResult {
  mode: NetworkModePreference;
  effectiveMode: NetworkChannel;
  probing: boolean;
  setMode: (next: NetworkModePreference) => void;
  toggleChannel: () => void;
}

export function useNetworkMode(
  options: UseNetworkModeOptions = {},
): UseNetworkModeResult {
  const { defaultMode = 'auto', lanProbeUrl = '' } = options;

  const [mode, setModeState] = useState<NetworkModePreference>(() => {
    return readStoredMode() ?? defaultMode;
  });

  const [detectedChannel, setDetectedChannel] = useState<NetworkChannel>(() => {
    if (typeof window === 'undefined') return 'wan';
    return isPrivateHostname(window.location.hostname) ? 'lan' : 'wan';
  });

  const [probing, setProbing] = useState(false);

  // Sync default mode from settings if user hasn't stored a personal preference yet
  useEffect(() => {
    if (!readStoredMode() && defaultMode) {
      setModeState(defaultMode);
    }
  }, [defaultMode]);

  useEffect(() => {
    if (mode !== 'auto') {
      setProbing(false);
      return;
    }

    let cancelled = false;
    const hostIsPrivate =
      typeof window !== 'undefined' && isPrivateHostname(window.location.hostname);

    if (hostIsPrivate) {
      setDetectedChannel('lan');
      return;
    }

    const probeTarget = lanProbeUrl.trim();
    if (!probeTarget) {
      setDetectedChannel('wan');
      return;
    }

    setProbing(true);
    void ping(probeTarget, 1400).then((res) => {
      if (cancelled) return;
      setDetectedChannel(res.ok ? 'lan' : 'wan');
      setProbing(false);
    });

    return () => {
      cancelled = true;
    };
  }, [mode, lanProbeUrl]);

  const setMode = useCallback((next: NetworkModePreference) => {
    setModeState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const effectiveMode: NetworkChannel =
    mode === 'auto' ? detectedChannel : mode;

  const toggleChannel = useCallback(() => {
    setMode(effectiveMode === 'lan' ? 'wan' : 'lan');
  }, [effectiveMode, setMode]);

  return {
    mode,
    effectiveMode,
    probing,
    setMode,
    toggleChannel,
  };
}
