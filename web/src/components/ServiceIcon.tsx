import React, { useEffect, useMemo, useState } from 'react';
import { cn, hashColor } from '../lib/utils';

export interface ServiceIconProps {
  icon?: string | null;
  title: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_STYLES = {
  sm: {
    box: 'h-8 w-8 rounded-[10px]',
    padding: 'p-1.5',
    text: 'text-[11px]',
    emoji: 'text-base',
  },
  md: {
    box: 'h-10 w-10 rounded-[13px]',
    padding: 'p-1.5',
    text: 'text-xs',
    emoji: 'text-lg',
  },
  lg: {
    box: 'h-12 w-12 rounded-[15px]',
    padding: 'p-2',
    text: 'text-sm',
    emoji: 'text-xl',
  },
} as const;

function isImageSource(value: string): boolean {
  const v = value.trim();
  return (
    v.startsWith('/') ||
    v.startsWith('http://') ||
    v.startsWith('https://') ||
    v.startsWith('data:image/')
  );
}

function getMonogram(title: string): string {
  const clean = (title || '').trim();
  if (!clean) return 'FN';

  // If CJK characters exist, use the first 1-2 CJK characters
  const cjk = clean.match(/[\u4e00-\u9fff]/g);
  if (cjk && cjk.length > 0 && /^[\u4e00-\u9fff]/.test(clean)) {
    return cjk.slice(0, 2).join('');
  }

  // Split words / camelCase (e.g. "HomeWrt" -> "HW", "ChatGPT" -> "CG", "Google 翻译" -> "GO")
  const words = clean
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[\s\-_./]+/)
    .filter(Boolean);

  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export const ServiceIcon: React.FC<ServiceIconProps> = ({
  icon,
  title,
  size = 'md',
  className,
}) => {
  const trimmed = (icon || '').trim();
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [trimmed]);

  const palette = useMemo(() => hashColor(title || trimmed), [title, trimmed]);
  const monogram = useMemo(() => getMonogram(title), [title]);
  const sizing = SIZE_STYLES[size];

  const showImage = Boolean(trimmed) && isImageSource(trimmed) && !imgFailed;
  const showGlyph = Boolean(trimmed) && !isImageSource(trimmed) && trimmed.length <= 4;

  if (showImage) {
    return (
      <div
        className={cn(
          'relative flex shrink-0 items-center justify-center overflow-hidden bg-gradient-to-b from-white/[0.075] to-white/[0.025] ring-1 ring-inset ring-white/[0.1] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_4px_12px_-4px_rgba(0,0,0,0.65)]',
          sizing.box,
          sizing.padding,
          className,
        )}
      >
        <img
          src={trimmed}
          alt={title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full rounded-[6px] object-contain"
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        'relative flex shrink-0 select-none items-center justify-center overflow-hidden font-semibold tracking-tight shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_4px_12px_-4px_rgba(0,0,0,0.65)]',
        sizing.box,
        className,
      )}
      style={{
        backgroundImage: `linear-gradient(145deg, ${palette.from} 0%, ${palette.to} 100%)`,
        border: `1px solid ${palette.border}`,
        color: palette.text,
      }}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.12),transparent_65%)]"
      />
      {showGlyph ? (
        <span className={cn('relative leading-none', sizing.emoji)}>{trimmed}</span>
      ) : (
        <span className={cn('relative font-semibold leading-none', sizing.text)}>
          {monogram}
        </span>
      )}
    </div>
  );
};
