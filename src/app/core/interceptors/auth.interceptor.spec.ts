import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { authInterceptor } from './auth.interceptor';
import { AppEnvironment } from '../config/app-environment';

describe('authInterceptor', () => {
  let httpClient: HttpClient;
  let httpTestingController: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting()
      ]
    });

    httpClient = TestBed.inject(HttpClient);
    httpTestingController = TestBed.inject(HttpTestingController);
    sessionStorage.clear();
    // Reset AppEnvironment.apiKey to ensure test isolation
    AppEnvironment.apiKey = 'REPLACE_WITH_YOUR_JWT_API_KEY';
  });

  afterEach(() => {
    httpTestingController.verify();
    sessionStorage.clear();
  });

  it('should attach Authorization header to api requests when token exists', () => {
    sessionStorage.setItem('auth_token', 'test-token-123');
    httpClient.get('/api/users').subscribe();

    const req = httpTestingController.expectOne('/api/users');
    expect(req.request.headers.has('Authorization')).toBe(true);
    expect(req.request.headers.get('Authorization')).toBe('Bearer test-token-123');
    req.flush({});
  });

  it('should not attach Authorization header to non-api requests', () => {
    sessionStorage.setItem('auth_token', 'test-token-123');
    httpClient.get('/other/assets').subscribe();

    const req = httpTestingController.expectOne('/other/assets');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush({});
  });

  it('should not attach Authorization header if no token exists', () => {
    httpClient.get('/api/users').subscribe();

    const req = httpTestingController.expectOne('/api/users');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush({});
  });

  it('should prioritize token from localStorage over AppEnvironment.apiKey', () => {
    AppEnvironment.apiKey = 'config-jwt-token';
    sessionStorage.setItem('auth_token', 'local-token');
    httpClient.get('/api/users').subscribe();

    const req = httpTestingController.expectOne('/api/users');
    expect(req.request.headers.has('Authorization')).toBe(true);
    expect(req.request.headers.get('Authorization')).toBe('Bearer local-token');
    req.flush({});
  });

  it('should send only the session Bearer (no core x-api-key) to the Azor Panel proxy', () => {
    sessionStorage.setItem('auth_token', 'session-jwt');
    AppEnvironment.apiKey = 'core-static-key';
    const url = '/azor-proxy/https/panel.com/443/others/report-types';
    httpClient.get(url).subscribe();

    const req = httpTestingController.expectOne(url);
    expect(req.request.headers.get('Authorization')).toBe('Bearer session-jwt');
    expect(req.request.headers.has('x-api-key')).toBe(false);
    expect(req.request.headers.has('X-API-Key')).toBe(false);
    expect(req.request.withCredentials).toBe(false);
    req.flush({});
  });

  it('should send only the session Bearer (no core x-api-key) to the OpenSearch proxy', () => {
    sessionStorage.setItem('auth_token', 'session-jwt');
    AppEnvironment.apiKey = 'core-static-key';
    const url = `${AppEnvironment.openSearchBaseUrl}/vehiculos/_search`;
    httpClient.post(url, {}).subscribe();

    const req = httpTestingController.expectOne(url);
    expect(req.request.headers.get('Authorization')).toBe('Bearer session-jwt');
    expect(req.request.headers.has('x-api-key')).toBe(false);
    expect(req.request.headers.has('X-API-Key')).toBe(false);
    req.flush({});
  });

  it('should not attach Authorization to the OpenSearch proxy without a session', () => {
    const url = `${AppEnvironment.openSearchBaseUrl}/personas/_count`;
    httpClient.get(url).subscribe();

    const req = httpTestingController.expectOne(url);
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush({});
  });

  it('should not attach Authorization to the Azor Panel proxy without a session', () => {
    const url = '/azor-proxy/http/10.0.0.5/3010/others/report-types';
    httpClient.get(url).subscribe();

    const req = httpTestingController.expectOne(url);
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush({});
  });
});
