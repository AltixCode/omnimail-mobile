import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api } from "../services/api";
import { runAction } from "../services/feedback";
import {
  DEFAULT_PREFERENCES,
  Preferences,
  mergePreferences,
  parsePreferences,
} from "../services/preferences";
import { getCachedPreferences, setCachedPreferences } from "../services/storage";
import { useAuth } from "./AuthContext";
import { useTheme } from "./ThemeContext";

interface PreferencesContextValue {
  preferences: Preferences;
  update: (patch: Partial<Preferences>) => Promise<void>;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

/** Settings shared with the web app: stored on the server, cached on the device. */
export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, user } = useAuth();
  const { setMode } = useTheme();
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const current = useRef(preferences);
  // Bumped by every local change, so a slow initial load cannot undo it.
  const revision = useRef(0);

  const apply = useCallback((next: Preferences) => {
    current.current = next;
    setPreferences(next);
    void setCachedPreferences(next);
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      current.current = DEFAULT_PREFERENCES;
      setPreferences(DEFAULT_PREFERENCES);
      return;
    }
    let alive = true;
    const startedAt = revision.current;
    const stillWanted = () => alive && revision.current === startedAt;
    (async () => {
      const cached = parsePreferences(await getCachedPreferences());
      if (!stillWanted()) return;
      current.current = cached;
      setPreferences(cached);
      try {
        const res = await api.preferences.get();
        if (stillWanted()) apply(mergePreferences(DEFAULT_PREFERENCES, res.preferences));
      } catch (err) {
        console.warn("Could not load preferences:", err);
      }
    })();
    return () => {
      alive = false;
    };
  }, [isAuthenticated, user?.id, apply]);

  useEffect(() => {
    setMode(preferences.theme);
  }, [preferences.theme, setMode]);

  const update = useCallback(
    async (patch: Partial<Preferences>) => {
      const before = current.current;
      const next = mergePreferences(before, patch);
      revision.current += 1;
      apply(next);
      await runAction({
        label: "Save setting",
        success: null,
        run: () => api.preferences.save(patch),
        onFinalFailure: () => apply(before),
        onRetrySuccess: () => apply(next),
      });
    },
    [apply],
  );

  return (
    <PreferencesContext.Provider value={{ preferences, update }}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  const context = useContext(PreferencesContext);
  if (!context) throw new Error("usePreferences must be used within a PreferencesProvider");
  return context;
}
