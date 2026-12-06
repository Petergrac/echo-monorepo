import "../globals.css";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { ThemeProvider } from "@/components/providers/theme-provider";
import { AuthProvider } from "@/components/providers/AuthProvider";
import { Toaster } from "@/components/ui/sonner";
import QueryProvider from "@/components/providers/QueryProvider";
import { NotificationPermission } from "@/components/websocket/WebsocketInitializer";
import { getServerUser } from "@/lib/server/user";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Echo Application | Admin",
  description: "Echo admin console.",
  manifest: "/manifest.json",
};

/**
 * A separate root layout for the admin surface (Next.js "multiple root layouts" pattern,
 * same technique already used by (public)/layout.tsx). Deliberately does not render
 * LeftBar/RightBar/Sidebar or the `md:max-w-120` feed-column constraint — the admin console
 * is a full-width dashboard, not a feed page, so it gets its own chrome instead of squeezing
 * tables/charts into the social-feed shell.
 */
export default async function AdminRootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const user = await getServerUser();

  return (
    <html lang="en" suppressHydrationWarning>
      <link rel="icon" href="/echoIcon.png" />
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased w-full min-h-screen`}
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          <AuthProvider initialUser={user}>
            <QueryProvider>
              <NotificationPermission />
              <main className="w-full min-h-screen">{children}</main>
              <Toaster position="top-center" richColors={true} />
            </QueryProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
