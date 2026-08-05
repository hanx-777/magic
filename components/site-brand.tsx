import Link from 'next/link';
import { cn } from '@/lib/utils';

/**
 * The MAGIC wordmark as a link home. Every page outside the landing page
 * needs one — before this, no page in the app linked back to `/` at all, so
 * a user who entered /learn or /teach could only leave via the URL bar.
 */
export function SiteBrand({ className }: { className?: string }) {
  return (
    <Link
      href="/"
      aria-label="返回首页"
      className={cn(
        'flex shrink-0 items-center gap-1.5 text-sm font-semibold tracking-tight transition-colors hover:text-primary',
        className,
      )}
    >
      <img
        src="/magic-mark.svg"
        alt=""
        aria-hidden="true"
        className="h-5 w-5 rounded-[5px]"
      />
      MAGIC
    </Link>
  );
}
