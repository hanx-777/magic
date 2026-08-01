import { redirect } from 'next/navigation';
import { authDisabled } from '@/lib/auth/session';
import { EnterForm } from './client';

/** Sign-in must never be cached — it reflects live env configuration. */
export const dynamic = 'force-dynamic';

export default async function EnterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  // Nothing to sign into on an ungated deployment; sending the user to a
  // login form that accepts no code would just be a dead end.
  if (authDisabled()) redirect('/');
  const { next } = await searchParams;
  return <EnterForm next={next} />;
}
