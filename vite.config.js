import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

function apiDevPlugin() {
  return {
    name: 'api-dev-plugin',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

        // Dynamically sync environment variables from root .env into process.env for all API middleware calls
        // so changes in .env are immediately available without requiring a server restart
        if (url.pathname.startsWith('/api/')) {
          const env = loadEnv(server.config.mode || 'development', process.cwd(), '');
          Object.assign(process.env, env);
        }

        if (url.pathname === '/api/livekit-token') {
          try {
            const { default: handler } = await import('./api/livekit-token.js');
            return handler(req, res);
          } catch (err) {
            console.error('[LiveKit Token Dev Middleware Error]', err);
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err.message || 'Serverless handler error' }));
            return;
          }
        }
        if (url.pathname === '/api/generate-meeting-minutes') {
          try {
            const { default: handler } = await import('./api/generate-meeting-minutes.js');
            return handler(req, res);
          } catch (err) {
            console.error('[Generate Meeting Minutes Dev Middleware Error]', err);
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err.message || 'Serverless handler error' }));
            return;
          }
        }
        next();
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Load environment variables and assign to process.env for local dev server middleware
  const env = loadEnv(mode, process.cwd(), '');
  Object.assign(process.env, env);

  return {
    plugins: [react(), apiDevPlugin()],
  };
});

