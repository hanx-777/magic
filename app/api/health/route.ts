import { NextResponse } from 'next/server';
import { getAuthReadiness } from '@/lib/auth/readiness';
import { apiSuccess } from '@/lib/server/api-response';

const version = process.env.npm_package_version || '0.1.0';

export async function GET() {
  const auth = getAuthReadiness();
  if (!auth.ready) {
    return NextResponse.json(
      {
        success: false,
        status: 'degraded',
        version,
        errorCode: auth.errorCode,
        error: auth.message,
        auth,
      },
      { status: 503 },
    );
  }

  return apiSuccess({ status: 'ok', version, auth });
}
