import { anyEntryCodeConfigured, sessionSecret } from './session';

export const AUTH_NOT_READY = 'AUTH_NOT_READY';

export interface AuthReadiness {
  gated: boolean;
  ready: boolean;
  errorCode: typeof AUTH_NOT_READY | null;
  message: string | null;
}

const MISSING_SECRET_MESSAGE =
  '已配置进入码，但缺少 SESSION_SECRET。请在 .env.local 或部署环境变量中设置稳定的会话签名密钥。';

export function getAuthReadiness(): AuthReadiness {
  const gated = anyEntryCodeConfigured();
  if (!gated) {
    return { gated: false, ready: true, errorCode: null, message: null };
  }

  if (sessionSecret()) {
    return { gated: true, ready: true, errorCode: null, message: null };
  }

  return {
    gated: true,
    ready: false,
    errorCode: AUTH_NOT_READY,
    message: MISSING_SECRET_MESSAGE,
  };
}
