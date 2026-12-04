import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sixth Man Advantage | Compatibility-Based Substitution Dashboard",
  description:
    "Evaluate 1- and 2-player bench substitutions by Projected Net Rating, Teammate Compatibility, and Matchup Context.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased selection:bg-cyan-glow/30 selection:text-ink-primary">
        {children}
      </body>
    </html>
  );
}
