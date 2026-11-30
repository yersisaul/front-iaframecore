import { DOCUMENT } from '@angular/common';
import { Injectable, effect, inject, signal } from '@angular/core';

@Injectable({
  providedIn: 'root'
})
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  readonly darkMode = signal(this.getInitialTheme());

  constructor() {
    effect(() => {
      const isDark = this.darkMode();
      if (typeof window !== 'undefined') {
        const theme = isDark ? 'dark' : 'light';
        const root = this.document.documentElement;
        const body = this.document.body;
        root.setAttribute('data-bs-theme', theme);
        if (body) {
          body.setAttribute('data-bs-theme', theme);
        }

        if (isDark) {
          root.classList.add('dark');
          body?.classList.add('dark');
        } else {
          root.classList.remove('dark');
          body?.classList.remove('dark');
        }
        localStorage.setItem('theme', theme);
      }
    });
  }

  toggleTheme(): void {
    this.darkMode.update(dark => !dark);
  }

  private getInitialTheme(): boolean {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('theme');
      if (saved) {
        return saved === 'dark';
      }
    }
    return true; // Tema oscuro por defecto para toda la plataforma y login
  }
}
