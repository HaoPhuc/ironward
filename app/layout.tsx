import type { Metadata } from 'next';
import { Space_Grotesk, Source_Sans_3 } from 'next/font/google';
import './globals.css';

// Display face for the plasma field: geometric, wide, quietly technical.
// Source Sans 3 stays the reading face, including inside the drawn canvas.
const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-display',
  display: 'swap',
});

const sourceSans = Source_Sans_3({
  subsets: ['latin'],
  weight: ['400', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Ironward — energy is released when nuclei move toward iron',
  description:
    'A classroom slingshot game about binding energy, Q-values, fusion, and a schematic pile. Energy is released when nuclei move toward iron.',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${spaceGrotesk.variable} ${sourceSans.variable}`}>{children}</body>
    </html>
  );
}
