import { sessionSecret } from "./session";

export const AUTH_NOT_READY = "AUTH_NOT_READY";

export interface AuthReadiness {
  gated: boolean;
  ready: boolean;
  errorCode: typeof AUTH_NOT_READY | null;
  message: string | null;
}

const MISSING_AUTH_MESSAGE =
  "账号认证尚未配置完整。请设置 SESSION_SECRET 后重启服务。";

export function getAuthReadiness(): AuthReadiness {
  if (sessionSecret()) {
    return { gated: true, ready: true, errorCode: null, message: null };
  }

  return {
    gated: true,
    ready: false,
    errorCode: AUTH_NOT_READY,
    message: MISSING_AUTH_MESSAGE,
  };
}
