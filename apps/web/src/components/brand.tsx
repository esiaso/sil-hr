import { BRAND } from '@sil/hr-shared';

/**
 * SynergyOne brand artwork shipped in apps/web/public/brand, taken from the SynergyOne brand
 * sheet. Each is the default of a logo setting under Administration → Settings
 * (branding.product_logo, branding.suite_logo, branding.company_logo); an upload there is
 * passed in as `src` and shown instead.
 */
export const BRAND_ART = {
  product: '/brand/peopletrack-icon.png',
  suite: '/brand/synergyone-icon.png',
  company: '/brand/synergy-informatics-logo.png',
} as const;

/** The PeopleTrack app icon: the amber tile with three people. */
export function BrandMark({ size = 28, src }: { size?: number; src?: string | null }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src || BRAND_ART.product} width={size} height={size} alt="" aria-hidden className="shrink-0 object-contain" style={{ width: size, height: size }} />;
}

/** "People" in Corporate Navy (white on dark), "Track" in PeopleTrack amber. */
export function ProductName({ className = '', inverse }: { className?: string; inverse?: boolean }) {
  return (
    <span className={`font-display font-bold tracking-tight whitespace-nowrap ${className}`}>
      <span style={{ color: inverse ? '#FFFFFF' : 'var(--title)' }}>People</span>
      <span style={{ color: inverse ? '#FBBF24' : 'var(--highlight-text)' }}>Track</span>
    </span>
  );
}

/** "Synergy" in navy and "One" in Suite Blue (lighter tints on dark backgrounds). */
export function SynergyOneWordmark({ className = '', inverse }: { className?: string; inverse?: boolean }) {
  return (
    <span className={`font-display font-bold whitespace-nowrap ${className}`}>
      <span style={{ color: inverse ? '#FFFFFF' : 'var(--title)' }}>Synergy</span>
      <span style={{ color: inverse ? '#7DB8F2' : 'var(--suite)' }}>One</span>
    </span>
  );
}

/** Mark and wordmark, optionally with "Part of the SynergyOne Suite" underneath. */
export function Wordmark({ size = 'md', compact, endorsement, src }: { size?: 'sm' | 'md' | 'lg'; compact?: boolean; endorsement?: boolean; src?: string | null }) {
  const text = { sm: 'text-base', md: 'text-lg', lg: 'text-[1.75rem] leading-tight' }[size];
  const mark = { sm: 28, md: 34, lg: 52 }[size];
  return (
    <span className={`flex min-w-0 items-center ${size === 'lg' ? 'gap-3' : 'gap-2.5'}`} aria-label={BRAND.name}>
      <BrandMark size={mark} src={src} />
      {!compact && (
        <span className="flex min-w-0 flex-col" aria-hidden>
          <ProductName className={text} />
          {endorsement && <Endorsement className={size === 'lg' ? 'text-[13px]' : 'text-[11px]'} />}
        </span>
      )}
    </span>
  );
}

/** "Part of the SynergyOne Suite", for sign-in, the menu and the careers site. */
export function Endorsement({ className = '', inverse }: { className?: string; inverse?: boolean }) {
  return (
    <span className={`text-xs font-medium whitespace-nowrap ${inverse ? 'text-white/75' : 'muted'} ${className}`}>
      Part of the <SynergyOneWordmark inverse={inverse} /> Suite
    </span>
  );
}

/** The SynergyOne Application Suite icon (the eight app tiles in the blue orbit). */
export function SuiteIcon({ height = 40, src, className = '' }: { height?: number; src?: string | null; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src || BRAND_ART.suite} alt="" aria-hidden className={`w-auto shrink-0 object-contain ${className}`} style={{ height }} />;
}

/** The Synergy Informatics logo, on a white tile in both themes (the artwork is drawn for white). */
export function CompanyLogo({ height = 34, src }: { height?: number; src?: string | null }) {
  return (
    <span className="inline-block rounded-md bg-white p-1.5 leading-none">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src || BRAND_ART.company} alt={BRAND.company} className="block w-auto object-contain" style={{ height }} />
    </span>
  );
}

/** The hospital's own logo (branding.hospital_logo), or nothing until one is uploaded. */
export function HospitalLogo({ src, name, height = 40, className = '' }: { src?: string | null; name: string; height?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt={name} className={`object-contain ${className}`} style={{ height, maxWidth: height * 4 }} /> : null;
}
