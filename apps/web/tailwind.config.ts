import type { Config } from 'tailwindcss';
import colors from 'tailwindcss/colors';

const themedColor = (token: string, fallback?: string) => {
  const channels = fallback
    ?.slice(1)
    .match(/.{2}/g)
    ?.map((hex) => parseInt(hex, 16))
    .join(' ');
  return `rgb(var(--${token}${channels ? `, ${channels}` : ''}) / <alpha-value>)`;
};

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        foreground: themedColor('foreground'),
        accent: {
          DEFAULT: themedColor('accent'),
          hover: themedColor('accent-hover'),
          foreground: themedColor('accent-foreground'),
        },
        slate: {
          100: themedColor('slate-100'),
          200: themedColor('slate-200'),
          300: themedColor('slate-300'),
          400: themedColor('slate-400'),
          500: themedColor('slate-500'),
          600: themedColor('slate-600'),
          700: themedColor('slate-700'),
          800: themedColor('slate-800'),
          900: themedColor('slate-900'),
          950: themedColor('slate-950'),
        },
        indigo: {
          100: themedColor('indigo-100'),
          200: themedColor('indigo-200'),
          300: themedColor('indigo-300'),
          400: themedColor('indigo-400'),
          500: themedColor('indigo-500'),
          600: themedColor('indigo-600'),
          700: themedColor('indigo-700'),
          800: themedColor('indigo-800'),
          900: themedColor('indigo-900'),
          950: themedColor('indigo-950'),
        },
        rose: {
          200: themedColor('rose-200', colors.rose[200]),
          300: themedColor('rose-300', colors.rose[300]),
          400: themedColor('rose-400', colors.rose[400]),
          700: themedColor('rose-700', colors.rose[700]),
          800: themedColor('rose-800', colors.rose[800]),
          900: themedColor('rose-900', colors.rose[900]),
          950: themedColor('rose-950', colors.rose[950]),
        },
        emerald: {
          200: themedColor('emerald-200', colors.emerald[200]),
          300: themedColor('emerald-300', colors.emerald[300]),
          400: themedColor('emerald-400', colors.emerald[400]),
          700: themedColor('emerald-700', colors.emerald[700]),
          800: themedColor('emerald-800', colors.emerald[800]),
          900: themedColor('emerald-900', colors.emerald[900]),
          950: themedColor('emerald-950', colors.emerald[950]),
        },
        amber: {
          200: themedColor('amber-200', colors.amber[200]),
          300: themedColor('amber-300', colors.amber[300]),
          400: themedColor('amber-400', colors.amber[400]),
          500: themedColor('amber-500', colors.amber[500]),
          600: themedColor('amber-600', colors.amber[600]),
          700: themedColor('amber-700', colors.amber[700]),
          800: themedColor('amber-800', colors.amber[800]),
          900: themedColor('amber-900', colors.amber[900]),
          950: themedColor('amber-950', colors.amber[950]),
        },
        red: {
          300: themedColor('red-300', colors.red[300]),
        },
        sky: {
          300: themedColor('sky-300', colors.sky[300]),
          800: themedColor('sky-800', colors.sky[800]),
          950: themedColor('sky-950', colors.sky[950]),
        },
        purple: {
          300: themedColor('purple-300', colors.purple[300]),
          800: themedColor('purple-800', colors.purple[800]),
          950: themedColor('purple-950', colors.purple[950]),
        },
        orange: {
          300: themedColor('orange-300', colors.orange[300]),
          800: themedColor('orange-800', colors.orange[800]),
          950: themedColor('orange-950', colors.orange[950]),
        },
      },
    },
  },
  plugins: [],
};

export default config;
