import type { Metadata } from 'next';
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
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
