import { FolderOpen, LogOut, Moon, PenLine, Sun } from 'lucide-react';
import type { Theme } from '../theme';
import type { AuthUser } from '../types';

export type Screen = 'editor' | 'texts';

interface HeaderProps {
  screen: Screen;
  theme: Theme;
  onToggleTheme: () => void;
  user: AuthUser;
  onLogout: () => void;
}

export function Header({ screen, theme, onToggleTheme, user, onLogout }: HeaderProps) {
  return (
    <header className="app-header">
      <div className="header-inner">
        <a className="brand" href="#/">
          <span className="brand-dot" aria-hidden="true" />
          <span className="brand-text">Сокрытие плагиата с помощью ИИ</span>
          <span className="brand-emoji" aria-hidden="true">🙂</span>
        </a>

        <nav className="nav" aria-label="Основная навигация">
          <a
            className={`nav-link${screen === 'editor' ? ' is-active' : ''}`}
            href="#/"
            aria-current={screen === 'editor' ? 'page' : undefined}
            aria-label="Редактор"
          >
            <PenLine size={18} aria-hidden="true" />
            <span className="nav-label">Редактор</span>
          </a>
          <a
            className={`nav-link${screen === 'texts' ? ' is-active' : ''}`}
            href="#/texts"
            aria-current={screen === 'texts' ? 'page' : undefined}
            aria-label="Мои тексты"
          >
            <FolderOpen size={18} aria-hidden="true" />
            <span className="nav-label">Мои тексты</span>
          </a>

          <span className="nav-divider" aria-hidden="true" />

          <span className="user-chip" title={user.phoneFormatted}>
            {user.phoneFormatted}
          </span>

          <button
            type="button"
            className="icon-btn"
            onClick={onLogout}
            aria-label="Выйти из аккаунта"
            title="Выйти"
          >
            <LogOut size={20} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'}
            title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
          >
            {theme === 'dark' ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}
          </button>
        </nav>
      </div>
    </header>
  );
}
