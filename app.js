const path = require('path');
const express = require('express');
const morgan = require('morgan');
const fileupload = require('express-fileupload');
const cookieParser = require('cookie-parser');
const mongoSanitize = require('express-mongo-sanitize');
const helmet = require('helmet');
const xss = require('xss-clean');
const { doubleCsrf } = require('csrf-csrf');
const { globalLimiter, demoGlobalLimiter, demoWriteLimiter } = require('./middleware/rateLimiters');
const botBlocker = require('./middleware/botBlocker');
const hpp = require('hpp');
const cors = require('cors');
const errorHandler = require('./middleware/error');
const cacheResponse = require('./middleware/cache');
const { isDeployedEnv, secureCookieOptions } = require('./utils/cookieSecurity');

// Route files
const bootcamps = require('./routes/bootcamps');
const courses = require('./routes/courses');
const auth = require('./routes/auth');
const users = require('./routes/users');
const reviews = require('./routes/reviews');
const health = require('./routes/health');
const demo = require('./routes/demo');

if (isDeployedEnv() && !process.env.CSRF_SECRET) {
  throw new Error('CSRF_SECRET is required when NODE_ENV is production or staging');
}

// Stable CSRF secret: from env in prod, fixed dev fallback
const CSRF_SECRET = process.env.CSRF_SECRET || 'dev-csrf-secret-not-for-production';

const app = express();

// Caddy (TLS) → kamal-proxy → app; needed for Secure CSRF/session cookies.
app.set('trust proxy', true);
app.disable('x-powered-by');

// Body parser (required for CSRF token extraction from request body)
app.use(express.json({ limit: '10kb' }));

// Cookie parser (required for CSRF protection)
app.use(cookieParser());

// CSRF protection
const csrfCookieOptions = {
  ...secureCookieOptions(),
  httpOnly: true,
};

const { doubleCsrfProtection, generateToken: generateCsrfToken } = doubleCsrf({
  getSecret: () => CSRF_SECRET,
  // Do not use __Host- prefix behind Caddy → kamal-proxy; browsers reject it easily.
  cookieName: 'psifi.x-csrf-token',
  cookieOptions: csrfCookieOptions,
  size: 64,
  ignoredMethods: ['GET', 'HEAD', 'OPTIONS'],
  getTokenFromRequest: (req) =>
    req.headers['x-csrf-token'] ||
    req.headers['x-xsrf-token'] ||
    (req.body && (req.body._csrf || req.body._csrfToken)) ||
    (req.query && (req.query._csrf || req.query._csrfToken)),
});

// Apply CSRF protection middleware
// This protects all POST/PUT/PATCH/DELETE requests from CSRF attacks
// In test environment, the middleware is registered but acts as a pass-through
app.use((req, res, next) => {
  if (process.env.NODE_ENV === 'test') {
    return next(); // Skip CSRF in tests
  }

  const authHeader = req.headers.authorization || '';
  const hasBearerToken = authHeader.startsWith('Bearer ');

  // JWT Bearer API clients are not vulnerable to browser CSRF in this flow.
  if (hasBearerToken) {
    return next();
  }

  // Auth API is token-based (Authorization header), not cookie-session based.
  // Exempting it prevents CSRF failures for API clients like Postman.
  if (req.path.startsWith('/api/v1/auth')) {
    return next();
  }

  doubleCsrfProtection(req, res, next); // Apply CSRF protection
});

// Endpoint for clients to obtain a CSRF token
app.get('/csrf-token', (req, res) => {
  const token = generateCsrfToken(req, res);
  res.json({ csrfToken: token });
});

// Block known scanning/bot user-agents
app.use(botBlocker);

// Dev logging middleware
if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
}

// File uploading
app.use(fileupload());

// Sanitize data
app.use(mongoSanitize());

// Set security headers
app.use(helmet());
app.use(
  helmet.contentSecurityPolicy({
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self' https: 'unsafe-inline'"],
      scriptSrc: ["'unsafe-inline'", 'https://getbootstrap.com'],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: [],
    },
  })
);

// Prevent XSS attacks
app.use(xss());

// Rate limiting
app.use(globalLimiter);

// Prevent http param pollution
app.use(hpp());

// Enable CORS
app.use(cors());

// Health check (cached for 10s)
app.use('/api/v1/health', cacheResponse(10), health);

// Set static folder
app.use(express.static(path.join(__dirname, 'public')));

// Mount demo routes with strict rate limiting
app.use('/api/v1/demo', demoGlobalLimiter, demoWriteLimiter, demo);

// Mount routers
app.use('/api/v1/bootcamps', bootcamps);
app.use('/api/v1/courses', courses);
app.use(
  '/api/v1/auth',
  (req, res, next) => {
    // Ensure a CSRF token is generated and attached for safe methods (e.g., login page / token fetch)
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      generateCsrfToken(req, res);
      return next();
    } else {
      next();
    }
  },
  auth
);
app.use('/api/v1/users', users);
app.use('/api/v1/reviews', reviews);

app.use(errorHandler);

module.exports = app;
