import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kuro-Music · Live Edge Analytics",
  description: "Real-time Cloudflare Worker + KV heartbeat analytics & server tunnel hub",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#09090B] text-zinc-50 antialiased selection:bg-violet-500/30">
        {children}
      </body>
    </html>
  );
}
