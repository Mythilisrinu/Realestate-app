'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { useAuth } from '@/components/auth/auth-provider';

const NAV_LINKS = [
  { href: '/properties?listingType=SALE', label: 'Buy' },
  { href: '/properties?listingType=RENT', label: 'Rent' },
  { href: '/properties', label: 'All listings' },
];

export function SiteHeader() {
  const { user, status, logout } = useAuth();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-ink-100 bg-white/85 backdrop-blur">
      {/* Standard accessibility affordance: lets keyboard users jump the nav. */}
      <a
        href="#main"
        className="sr-only-focusable absolute left-4 top-3 z-50 rounded-md bg-brand-600 px-3 py-2 text-sm text-white"
      >
        Skip to content
      </a>

      <div className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-4 sm:px-6 lg:px-8">
        <Link href="/" className="flex shrink-0 items-center gap-2 font-semibold text-ink-900">
          <span className="grid size-8 place-items-center rounded-lg bg-brand-600 text-sm font-bold text-white">
            EH
          </span>
          <span className="text-lg tracking-tight">EstateHub</span>
        </Link>

        <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
          {NAV_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                pathname === link.href.split('?')[0]
                  ? 'bg-ink-100 text-ink-900'
                  : 'text-ink-600 hover:bg-ink-50 hover:text-ink-900'
              }`}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          {status === 'loading' ? (
            // A placeholder of the same size prevents the header from jumping
            // once the session resolves.
            <div className="skeleton h-9 w-40" />
          ) : user ? (
            <>
              <Link href="/dashboard" className="hidden sm:block">
                <Button variant="ghost" size="sm">
                  Dashboard
                </Button>
              </Link>
              <Link href="/dashboard/listings/new">
                <Button size="sm">Post property</Button>
              </Link>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((open) => !open)}
                  className="grid size-9 place-items-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-label="Account menu"
                >
                  {user.fullName.charAt(0).toUpperCase()}
                </button>

                {menuOpen && (
                  <>
                    {/* Click-away layer; simpler and more reliable than a
                        document listener that has to be torn down. */}
                    <button
                      type="button"
                      className="fixed inset-0 z-10 cursor-default"
                      aria-hidden="true"
                      tabIndex={-1}
                      onClick={() => setMenuOpen(false)}
                    />
                    <div
                      role="menu"
                      className="absolute right-0 z-20 mt-2 w-56 overflow-hidden rounded-xl border border-ink-100 bg-white py-1 shadow-card-hover"
                    >
                      <div className="border-b border-ink-100 px-4 py-3">
                        <p className="truncate text-sm font-medium text-ink-900">{user.fullName}</p>
                        <p className="truncate text-xs text-ink-500">{user.email}</p>
                      </div>
                      <Link
                        href="/dashboard"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="block px-4 py-2 text-sm text-ink-700 hover:bg-ink-50"
                      >
                        My listings
                      </Link>
                      <Link
                        href="/dashboard/leads"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="block px-4 py-2 text-sm text-ink-700 hover:bg-ink-50"
                      >
                        Inquiries
                      </Link>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          void logout();
                        }}
                        className="block w-full px-4 py-2 text-left text-sm text-danger-500 hover:bg-red-50"
                      >
                        Sign out
                      </button>
                    </div>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <Link href="/login">
                <Button variant="ghost" size="sm">
                  Sign in
                </Button>
              </Link>
              <Link href="/register">
                <Button size="sm">Get started</Button>
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
