const fs = require('fs');
const { createAzorDevProxy } = require('./azor-dev-proxy');
const path = require('path');

const envPath = path.join(__dirname, '.env');

function getEnvValue(key) {
  // Primero intentamos del entorno del sistema operativo
  if (process.env[key]) return process.env[key];
  
  // Si no, del archivo .env
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    const lines = content.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const parts = trimmed.split('=');
      if (parts[0].trim() === key) {
        return parts.slice(1).join('=').trim().replace(/^['"]|['"]$/g, '');
      }
    }
  }
  return null;
}

const apiTarget = getEnvValue('API_HOST');
const openSearchTarget = getEnvValue('OPENSEARCH_HOST');
const jwtSecret = getEnvValue('JWT_SECRET_KEY');
const openSearchUser = getEnvValue('OPENSEARCH_USER');
const openSearchPassword = getEnvValue('OPENSEARCH_PASSWORD');

const azorAnalyticsToken = getEnvValue('TOKEN_AZOR_ANALYTICS');

const openSearchAuthHeader = (openSearchUser && openSearchPassword)
  ? 'Basic ' + Buffer.from(`${openSearchUser}:${openSearchPassword}`).toString('base64')
  : null;

const wsTarget = apiTarget ? apiTarget.replace(/^http/, 'ws') : '';

if (!apiTarget || !openSearchTarget) {
  console.error('❌ Error: API_HOST u OPENSEARCH_HOST no están definidos en el archivo .env.');
  process.exit(1);
}

console.log(`=========================================`);
console.log(`🔌 Cargando proxy desde variables de entorno:`);
console.log(`   - /api        -> ${apiTarget} (Auth x-api-key: ${jwtSecret ? 'habilitada' : 'ninguna'})`);
console.log(`   - /opensearch -> ${openSearchTarget} (Basic Auth: ${openSearchAuthHeader ? 'habilitada (' + openSearchUser + ')' : 'ninguna'})`);
console.log(`   - /ws         -> ${wsTarget} (WebSocket)`);
console.log(`   - /azor-proxy -> dominio dinámico de cada acción (sesión requerida, Auth X-API-Key: ${azorAnalyticsToken ? 'habilitada' : 'ninguna'})`);
console.log(`=========================================`);

// Compilación de reglas de escena (LLM en CPU): el proxy espera más que el timeout de cliente
// (AppEnvironment.sceneRuleCompileTimeoutMs) para que sea el cliente quien informe el corte.
const sceneRuleProxyTimeoutMs = Number(getEnvValue('SCENE_RULE_PROXY_TIMEOUT_MS')) || 1200000;

module.exports = {
  "/api/frontend/scene_rules/compile": {
    "target": apiTarget,
    "changeOrigin": true,
    "secure": false,
    "timeout": sceneRuleProxyTimeoutMs,
    "proxyTimeout": sceneRuleProxyTimeoutMs,
    "pathRewrite": {
      "^/api": ""
    },
    "headers": {
      ...(jwtSecret ? { "x-api-key": jwtSecret, "X-API-Key": jwtSecret } : {})
    }
  },
  "/api": {
    "target": apiTarget,
    "changeOrigin": true,
    "secure": false,
    "pathRewrite": {
      "^/api": ""
    },
    "headers": {
      ...(jwtSecret ? { "x-api-key": jwtSecret, "X-API-Key": jwtSecret } : {})
    },
    configure: (proxy, options) => {
      proxy.on('proxyReq', (proxyReq, req, res) => {
        if (req.headers && req.headers.origin) {
          proxyReq.setHeader('Origin', req.headers.origin);
        }
        if (jwtSecret) {
          proxyReq.setHeader('x-api-key', jwtSecret);
          proxyReq.setHeader('X-API-Key', jwtSecret);
        }
      });
      proxy.on('proxyRes', (proxyRes, req, res) => {
        if (req.headers && req.headers.origin) {
          proxyRes.headers['access-control-allow-origin'] = req.headers.origin;
          proxyRes.headers['access-control-allow-credentials'] = 'true';
          proxyRes.headers['access-control-allow-headers'] = 'Origin, X-Requested-With, Content-Type, Accept, Authorization, apikey, x-api-key, X-API-Key';
          proxyRes.headers['access-control-allow-methods'] = 'GET, POST, PUT, DELETE, OPTIONS';
        }
      });
    }
  },
  "/opensearch": {
    "target": openSearchTarget,
    "changeOrigin": true,
    "secure": false,
    "pathRewrite": {
      "^/opensearch": ""
    },
    "logLevel": "warn",
    "headers": {
      ...(openSearchAuthHeader ? { "Authorization": openSearchAuthHeader } : {})
    },
    configure: (proxy, options) => {
      proxy.on('proxyReq', (proxyReq, req, res) => {
        if (req.headers && req.headers.origin) {
          proxyReq.setHeader('Origin', req.headers.origin);
        }
        // El Bearer del usuario solo lo valida nginx en producción; a OpenSearch nunca se reenvía
        if (openSearchAuthHeader) {
          proxyReq.setHeader('Authorization', openSearchAuthHeader);
        } else {
          proxyReq.removeHeader('Authorization');
        }
      });
      proxy.on('proxyRes', (proxyRes, req, res) => {
        // Evitar que el navegador muestre la ventana emergente de Basic Auth si OpenSearch devuelve 401
        delete proxyRes.headers['www-authenticate'];

        if (req.headers && req.headers.origin) {
          proxyRes.headers['access-control-allow-origin'] = req.headers.origin;
          proxyRes.headers['access-control-allow-credentials'] = 'true';
          proxyRes.headers['access-control-allow-headers'] = 'Origin, X-Requested-With, Content-Type, Accept, Authorization, apikey, x-api-key, X-API-Key';
          proxyRes.headers['access-control-allow-methods'] = 'GET, POST, PUT, DELETE, OPTIONS';
        }
      });
    }
  },
  // Proxy dinámico hacia Azor Panel: la petición se atiende completa en `bypass` (ver azor-dev-proxy.js)
  "/azor-proxy": {
    "target": "http://127.0.0.1",
    bypass: (() => {
      const handleAzorProxy = createAzorDevProxy({ apiTarget, jwtSecret, azorToken: azorAnalyticsToken });
      return async (req, res) => {
        await handleAzorProxy(req, res);
        // Devolver una ruta indica a Vite que no continúe con su propio proxy (la respuesta ya fue enviada)
        return req.url;
      };
    })()
  },
  "/ws": {
    "target": wsTarget,
    "secure": false,
    "changeOrigin": true,
    "ws": true,
    "logLevel": "debug",
    "headers": {
      "Origin": apiTarget
    },
    configure: (proxy, options) => {
      proxy.on('proxyReqWs', (proxyReq, req, socket, options, head) => {
        console.log(`\n🔌 [Proxy WS Configure] Conexión detectada a las: ${new Date().toISOString()}`);
        console.log(`   - IP Cliente: ${req.socket.remoteAddress}:${req.socket.remotePort}`);
        console.log(`   - URL: ${req.url}`);
        console.log(`   - User-Agent: ${req.headers['user-agent']}`);
        console.log(`   - Origin: ${req.headers['origin'] || 'N/A'}\n`);
      });
      proxy.on('open', (proxySocket) => {
        console.log('🔌 [Proxy WS Configure] Canal WebSocket abierto');
      });
      proxy.on('error', (err, req, res) => {
        if (err && (err.code === 'ECONNRESET' || err.code === 'ECONNABORTED' || err.code === 'EPIPE')) {
          // Desconexión habitual del cliente por recarga de pestaña o cambio de ruta
          return;
        }
        console.error('❌ [Proxy WS Configure Error]', err);
      });
    }
  }
};
