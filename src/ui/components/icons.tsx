import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };
const S = ({ size = 16, children, ...p }: P & { children: React.ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" {...p}>
    {children}
  </svg>
);

export const IconPlus = (p: P) => <S {...p}><path d="M8 3v10M3 8h10" /></S>;
export const IconSplitRight = (p: P) => <S {...p}><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M8 3v10" /></S>;
export const IconSplitDown = (p: P) => <S {...p}><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 8h12" /></S>;
export const IconZoom = (p: P) => <S {...p}><path d="M3 6V3h3M13 6V3h-3M3 10v3h3M13 10v3h-3" /></S>;
export const IconUnzoom = (p: P) => <S {...p}><path d="M6 3v3H3M10 3v3h3M6 13v-3H3M10 13v-3h3" /></S>;
export const IconClose = (p: P) => <S {...p}><path d="M4 4l8 8M12 4l-8 8" /></S>;
export const IconSearch = (p: P) => <S {...p}><circle cx="7" cy="7" r="4" /><path d="M10 10l3.5 3.5" /></S>;
export const IconGear = (p: P) => (
  <S {...p}>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 1.8v1.6M8 12.6v1.6M14.2 8h-1.6M3.4 8H1.8M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1M12.4 12.4l-1.1-1.1M4.7 4.7L3.6 3.6" />
  </S>
);
export const IconCommand = (p: P) => <S {...p}><path d="M4 6l3 2-3 2M8.5 11H12" /><rect x="1.5" y="2.5" width="13" height="11" rx="2" /></S>;
export const IconSidebar = (p: P) => <S {...p}><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M10 3v10" /></S>;
export const IconEqual = (p: P) => <S {...p}><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M6 3v10M10 3v10" /></S>;
export const IconFolder = (p: P) => <S {...p}><path d="M2 5V4a1 1 0 011-1h3l1.5 1.5H13a1 1 0 011 1V12a1 1 0 01-1 1H3a1 1 0 01-1-1V5z" /></S>;
export const IconBranch = (p: P) => <S {...p}><circle cx="5" cy="4" r="1.5" /><circle cx="5" cy="12" r="1.5" /><circle cx="11" cy="6" r="1.5" /><path d="M5 5.5v5M11 7.5c0 2-3 2-5.2 3.6" /></S>;
export const IconPin = (p: P) => <S {...p}><path d="M9.5 2.5l4 4-2 .8-2.2 2.2.2 2.5-1.5 1.5L5.5 11 3 13.5M5.5 11L2.5 8l1.5-1.5 2.5.2L8.7 4.5l.8-2z" /></S>;
export const IconBell = (p: P) => <S {...p}><path d="M4 11V7a4 4 0 018 0v4l1 1.5H3L4 11zM6.5 14h3" /></S>;
export const IconTerminal = (p: P) => <S {...p}><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M4.5 6l2 2-2 2M8 10.5h3.5" /></S>;
export const IconSparkle = (p: P) => <S {...p}><path d="M8 1.5l1.4 4.1 4.1 1.4-4.1 1.4L8 12.5 6.6 8.4 2.5 7l4.1-1.4L8 1.5z" /></S>;
export const IconChevron = (p: P) => <S {...p}><path d="M4 6l4 4 4-4" /></S>;
export const IconKeyboard = (p: P) => <S {...p}><rect x="1.5" y="4" width="13" height="8" rx="1.5" /><path d="M4 7h1M7 7h1M10 7h2M4.5 9.5h7" /></S>;
export const IconDrag = (p: P) => (
  <S {...p} strokeWidth={0} fill="currentColor">
    <circle cx="6" cy="4" r="1" /><circle cx="10" cy="4" r="1" /><circle cx="6" cy="8" r="1" /><circle cx="10" cy="8" r="1" /><circle cx="6" cy="12" r="1" /><circle cx="10" cy="12" r="1" />
  </S>
);

export const Logo = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24">
    <rect x="1" y="1" width="22" height="22" rx="6" fill="#1d2129" stroke="#343a46" />
    <rect x="5" y="5" width="6" height="6" rx="1.6" fill="#e0875f" />
    <rect x="13" y="5" width="6" height="6" rx="1.6" fill="#6cb6ff" />
    <rect x="5" y="13" width="6" height="6" rx="1.6" fill="#4cc38a" />
    <rect x="13" y="13" width="6" height="6" rx="1.6" fill="#f5b83d" />
  </svg>
);
export const IconFork = (p: P) => <S {...p}><circle cx="4.5" cy="3.5" r="1.5" /><circle cx="11.5" cy="3.5" r="1.5" /><circle cx="8" cy="12.5" r="1.5" /><path d="M4.5 5v1.5a2 2 0 002 2h3a2 2 0 002-2V5M8 8.5V11" /></S>;
export const IconNote = (p: P) => <S {...p}><path d="M3.5 2.5h6l3 3v8h-9z" /><path d="M9.5 2.5v3h3M5.5 8.5h5M5.5 11h3.5" /></S>;
export const IconImport = (p: P) => <S {...p}><path d="M8 2v8M4.8 6.8L8 10l3.2-3.2M2.5 11v2.5h11V11" /></S>;
export const IconSend = (p: P) => <S {...p}><path d="M2 8l11.5-5.5L9 14l-1.5-4.5L2 8zM7.5 9.5l6-7" /></S>;
export const IconTrash = (p: P) => <S {...p}><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9" /></S>;
