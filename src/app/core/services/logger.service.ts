import { Injectable } from '@angular/core';
import { Observable, OperatorFunction, catchError, isObservable, of } from 'rxjs';
import { AppEnvironment } from '../config/app-environment';

/**
 * Trazas de la app. `debug` y `warn` solo se escriben con la depuración activa (`DEBUG=true` en env.js); `error`
 * siempre, porque un fallo debe verse también en producción.
 */
@Injectable({
  providedIn: 'root'
})
export class LoggerService {
  debug(...args: unknown[]): void {
    if (AppEnvironment.debug) {
      console.log(...args);
    }
  }

  warn(...args: unknown[]): void {
    if (AppEnvironment.debug) {
      console.warn(...args);
    }
  }

  error(...args: unknown[]): void {
    console.error(...args);
  }

  /**
   * Sustituye un error por `fallback` dejando la traza: para consultas opcionales y recargas en segundo plano, donde
   * la vista sigue funcionando con el valor de respaldo.
   */
  recover<T, R>(context: string, fallback: R | Observable<R>): OperatorFunction<T, T | R> {
    return catchError(err => {
      this.error(`${context}: se usa el valor de respaldo`, err);
      return isObservable(fallback) ? fallback : of(fallback);
    });
  }
}
