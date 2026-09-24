import type { Config } from 'tailwindcss';

/**
 * Every colour resolves through a CSS variable defined in app/globals.css, so
 * the light and dark themes are one set of class names. Adding a raw hex in a
 * component defeats that and will look wrong in one of the two themes.
 */
const config: Config = {
  darkMode: ['class'],
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        border: 'hsl(var(--border))',
        'border-strong': 'hsl(var(--border-strong))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        surface: 'hsl(var(--surface))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
          subtle: 'hsl(var(--primary-subtle))',
          muted: 'hsl(var(--primary-muted))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
          subtle: 'hsl(var(--destructive-subtle))',
        },
        success: {
          DEFAULT: 'hsl(var(--success))',
          foreground: 'hsl(var(--success-foreground))',
          subtle: 'hsl(var(--success-subtle))',
        },
        warning: {
          DEFAULT: 'hsl(var(--warning))',
          foreground: 'hsl(var(--warning-foreground))',
          subtle: 'hsl(var(--warning-subtle))',
        },
        info: {
          DEFAULT: 'hsl(var(--info))',
          foreground: 'hsl(var(--info-foreground))',
          subtle: 'hsl(var(--info-subtle))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
      },
      borderRadius: {
        xl: 'calc(var(--radius) + 4px)',
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      boxShadow: {
        /* Two-layer shadows: a tight contact shadow plus a wide soft one. A
           single blurred shadow reads as a drop shadow; two reads as depth. */
        subtle: '0 1px 2px 0 hsl(224 44% 11% / 0.04), 0 1px 3px 0 hsl(224 44% 11% / 0.06)',
        elevated: '0 1px 2px 0 hsl(224 44% 11% / 0.04), 0 8px 24px -6px hsl(224 44% 11% / 0.10)',
        floating: '0 2px 4px 0 hsl(224 44% 11% / 0.04), 0 16px 48px -12px hsl(224 44% 11% / 0.18)',
        ring: '0 0 0 1px hsl(var(--border)), 0 1px 2px 0 hsl(224 44% 11% / 0.05)',
        glow: '0 0 0 1px hsl(var(--primary) / 0.28), 0 6px 24px -6px hsl(var(--primary) / 0.45)',
      },
      transitionTimingFunction: {
        /* Decelerating. Things arrive rather than bounce. */
        out: 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
        },
        'slide-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
        },
        'slide-down': {
          from: { opacity: '0', transform: 'translateY(-6px)' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'scale(0.97)' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 0.2s ease-out both',
        'slide-up': 'slide-up 0.28s cubic-bezier(0.16, 1, 0.3, 1) both',
        'slide-down': 'slide-down 0.2s cubic-bezier(0.16, 1, 0.3, 1) both',
        'scale-in': 'scale-in 0.16s cubic-bezier(0.16, 1, 0.3, 1) both',
        shimmer: 'shimmer 1.6s infinite',
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
};

export default config;
