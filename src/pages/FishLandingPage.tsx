import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Fish, Menu, X, Lock, Users, EyeOff, History, Check, Mail, Phone } from 'lucide-react';
import { th } from '@/i18n/th';

// Public landing page for SmartFishFlow prospects.
// Layout (~/.claude/UI-LAYOUTS.md): Sticky header + Hero section + Card grid
// + Full-bleed, Drawer for the menu on mobile.
// Motion (~/.claude/UI-MOTION.md), approved by the owner 2026-12-15:
// Ease-out on buttons/links, Fade in for sections below the fold, Stagger on
// the flow cards. Nothing else moves.

const t = th.fishLanding;

// Sales contact shown in the contact section. Leave a value empty to hide it.
// TODO(owner): fill in the real sales contact before sharing the page.
const CONTACT = {
  email: '',
  phone: '',
};

const NAV = [
  { href: '#flow', label: t.navFlow },
  { href: '#trust', label: t.navTrust },
  { href: '#contact', label: t.navContact },
];

const TRUST_ICONS = [Lock, Users, EyeOff, History];

// Ease-out press/hover feedback shared by every button-like link.
const EASE = 'transition duration-150 ease-out motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[0.98]';
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2E75B6] focus-visible:ring-offset-2';

// Reports once when the element first enters the viewport.
function useInView<T extends Element>() {
  const ref = useRef<T>(null);
  // Without IntersectionObserver, show everything at once.
  const [shown, setShown] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, shown] as const;
}

// Hidden until in view; reduced-motion users see it at once, unanimated.
function fadeClass(shown: boolean) {
  return shown ? 'motion-safe:animate-fade-in' : 'motion-safe:opacity-0';
}

function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const firstLinkRef = useRef<HTMLAnchorElement>(null);
  const burgerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Drawer: Esc closes, body scroll locked, focus moves in and back out.
  useEffect(() => {
    if (!open) return;
    const burger = burgerRef.current;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    firstLinkRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      burger?.focus();
    };
  }, [open]);

  return (
    <header
      className={`sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur ${
        scrolled ? 'shadow-sm' : ''
      }`}
    >
      <div
        className={`mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 ${
          scrolled ? 'h-14' : 'h-18'
        }`}
      >
        <a href="#top" className={`flex items-center gap-2 rounded-md ${FOCUS}`}>
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1F3864] text-white">
            <Fish className="h-4.5 w-4.5" aria-hidden />
          </span>
          <span className="text-lg font-semibold text-[#1F3864]">{t.brand}</span>
        </a>

        <nav className="hidden items-center gap-8 md:flex" aria-label={t.brand}>
          {NAV.map((n) => (
            <a
              key={n.href}
              href={n.href}
              className={`rounded-md text-sm font-medium text-slate-600 transition-colors duration-150 ease-out hover:text-[#1F3864] ${FOCUS}`}
            >
              {n.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <Link
            to="/login"
            className={`hidden rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-800 hover:border-slate-400 sm:inline-block ${EASE} ${FOCUS}`}
          >
            {t.login}
          </Link>
          <button
            ref={burgerRef}
            type="button"
            aria-label={t.openMenu}
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className={`rounded-md p-2 text-slate-700 md:hidden ${FOCUS}`}
          >
            <Menu className="h-6 w-6" aria-hidden />
          </button>
        </div>
      </div>

      {/* Portal: the header's backdrop-blur would otherwise trap position:fixed */}
      {open && createPortal(
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label={t.brand}>
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <nav className="absolute inset-y-0 right-0 flex w-72 max-w-[85vw] flex-col gap-1 overflow-y-auto bg-white p-4 shadow-xl">
            <button
              type="button"
              aria-label={t.closeMenu}
              onClick={() => setOpen(false)}
              className={`mb-2 self-end rounded-md p-2 text-slate-700 ${FOCUS}`}
            >
              <X className="h-6 w-6" aria-hidden />
            </button>
            {NAV.map((n, i) => (
              <a
                key={n.href}
                ref={i === 0 ? firstLinkRef : undefined}
                href={n.href}
                onClick={() => setOpen(false)}
                className={`rounded-lg px-3 py-3 text-base font-medium text-slate-800 hover:bg-slate-100 ${FOCUS}`}
              >
                {n.label}
              </a>
            ))}
            <Link
              to="/login"
              className={`mt-4 rounded-lg border border-slate-300 px-3 py-3 text-center font-medium text-slate-800 ${FOCUS}`}
            >
              {t.login}
            </Link>
          </nav>
        </div>,
        document.body,
      )}
    </header>
  );
}

// Static illustration of one order moving through the flow; not live data.
function ProductPreview() {
  const steps = t.previewSteps;
  const current = 2;
  return (
    <figure
      role="img"
      aria-label={t.previewLabel}
      className="w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-semibold whitespace-nowrap text-slate-900">{t.previewTitle}</p>
          <p className="mt-1 text-sm text-slate-500">{t.previewCustomer}</p>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-slate-600">
          {t.previewTag}
        </span>
      </div>
      <ol className="mt-6 space-y-3">
        {steps.map((s, i) => {
          const done = i < current;
          const now = i === current;
          return (
            <li key={s} className="flex items-center gap-3">
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  done
                    ? 'bg-[#00897B] text-white'
                    : now
                      ? 'border-2 border-[#2E75B6] text-[#2E75B6]'
                      : 'border border-slate-300 text-slate-400'
                }`}
              >
                {done ? <Check className="h-4 w-4" aria-hidden /> : i + 1}
              </span>
              <span className={`flex-1 text-sm ${done || now ? 'text-slate-900' : 'text-slate-400'}`}>{s}</span>
              <span
                className={`text-xs whitespace-nowrap ${
                  done ? 'text-[#00897B]' : now ? 'font-medium text-[#2E75B6]' : 'text-slate-400'
                }`}
              >
                {done ? t.previewDone : now ? t.previewNow : t.previewNext}
              </span>
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

function Hero() {
  // Above the fold: no entrance animation, so nothing waits to appear.
  return (
    <section className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-16 sm:px-6 lg:grid-cols-2 lg:px-8 lg:py-24">
      <div>
        <h1 className="text-3xl leading-tight font-bold tracking-tight text-slate-900 sm:text-4xl lg:text-5xl lg:leading-tight">
          {t.heroTitle}
        </h1>
        <p className="mt-6 max-w-xl text-lg leading-relaxed text-slate-600">{t.heroBody}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <a
            href="#contact"
            className={`rounded-lg bg-[#1F3864] px-5 py-3 font-medium text-white hover:bg-[#182c4f] ${EASE} ${FOCUS}`}
          >
            {t.ctaPrimary}
          </a>
          <Link
            to="/login"
            className={`rounded-lg border border-slate-300 px-5 py-3 font-medium text-slate-800 hover:border-slate-400 ${EASE} ${FOCUS}`}
          >
            {t.login}
          </Link>
        </div>
      </div>
      <ProductPreview />
    </section>
  );
}

function Flow() {
  const [headRef, headShown] = useInView<HTMLDivElement>();
  const [listRef, listShown] = useInView<HTMLOListElement>();
  return (
    <section id="flow" className="scroll-mt-20 border-t border-slate-200 bg-slate-50">
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div ref={headRef} className={`max-w-2xl ${fadeClass(headShown)}`}>
          <h2 className="text-2xl font-bold text-slate-900 sm:text-3xl">{t.flowTitle}</h2>
          <p className="mt-4 text-lg leading-relaxed text-slate-600">{t.flowBody}</p>
        </div>
        <ol
          ref={listRef}
          className="mt-12 grid gap-6 [grid-template-columns:repeat(auto-fill,minmax(240px,1fr))]"
        >
          {t.flow.map((f, i) => (
            <li
              key={f.title}
              // Stagger: 60 ms apart, capped so the last card starts by ~480 ms.
              style={{ animationDelay: `${Math.min(i, 8) * 60}ms` }}
              className={`flex flex-col rounded-xl border border-slate-200 bg-white p-6 ${fadeClass(listShown)}`}
            >
              <span className="text-sm font-semibold text-[#2E75B6]">{String(i + 1).padStart(2, '0')}</span>
              <h3 className="mt-2 font-semibold text-slate-900">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Trust() {
  const [ref, shown] = useInView<HTMLDivElement>();
  return (
    // Full-bleed band; inner content stays on the page container.
    <section id="trust" className="w-full scroll-mt-20 bg-[#1F3864] text-white">
      <div ref={ref} className={`mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24 ${fadeClass(shown)}`}>
        <h2 className="max-w-2xl text-2xl font-bold sm:text-3xl">{t.trustTitle}</h2>
        <ul className="mt-12 grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
          {t.trust.map((item, i) => {
            const Icon = TRUST_ICONS[i];
            return (
              <li key={item.title}>
                <Icon className="h-6 w-6 text-sky-200" aria-hidden />
                <h3 className="mt-4 font-semibold">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-200">{item.body}</p>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

function Contact() {
  const [ref, shown] = useInView<HTMLDivElement>();
  const hasContact = CONTACT.email !== '' || CONTACT.phone !== '';
  return (
    <section id="contact" className="scroll-mt-20">
      <div
        ref={ref}
        className={`mx-auto max-w-3xl px-4 py-16 text-center sm:px-6 lg:px-8 lg:py-24 ${fadeClass(shown)}`}
      >
        <h2 className="text-2xl font-bold text-slate-900 sm:text-3xl">{t.contactTitle}</h2>
        <p className="mt-4 text-lg leading-relaxed text-slate-600">{t.contactBody}</p>
        {hasContact ? (
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            {CONTACT.email && (
              <a
                href={`mailto:${CONTACT.email}`}
                className={`inline-flex items-center gap-2 rounded-lg bg-[#1F3864] px-5 py-3 font-medium text-white hover:bg-[#182c4f] ${EASE} ${FOCUS}`}
              >
                <Mail className="h-4 w-4" aria-hidden />
                {t.contactEmail}
              </a>
            )}
            {CONTACT.phone && (
              <a
                href={`tel:${CONTACT.phone.replace(/[^\d+]/g, '')}`}
                className={`inline-flex items-center gap-2 rounded-lg border border-slate-300 px-5 py-3 font-medium whitespace-nowrap text-slate-800 hover:border-slate-400 ${EASE} ${FOCUS}`}
              >
                <Phone className="h-4 w-4" aria-hidden />
                {t.contactPhone} {CONTACT.phone}
              </a>
            )}
          </div>
        ) : (
          <p className="mt-8 text-slate-500">{t.contactFallback}</p>
        )}
      </div>
    </section>
  );
}

export function FishLandingPage() {
  useEffect(() => {
    const prev = document.title;
    document.title = t.brand;
    return () => {
      document.title = prev;
    };
  }, []);

  // Always light, whatever theme the signed-in app last used.
  return (
    <div id="top" className="min-h-dvh overflow-x-clip bg-white text-slate-900 [color-scheme:light]">
      <Header />
      <main>
        <Hero />
        <Flow />
        <Trust />
        <Contact />
      </main>
      <footer className="border-t border-slate-200">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-8 text-sm text-slate-500 sm:px-6 lg:px-8">
          <span>{t.footer(new Date().getFullYear())}</span>
          <Link to="/login" className={`rounded-md hover:text-slate-800 ${FOCUS}`}>
            {t.login}
          </Link>
        </div>
      </footer>
    </div>
  );
}
