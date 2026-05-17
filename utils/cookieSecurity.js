/**
 * Cookie options for deployed environments (Kamal + TLS-terminating reverse proxy).
 *
 * TLS terminates at Caddy; kamal-proxy forwards HTTP to the app. With trust proxy
 * enabled, Secure cookies work when APP_BASE_URL is https. Avoid __Host- cookie
 * prefixes here — they are often rejected if forwarded proto / cookie attributes
 * do not match strict browser rules.
 */

const DEPLOYED_NODE_ENVS = new Set(['production', 'staging']);

const isDeployedEnv = () => DEPLOYED_NODE_ENVS.has(process.env.NODE_ENV);

const useSecureCookies = () => {
  if (process.env.APP_BASE_URL?.startsWith('https://')) {
    return true;
  }
  return process.env.NODE_ENV === 'production';
};

const secureCookieOptions = () => ({
  secure: useSecureCookies(),
  sameSite: 'lax',
  path: '/',
});

module.exports = {
  isDeployedEnv,
  useSecureCookies,
  secureCookieOptions,
};
