import { inject } from '@angular/core';
import { HttpInterceptorFn } from '@angular/common/http';
import { AppEnvironment } from '../config/app-environment';
import { SessionStore } from '../services/session-store.service';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const isRelative = !/^https?:\/\//i.test(req.url);
  const isSameOrigin = typeof window !== 'undefined' && req.url.startsWith(window.location.origin);
  const isInternal = isRelative || isSameOrigin;

  const isApiRequest = isInternal && (
    req.url.startsWith(AppEnvironment.apiUrl) || 
    req.url.includes('/api/')
  );
  const isOpenSearchRequest = isInternal && (
    req.url.startsWith(AppEnvironment.openSearchBaseUrl) ||
    req.url.includes(AppEnvironment.openSearchBaseUrl + '/')
  );
  const isAzorProxyRequest = isInternal && req.url.startsWith(AppEnvironment.azorProxyUrl + '/');
  const isLoginRequest = req.url.includes('/auth/login');

  // OpenSearch: solo el Bearer, para que nginx valide la sesión del panel (auth_request).
  // Nunca la x-api-key del backend; nginx reemplaza el Bearer por la credencial de servicio.
  if (isOpenSearchRequest) {
    const sessionToken = inject(SessionStore).token();
    return next(sessionToken ? req.clone({ setHeaders: { Authorization: `Bearer ${sessionToken}` } }) : req);
  }

  // Proxy de Azor Panel: solo el Bearer, para que el proxy valide la sesión del panel.
  // Nunca la x-api-key del backend core; la X-API-Key de integración la inyecta el proxy.
  if (isAzorProxyRequest) {
    const sessionToken = inject(SessionStore).token();
    return next(sessionToken ? req.clone({ setHeaders: { Authorization: `Bearer ${sessionToken}` } }) : req);
  }


  if (isApiRequest) {
    // Buscar la clave estática configurada en el archivo contenedor (solo si no es producción)
    const isDevMode = !AppEnvironment.production;
    const configKey = AppEnvironment.apiKey;
    const hasConfigKey = isDevMode &&
                         configKey &&
                         configKey !== 'REPLACE_WITH_YOUR_JWT_API_KEY' &&
                         configKey !== 'INSERTAR_AQUI_TU_JWT_API_KEY' &&
                         configKey.trim() !== '';

    // Obtener el token dinámico de la sesión activa
    const localToken = inject(SessionStore).token();

    const headers: Record<string, string> = {};

    // 1. Establecer X-API-Key (siempre priorizar la clave estática configKey para validar contra la API REST)
    if (hasConfigKey) {
      headers['X-API-Key'] = configKey;
      headers['x-api-key'] = configKey;
    } else if (localToken) {
      // Fallback si no hay clave estática
      headers['X-API-Key'] = localToken;
      headers['x-api-key'] = localToken;
    }

    // 2. Establecer Authorization (solo con el token dinámico JWT del usuario logueado)
    if (localToken && !isLoginRequest) {
      headers['Authorization'] = `Bearer ${localToken}`;
    }

    const clonedReq = req.clone({
      withCredentials: true,
      setHeaders: headers
    });
    return next(clonedReq);
  }
  return next(req);
};



