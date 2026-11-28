import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { AuthScreen } from './components/AuthScreen';
import { EditorScreen } from './components/EditorScreen';
import { Header, type Screen } from './components/Header';
import { TextsScreen } from './components/TextsScreen';
import { ToastProvider } from './components/Toast';
import { useTheme } from './theme';
import type { AuthUser, DocumentFull } from './types';

function readScreen(): Screen {
  return window.location.hash.startsWith('#/texts') ? 'texts' : 'editor';
}

type AuthState = 'checking' | 'guest' | 'authenticated';

export default function App() {
  const { theme, toggle } = useTheme();
  const [authState, setAuthState] = useState<AuthState>('checking');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>(readScreen);
  const [openedDocument, setOpenedDocument] = useState<DocumentFull | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [maxWords, setMaxWords] = useState(10_000);
  const [provider, setProvider] = useState<string>('');

  useEffect(() => {
    const onHashChange = () => setScreen(readScreen());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Проверяем сохранённую сессию до первой отрисовки приложения.
  useEffect(() => {
    let cancelled = false;
    api
      .me()
      .then((result) => {
        if (cancelled) return;
        setUser(result.user);
        setAuthState('authenticated');
      })
      .catch(() => {
        if (cancelled) return;
        setAuthState('guest');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (authState !== 'authenticated') return;
    api
      .health()
      .then((health) => {
        setMaxWords(health.limits.maxWords);
        setProvider(health.provider);
      })
      .catch(() => undefined);
  }, [authState]);

  const handleAuthenticated = useCallback((authenticatedUser: AuthUser) => {
    setUser(authenticatedUser);
    setAuthNotice(null);
    setAuthState('authenticated');
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      /* даже если запрос не прошёл, локально выходим */
    }
    setUser(null);
    setOpenedDocument(null);
    setAuthState('guest');
    setAuthNotice('Вы вышли из аккаунта.');
    window.location.hash = '#/';
  }, []);

  const refreshDocuments = useCallback(() => setRefreshToken((value) => value + 1), []);
  const consumeOpened = useCallback(() => setOpenedDocument(null), []);

  const handleOpen = useCallback((document: DocumentFull) => {
    setOpenedDocument(document);
    window.location.hash = '#/';
    setScreen('editor');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  if (authState === 'checking') {
    return (
      <div className="auth-page">
        <p className="muted">Проверяем сессию…</p>
      </div>
    );
  }

  if (authState === 'guest' || !user) {
    return (
      <ToastProvider>
        <AuthScreen onAuthenticated={handleAuthenticated} notice={authNotice} />
      </ToastProvider>
    );
  }

  return (
    <ToastProvider>
      <div className="app">
        <Header
          screen={screen}
          theme={theme}
          onToggleTheme={toggle}
          user={user}
          onLogout={handleLogout}
        />
        <main className="container">
          {screen === 'editor' ? (
            <EditorScreen
              openedDocument={openedDocument}
              onOpenedConsumed={consumeOpened}
              onDocumentsChanged={refreshDocuments}
              maxWords={maxWords}
              provider={provider}
            />
          ) : (
            <TextsScreen refreshToken={refreshToken} onOpen={handleOpen} />
          )}
        </main>
      </div>
    </ToastProvider>
  );
}
