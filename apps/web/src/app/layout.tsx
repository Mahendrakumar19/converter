import type { Metadata } from 'next';
import { THEME_STORAGE_KEY } from '@/lib/theme';
import './globals.css';

export const metadata: Metadata = {
  title: 'VoxScale Enterprise | AI Video Localization & Dubbing',
  description:
    'Enterprise multi-tenant AI video localization, transcription, dubbing, and subtitle studio.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try { document.documentElement.dataset.theme = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}) === 'light' ? 'light' : 'dark'; } catch {}`,
          }}
        />
      </head>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
