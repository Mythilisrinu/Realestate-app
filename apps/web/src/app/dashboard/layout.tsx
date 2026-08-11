import type { Metadata } from 'next';
import Link from 'next/link';
import { RequireAuth } from '@/components/auth/require-auth';

export const metadata: Metadata = {
  title: 'Dashboard',
  robots: { index: false, follow: false },
};

const TABS = [
  { href: '/dashboard', label: 'My listings' },
  { href: '/dashboard/leads', label: 'Inquiries' },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth>
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <nav aria-label="Dashboard sections" className="mb-8 border-b border-ink-200">
          <ul className="flex gap-6">
            {TABS.map((tab) => (
              <li key={tab.href}>
                <Link
                  href={tab.href}
                  className="-mb-px inline-block border-b-2 border-transparent pb-3 text-sm font-medium text-ink-500 transition-colors hover:border-ink-300 hover:text-ink-800"
                >
                  {tab.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {children}
      </div>
    </RequireAuth>
  );
}
