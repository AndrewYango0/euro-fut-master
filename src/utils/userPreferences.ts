import { useCallback, useEffect, useState } from 'react';
import { SavedSimSlip } from '../types/football';

const STORAGE_KEY = 'euro_fut_master_prefs_v2';

export type ThemeMode = 'light' | 'dark';

export interface UserPreferencesState {
  themeMode: ThemeMode;
  pinnedMatchIds: string[];
  favoriteClubIds: string[];
  favoriteCardIds: string[];
  savedSlips: SavedSimSlip[];
}

const DEFAULT_PREFS: UserPreferencesState = {
  themeMode: 'light',
  pinnedMatchIds: [],
  favoriteClubIds: [],
  favoriteCardIds: [],
  savedSlips: [],
};

function readPrefs(): UserPreferencesState {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw);
    return {
      themeMode: parsed.themeMode === 'dark' || parsed.themeMode === 'light' ? parsed.themeMode : 'light',
      pinnedMatchIds: Array.isArray(parsed.pinnedMatchIds) ? parsed.pinnedMatchIds : [],
      favoriteClubIds: Array.isArray(parsed.favoriteClubIds) ? parsed.favoriteClubIds : [],
      favoriteCardIds: Array.isArray(parsed.favoriteCardIds) ? parsed.favoriteCardIds : [],
      savedSlips: Array.isArray(parsed.savedSlips) ? parsed.savedSlips : [],
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function useUserPreferences() {
  const [prefs, setPrefs] = useState<UserPreferencesState>(() => {
    const initial = readPrefs();
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = initial.themeMode;
    }
    return initial;
  });

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = prefs.themeMode;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore quota errors in restricted webviews
    }
  }, [prefs]);

  const toggleThemeMode = useCallback(() => {
    setPrefs((prev) => ({
      ...prev,
      themeMode: prev.themeMode === 'light' ? 'dark' : 'light',
    }));
  }, []);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setPrefs((prev) => ({
      ...prev,
      themeMode: mode,
    }));
  }, []);

  const togglePinnedMatch = useCallback((matchId: string) => {
    setPrefs((prev) => ({
      ...prev,
      pinnedMatchIds: prev.pinnedMatchIds.includes(matchId)
        ? prev.pinnedMatchIds.filter((id) => id !== matchId)
        : [matchId, ...prev.pinnedMatchIds],
    }));
  }, []);

  const toggleFavoriteClub = useCallback((clubId: string) => {
    setPrefs((prev) => ({
      ...prev,
      favoriteClubIds: prev.favoriteClubIds.includes(clubId)
        ? prev.favoriteClubIds.filter((id) => id !== clubId)
        : [clubId, ...prev.favoriteClubIds],
    }));
  }, []);

  const toggleFavoriteCard = useCallback((cardId: string) => {
    setPrefs((prev) => ({
      ...prev,
      favoriteCardIds: prev.favoriteCardIds.includes(cardId)
        ? prev.favoriteCardIds.filter((id) => id !== cardId)
        : [cardId, ...prev.favoriteCardIds],
    }));
  }, []);

  const saveSimSlip = useCallback((slip: SavedSimSlip) => {
    setPrefs((prev) => ({
      ...prev,
      savedSlips: [slip, ...prev.savedSlips].slice(0, 30),
    }));
  }, []);

  const deleteSimSlip = useCallback((slipId: string) => {
    setPrefs((prev) => ({
      ...prev,
      savedSlips: prev.savedSlips.filter((s) => s.id !== slipId),
    }));
  }, []);

  const clearSavedSlips = useCallback(() => {
    setPrefs((prev) => ({ ...prev, savedSlips: [] }));
  }, []);

  return {
    prefs,
    toggleThemeMode,
    setThemeMode,
    togglePinnedMatch,
    toggleFavoriteClub,
    toggleFavoriteCard,
    saveSimSlip,
    deleteSimSlip,
    clearSavedSlips,
  };
}
