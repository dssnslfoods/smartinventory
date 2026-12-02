import { useEffect, useState } from 'react';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { useAppStore } from '@/stores/appStore';

/**
 * Shell of the Smart Inventory module.
 *
 * From `lg` up the sidebar is docked and the content is pushed aside by its
 * width (collapsed or not). Below `lg` — phones and portrait tablets — the
 * sidebar becomes an off-canvas drawer, so the content always gets the full
 * width of the viewport and the hamburger in the header is the way in.
 */
export function AppLayout({ children }: { children: React.ReactNode }) {
  const { sidebarOpen } = useAppStore();
  const [navOpen, setNavOpen] = useState(false);

  // Escape closes the drawer, like every other overlay in the app.
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setNavOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navOpen]);

  return (
    <div className="app-shell flex overflow-hidden" style={{ backgroundColor: 'var(--bg)' }}>
      <Sidebar navOpen={navOpen} onClose={() => setNavOpen(false)} />
      <div
        className={`flex-1 min-w-0 flex flex-col overflow-hidden transition-all duration-300 ${
          sidebarOpen ? 'lg:ml-64' : 'lg:ml-16'
        }`}
      >
        <Header onOpenNav={() => setNavOpen(true)} />
        <main
          className="flex-1 overflow-y-auto p-3 sm:p-4 lg:p-6"
          style={{ backgroundColor: 'var(--bg-alt)' }}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
